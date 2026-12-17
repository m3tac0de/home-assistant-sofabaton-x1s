"""Reader/writer tests for the X2 ``wifi_https`` (code type 0x21) record body.

The layout was bench-validated on an X2 on 2026-10-24
(docs/internal/wifi-webhook-transport-plan.md, W2-W4). The expected bytes
here are built by hand from that layout, independently of the writer.
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

from tests._stub_packages import ensure_stub_package

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

ensure_stub_package("custom_components", ROOT / "custom_components")
ensure_stub_package(
    "custom_components.sofabaton_x1s", ROOT / "custom_components" / "sofabaton_x1s"
)
ensure_stub_package(
    "custom_components.sofabaton_x1s.lib",
    ROOT / "custom_components" / "sofabaton_x1s" / "lib",
)

from custom_components.sofabaton_x1s.lib.blob_decoders import (  # noqa: E402
    WIFI_HTTPS_METHODS,
    encode_decoded_blob,
    parse_wifi_https_blob_body,
    render_wifi_https_blob_body,
    try_decode_blob,
)

WEBHOOK_URL = "https://ha.example:8123/api/webhook/abc123?slot=1&press=short"


def _hand_built(url: str, method_code: int, headers: list, body: bytes) -> bytes:
    region = bytearray()
    url_bytes = url.encode("utf-8")
    region += len(url_bytes).to_bytes(2, "big") + url_bytes
    region += bytes([method_code, len(headers)])
    for key, value in headers:
        region += bytes([len(key)]) + key + len(value).to_bytes(2, "big") + value
    region += body
    return (len(region) + 2).to_bytes(2, "big") + bytes(region)


def test_render_matches_the_hand_built_layout():
    expected = _hand_built(
        WEBHOOK_URL,
        2,
        [(b"Content-Type", b"application/json"), (b"X-Key", b"k1")],
        b'{"on":true}',
    )

    rendered = render_wifi_https_blob_body(
        url=WEBHOOK_URL,
        method="PUT",
        headers=[("Content-Type", "application/json"), ("X-Key", "k1")],
        body='{"on":true}',
    )

    assert rendered == expected


def test_declared_length_counts_its_own_two_bytes():
    rendered = render_wifi_https_blob_body(url="http://10.0.0.2/x", method="GET")

    assert int.from_bytes(rendered[0:2], "big") == len(rendered)


def test_bare_get_is_url_method_and_zero_headers():
    rendered = render_wifi_https_blob_body(url="http://10.0.0.2/x", method="get")

    assert rendered == _hand_built("http://10.0.0.2/x", 0, [], b"")


@pytest.mark.parametrize("method", WIFI_HTTPS_METHODS)
def test_every_method_round_trips(method):
    rendered = render_wifi_https_blob_body(url=WEBHOOK_URL, method=method, body="x")

    assert parse_wifi_https_blob_body(rendered)["method"] == method


def test_parse_returns_fields_and_trailer_and_re_renders_exactly():
    region = render_wifi_https_blob_body(
        url=WEBHOOK_URL,
        method="POST",
        headers=[("Authorization", "Bearer t0ken"), ("X-Dup", "1"), ("X-Dup", "2")],
        body='{"slot": 1}',
    )
    blob = region + bytes([0xA7, 0x00])

    fields = parse_wifi_https_blob_body(blob)

    assert fields == {
        "url": WEBHOOK_URL,
        "method": "POST",
        "headers": [["Authorization", "Bearer t0ken"], ["X-Dup", "1"], ["X-Dup", "2"]],
        "body": '{"slot": 1}',
        "trailer_hex": "a7 00",
    }
    again = render_wifi_https_blob_body(
        url=fields["url"], method=fields["method"], headers=fields["headers"], body=fields["body"]
    )
    assert again + bytes.fromhex(fields["trailer_hex"]) == blob


def test_parse_accepts_the_hex_string_form():
    region = render_wifi_https_blob_body(url=WEBHOOK_URL, method="POST")

    assert parse_wifi_https_blob_body(region.hex(" "))["url"] == WEBHOOK_URL


def test_non_ascii_text_round_trips_as_utf8():
    region = render_wifi_https_blob_body(
        url="https://ha.example/api/webhook/café",
        method="POST",
        headers=[("X-Name", "Woonkamer éè")],
        body='{"name": "客厅"}',
    )

    fields = parse_wifi_https_blob_body(region)

    assert fields["url"].endswith("café")
    assert fields["headers"] == [["X-Name", "Woonkamer éè"]]
    assert fields["body"] == '{"name": "客厅"}'


@pytest.mark.parametrize(
    "kwargs, message",
    [
        ({"url": WEBHOOK_URL, "method": "DELETE"}, "method"),
        ({"url": "", "method": "GET"}, "scheme"),
        ({"url": "ftp://ha.example/x", "method": "GET"}, "scheme"),
        ({"url": WEBHOOK_URL, "method": "GET", "headers": [("", "v")]}, "key"),
        ({"url": WEBHOOK_URL, "method": "GET", "headers": [("k" * 256, "v")]}, "key"),
        ({"url": WEBHOOK_URL, "method": "GET", "headers": [("a", "b", "c")]}, "pair"),
        ({"url": WEBHOOK_URL, "method": "GET", "headers": [("k", "v")] * 256}, "255"),
        ({"url": WEBHOOK_URL, "method": "POST", "body": "x" * 0xFFFF}, "65535"),
    ],
)
def test_render_rejects(kwargs, message):
    with pytest.raises(ValueError, match=message):
        render_wifi_https_blob_body(**kwargs)


def _good() -> bytes:
    return render_wifi_https_blob_body(
        url=WEBHOOK_URL, method="POST", headers=[("Content-Type", "application/json")], body="{}"
    )


@pytest.mark.parametrize(
    "blob, message",
    [
        (b"\x00\x06\x00", "too short"),
        ((0xFFFF).to_bytes(2, "big") + _good()[2:], "does not fit"),
        ((5).to_bytes(2, "big") + _good()[2:], "does not fit"),
        (_good()[0:2] + (0x7FFF).to_bytes(2, "big") + _good()[4:], "url runs past"),
        (_hand_built("http://h/x", 3, [], b""), "method byte 3"),
        (_hand_built("http://h/x", 1, [(b"Content-Type", b"x" * 40)], b"")[:-10], "does not fit"),
    ],
)
def test_parse_rejects(blob, message):
    with pytest.raises(ValueError, match=message):
        parse_wifi_https_blob_body(blob)


def test_parse_rejects_a_header_count_past_the_declared_length():
    region = bytearray(render_wifi_https_blob_body(url="http://h/x", method="GET"))
    region[2 + 2 + len(b"http://h/x") + 1] = 1  # one header announced, none present

    with pytest.raises(ValueError, match="header runs past"):
        parse_wifi_https_blob_body(bytes(region))


def test_parse_rejects_invalid_utf8_in_the_body():
    region = render_wifi_https_blob_body(url="http://h/x", method="POST", body="ab")
    broken = region[:-2] + b"\xff\xfe"

    with pytest.raises(ValueError):
        parse_wifi_https_blob_body(broken)


# ---- records made in the iOS app (#329) -------------------------------------
#
# Captured from the vendor's iOS app on an X2, 2026-12-17
# (scripts/hub-bench/bench_349_ios_app_capture_ha.py): stored records as
# fetch_blob returns them. The app's length leaves out its own 2 bytes, and
# header lengths count characters (c6).

IOS_C2_GET_ONE_HEADER = bytes.fromhex(
    "00 3a 00 1c 68 74 74 70 3a 2f 2f 31 39 32 2e 31 36 38 2e 32 2e 31 37 36 3a 38 37 36 35 2f 63 32"
    " 00 01 0d 41 75 74 68 6f 72 69 7a 61 74 69 6f 6e 00 0a 42 61 73 69 63 20 74 65 73 74"
)
IOS_C4_POST_BODY = bytes.fromhex(
    "00 2e 00 1c 68 74 74 70 3a 2f 2f 31 39 32 2e 31 36 38 2e 32 2e 31 37 36 3a 38 37 36 35 2f 63 34"
    " 01 00 7b e2 80 9c 74 65 73 74 e2 80 9d 3a 31 7d"
)
IOS_C6_CHARACTER_LENGTHS = bytes.fromhex(
    "00 34 00 1c 68 74 74 70 3a 2f 2f 31 39 32 2e 31 36 38 2e 32 2e 31 37 36 3a 38 37 36 35 2f 63 36"
    " 01 01 04 7b e2 80 9c 74 e2 80 9d 00 04 e2 80 9d c3 a9 e2 80 9d 7d"
)
IOS_URL = "http://192.168.2.176:8765/"


@pytest.mark.parametrize("blob", [IOS_C2_GET_ONE_HEADER, IOS_C4_POST_BODY, IOS_C6_CHARACTER_LENGTHS])
def test_ios_records_declare_two_bytes_less_than_they_hold(blob):
    assert int.from_bytes(blob[0:2], "big") == len(blob) - 2


def test_ios_record_without_a_body_reads():
    fields = parse_wifi_https_blob_body(IOS_C2_GET_ONE_HEADER)

    assert fields == {
        "url": IOS_URL + "c2",
        "method": "GET",
        "headers": [["Authorization", "Basic test"]],
        "body": "",
        "trailer_hex": "",
        "_app_form": ["length_excludes_itself"],
    }


def test_ios_record_keeps_its_whole_body():
    # Read by our own length, the last 2 body bytes became a trailer.
    fields = parse_wifi_https_blob_body(IOS_C4_POST_BODY)

    assert fields["body"] == "{“test”:1}"
    assert fields["trailer_hex"] == ""


def test_ios_record_with_character_header_lengths_reads():
    fields = parse_wifi_https_blob_body(IOS_C6_CHARACTER_LENGTHS)

    assert fields["headers"] == [["{“t”", "”é”}"]]
    assert fields["body"] == ""
    assert fields["_app_form"] == ["length_excludes_itself", "header_lengths_in_characters"]


@pytest.mark.parametrize("blob", [IOS_C2_GET_ONE_HEADER, IOS_C4_POST_BODY, IOS_C6_CHARACTER_LENGTHS])
def test_ios_records_decode_with_plain_fields(blob):
    decoded = try_decode_blob("wifi_ip", blob)

    assert decoded is not None
    assert set(decoded["fields"]) == {"url", "method", "headers", "body"}
    assert decoded["trailer_hex"] == ""


@pytest.mark.parametrize("blob", [IOS_C2_GET_ONE_HEADER, IOS_C4_POST_BODY, IOS_C6_CHARACTER_LENGTHS])
def test_ios_records_re_encode_in_our_layout(blob):
    decoded = try_decode_blob("wifi_ip", blob)

    again = encode_decoded_blob(decoded)

    assert again == render_wifi_https_blob_body(**decoded["fields"])
    assert int.from_bytes(again[0:2], "big") == len(again)
    assert try_decode_blob("wifi_ip", again)["fields"] == decoded["fields"]


def test_re_encoding_repairs_character_header_lengths():
    decoded = try_decode_blob("wifi_ip", IOS_C6_CHARACTER_LENGTHS)

    again = encode_decoded_blob(decoded)

    key, value = "{“t”", "”é”}"
    assert again[34] == len(key.encode("utf-8")) == 8
    assert int.from_bytes(again[35 + 8 : 37 + 8], "big") == len(value.encode("utf-8")) == 9


def test_our_layout_with_a_two_byte_binary_trailer_still_reads_as_a_trailer():
    region = render_wifi_https_blob_body(url=WEBHOOK_URL, method="POST", body="{}")

    fields = parse_wifi_https_blob_body(region + bytes([0xA7, 0x00]))

    assert fields["body"] == "{}"
    assert fields["trailer_hex"] == "a7 00"
    assert "_app_form" not in fields


def test_a_record_in_neither_form_stays_refused():
    # nnordrum's #329 shape with a header value one byte longer than it says
    broken = bytearray(IOS_C2_GET_ONE_HEADER)
    broken[-11] = 0x0B

    with pytest.raises(ValueError):
        parse_wifi_https_blob_body(bytes(broken))
    assert try_decode_blob("wifi_ip", bytes(broken)) is None
