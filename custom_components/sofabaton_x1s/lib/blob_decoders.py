"""Structural decoders for command-blob device classes.

Five device classes carry user-meaningful structure inside their
stored command blobs:

* ``wifi_ip`` — host + port + full HTTP request text
* ``wifi_roku`` — URL path fragment for Roku ECP
* ``wifi_hue`` — Hue REST URL path + body block
* ``wifi_sonos`` — Sonos UPnP/SOAP path + envelope body
* ``ir`` — descriptive replay blobs (``P:Sony12 R:... etc.``);
  non-descriptive learned-IR blobs fail content-sniff and stay raw

This module provides round-trip decode / encode functions for each so
backup payloads can ship a parallel ``decoded`` block next to the raw
``data_hex`` (purely additive, never replacing the wire bytes), and so
the Fetch Blob tool can offer a descriptive/hex toggle for these
classes through a single uniform path.

Design rules (mirrors docs/protocol/command-blob-decoders.md):

* The decoder reads the structural prefix, then captures everything
  after the body verbatim into ``trailer_hex``. Trailer bytes are
  opaque — checksums, readback framing, padding nulls — and the
  encoder re-emits them unchanged.
* Every public encode/decode pair MUST satisfy
  ``encode(decode(data)) == data`` byte-for-byte.
* ``try_decode_blob`` is the high-level entry point: it runs decode,
  runs encode on the result, and only returns a structured block when
  the round-trip is exact. Any mismatch returns ``None``, allowing
  callers to fall back to raw ``data_hex`` without thinking about why.
* The IR decoder is *content-sniffed* — it only succeeds when the
  blob carries the descriptive-protocol magic prefix. Non-descriptive
  (raw learned-IR / database) blobs return ``None`` so the caller
  keeps the existing raw-hex behavior.

A ``wifi_ip`` device on the X2 may also hold URL records (code type 0x21,
``render_wifi_https_blob_body`` / ``parse_wifi_https_blob_body``); the
``wifi_ip`` decoder reads both kinds, and decoded fields with a ``url``
key are the URL kind.

This module does not import anything from the rest of the integration
and has no I/O. It is safe to import from both the device-backup path
and the Fetch Blob result builder.
"""

from __future__ import annotations

from typing import Any, Callable, Dict, Sequence, Tuple

from .protocol_const import (
    DEVICE_CLASS_IR,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_SONOS,
    normalize_device_class,
)


# Classes this module knows how to round-trip. Anything else returns
# ``None`` from :func:`try_decode_blob` and the caller treats the row
# as undecoded.
#
# Note: ``ir`` is in this list but the decoder is *content-sniffed*,
# not class-gated — non-descriptive IR blobs will still return ``None``
# and fall back to raw hex. ``is_decodable_class("ir")`` therefore
# means "this class *can* carry decoded structure," not "every blob in
# this class does."
DECODABLE_CLASSES: Tuple[str, ...] = (
    DEVICE_CLASS_WIFI_IP,
    DEVICE_CLASS_WIFI_ROKU,
    DEVICE_CLASS_WIFI_HUE,
    DEVICE_CLASS_WIFI_SONOS,
    DEVICE_CLASS_WIFI_MQTT,
    DEVICE_CLASS_IR,
)


# ---------------------------------------------------------------------------
# Per-class decoders / encoders
# ---------------------------------------------------------------------------


def _coerce_blob_bytes(data: Any) -> bytes:
    """Accept bytes / bytearray / hex-string forms and return raw bytes.

    The hex form is what every caller in this codebase actually has —
    backup rows carry ``data_hex`` and the Fetch Blob result carries
    ``command_blob`` as a space-separated hex string. Accepting both
    forms means the decoder can be invoked uniformly from either site.
    """

    if isinstance(data, (bytes, bytearray)):
        return bytes(data)
    if isinstance(data, str):
        cleaned = data.replace(" ", "").replace("\n", "").replace("\r", "")
        if not cleaned:
            return b""
        try:
            return bytes.fromhex(cleaned)
        except ValueError as exc:
            raise ValueError(f"invalid hex blob string: {data!r}") from exc
    raise TypeError(f"unsupported blob input type: {type(data).__name__}")


def _bytes_to_hex(data: bytes) -> str:
    """Render bytes as the space-separated lowercase hex this project uses."""

    return data.hex(" ")


# ---- wifi_ip (class 0x1C) -------------------------------------------------
#
# Wire body layout:
#   [0..4]   = IPv4 octets (network order)
#   [4..6]   = port (big-endian)
#   [6..8]   = HTTP text length N (big-endian)
#   [8..8+N] = HTTP request text (ASCII)
#   [8+N..]  = opaque trailer
#
# HTTP text rendering rule (must round-trip exactly):
#
#   "{method} {path} HTTP/1.1\r\n"
#   "Host:{host}:{port}\r\n"
#   "{header}\r\n"                          (only if header non-empty)
#   "Content-Type:{content_type}\r\n"       (only if content_type non-empty)
#   "Content-Length:{len(body)}\r\n\r\n{body}"  (only if body non-empty)
#   "\r\n"                                  (unconditional terminator)
#
# Notes:
#   * When ``body`` is empty there is no Content-Length line and no
#     blank-line separator; the text ends with the unconditional "\r\n"
#     terminator (so a bodyless request ending in a Content-Type line
#     finishes with "\r\n\r\n" — one from the line itself, one from
#     the terminator).
#   * The decoder stores neither ``Host`` nor ``Content-Length`` in the
#     fields: ``Host`` is reconstructed from ``host`` + ``port`` on
#     encode (and verified against the structural prefix on decode),
#     and ``Content-Length`` is recomputed from ``len(body)`` on encode.


def _decode_wifi_ip(data: bytes) -> Dict[str, Any]:
    if len(data) < 8:
        raise ValueError("wifi_ip blob too short for IP/port/length header")
    host = "{0}.{1}.{2}.{3}".format(data[0], data[1], data[2], data[3])
    port = int.from_bytes(data[4:6], "big")
    text_len = int.from_bytes(data[6:8], "big")
    if len(data) < 8 + text_len:
        raise ValueError("wifi_ip blob shorter than declared HTTP text length")
    try:
        text = data[8 : 8 + text_len].decode("ascii")
    except UnicodeDecodeError as exc:
        raise ValueError("wifi_ip HTTP text region is not ASCII") from exc
    trailer = data[8 + text_len :]

    method, path, header, content_type, body = _parse_wifi_ip_http_text(
        text, host=host, port=port
    )

    return {
        "host": host,
        "port": port,
        "method": method,
        "path": path,
        "header": header,
        "content_type": content_type,
        "body": body,
        "trailer_hex": _bytes_to_hex(trailer),
    }


def _parse_wifi_ip_http_text(
    text: str, *, host: str, port: int
) -> Tuple[str, str, str, str, str]:
    """Split the HTTP text into ``(method, path, header, content_type, body)``.

    The hub's text always ends with an unconditional "\r\n" terminator.
    When there is a body, that terminator follows the body. When there
    is no body, it follows the last header line.

    The function does NOT enforce any structural rule beyond what the
    encoder will round-trip — that means the inner round-trip check in
    :func:`try_decode_blob` is the real gate.
    """

    # The encoder always uses "\r\n\r\n" between Content-Length and the
    # body. For bodyless requests, "\r\n\r\n" appears at the very end
    # (Content-Type-line CRLF + terminator CRLF). The decision rule is:
    # the first "\r\n\r\n" occurrence separates the header section
    # from the body section; everything after it is either empty
    # (bodyless) or "<body>\r\n" (with body — the trailing CRLF is the
    # unconditional terminator).
    separator = "\r\n\r\n"
    sep_index = text.find(separator)
    if sep_index < 0:
        raise ValueError("wifi_ip HTTP text missing CRLFCRLF separator")
    header_section = text[:sep_index]
    body_section = text[sep_index + len(separator) :]

    header_lines = header_section.split("\r\n")
    if not header_lines:
        raise ValueError("wifi_ip HTTP text has no request line")
    request_line = header_lines[0]
    remaining_header_lines = header_lines[1:]

    # Request line: "METHOD PATH HTTP/1.1". Split off the HTTP-version
    # from the right so PATH can theoretically contain spaces.
    rsplit = request_line.rsplit(" ", 1)
    if len(rsplit) != 2 or rsplit[1] != "HTTP/1.1":
        raise ValueError(f"wifi_ip request line malformed: {request_line!r}")
    method, _, path = rsplit[0].partition(" ")
    if not method or not path:
        raise ValueError(f"wifi_ip request line missing method or path: {request_line!r}")

    # Walk header lines, pulling Host / Content-Type / Content-Length
    # into structured slots and accumulating everything else into the
    # free-form ``header`` field. Order within ``header`` is preserved
    # so re-encoded text matches the original.
    expected_host_line = "Host:{0}:{1}".format(host, port)
    saw_host = False
    content_type = ""
    declared_content_length: int | None = None
    extra_header_lines: list[str] = []
    for line in remaining_header_lines:
        if not saw_host and line == expected_host_line:
            saw_host = True
            continue
        if line.startswith("Content-Type:"):
            # First Content-Type wins; subsequent ones would have been
            # written by the user into ``header`` originally, so route
            # extras to the free-form bucket.
            if content_type == "":
                content_type = line[len("Content-Type:") :]
                continue
            extra_header_lines.append(line)
            continue
        if line.startswith("Content-Length:"):
            try:
                declared_content_length = int(line[len("Content-Length:") :])
            except ValueError as exc:
                raise ValueError(
                    f"wifi_ip Content-Length not an integer: {line!r}"
                ) from exc
            continue
        extra_header_lines.append(line)

    if not saw_host:
        raise ValueError(
            f"wifi_ip Host header missing or disagrees with prefix bytes "
            f"(expected {expected_host_line!r})"
        )

    # The body section is either "" (bodyless: terminator only) or
    # "<body>\r\n" (with-body: body + terminator). Anything else means
    # the encoder rule has been violated.
    if body_section == "":
        body = ""
        if declared_content_length is not None:
            raise ValueError(
                "wifi_ip Content-Length present but body section is empty"
            )
    else:
        if not body_section.endswith("\r\n"):
            raise ValueError(
                "wifi_ip body section missing the trailing CRLF terminator"
            )
        body = body_section[:-2]
        if declared_content_length is None:
            raise ValueError(
                "wifi_ip body present but no Content-Length header was found"
            )
        if declared_content_length != len(body):
            raise ValueError(
                "wifi_ip Content-Length disagrees with body length "
                f"(declared {declared_content_length}, actual {len(body)})"
            )

    header_field = "\r\n".join(extra_header_lines)
    return method, path, header_field, content_type, body


def render_wifi_ip_http_text(
    *,
    host: str,
    port: int,
    method: str,
    path: str,
    header: str = "",
    content_type: str = "",
    body: str = "",
) -> bytes:
    """Render the HTTP-request text region of a ``wifi_ip`` command.

    Returns just the bytes that go between the IP/port/length header
    and the trailing checksum — i.e. the substring of ``data_hex``
    starting at offset 8 and ending at offset ``8 + http_len``.

    This is the canonical writer for these bytes. Both the backup
    encoder (:func:`_encode_wifi_ip`) and the wifi-create protocol
    flow (which sends this same text to the hub when defining a new
    IP command) MUST go through it so the two paths never disagree
    on rendering rules.

    The rendering rule, mirrored from the hub's own writer:

    .. code-block::

        "{method} {path} HTTP/1.1\\r\\n"
        "Host:{host}:{port}\\r\\n"
        "{header}\\r\\n"                          (only if header non-empty)
        "Content-Type:{content_type}\\r\\n"       (only if content_type non-empty)
        "Content-Length:{len(body)}\\r\\n\\r\\n{body}"  (only if body non-empty)
        "\\r\\n"                                  (unconditional terminator)

    ``Content-Length`` is recomputed from ``len(body)`` — never
    accepted as an input — so editing the body always produces a
    well-formed request. The trailing ``\\r\\n`` is always emitted.
    """

    chunks: list[str] = []
    chunks.append("{0} {1} HTTP/1.1\r\n".format(method, path))
    chunks.append("Host:{0}:{1}\r\n".format(host, port))
    if header:
        chunks.append(header + "\r\n")
    if content_type:
        chunks.append("Content-Type:" + content_type + "\r\n")
    if body:
        chunks.append("Content-Length:{0}\r\n\r\n".format(len(body)) + body)
    chunks.append("\r\n")
    return "".join(chunks).encode("ascii")


def render_wifi_ip_blob_body(
    *,
    host: str,
    port: int,
    method: str,
    path: str,
    header: str = "",
    content_type: str = "",
    body: str = "",
) -> bytes:
    """Render the structural body of a ``wifi_ip`` command blob.

    Returns ``IP(4) + port(2 BE) + http_len(2 BE) + http_text`` — the
    persisted-blob bytes that precede the per-record checksum
    trailer. Callers that need the full ``data_hex`` form should
    append their own trailer byte (the inner-record checksum, which
    is computed over the outer command record and is NOT part of this
    helper's contract).

    This is the entry point for the wifi-create protocol flow when it
    needs to build the IP block of a ``DEFINE_IP_CMD`` payload. The
    backup encoder uses it too, then appends ``trailer_hex`` from the
    captured row.
    """

    host_parts = host.split(".")
    if len(host_parts) != 4:
        raise ValueError(f"wifi_ip host is not a dotted quad: {host!r}")
    try:
        octets = [int(part) for part in host_parts]
    except ValueError as exc:
        raise ValueError(f"wifi_ip host octet not an int: {host!r}") from exc
    # Range-check before packing: masking first made .256 encode as .0 while
    # the Host line still said .256 (CR-L2-4).
    if not all(0 <= octet <= 255 for octet in octets):
        raise ValueError(f"wifi_ip host octet out of range: {host!r}")
    ip_bytes = bytes(octets)
    if port < 0 or port > 0xFFFF:
        raise ValueError(f"wifi_ip port out of range: {port}")

    text_bytes = render_wifi_ip_http_text(
        host=host,
        port=port,
        method=method,
        path=path,
        header=header,
        content_type=content_type,
        body=body,
    )
    out = bytearray()
    out += ip_bytes
    out += port.to_bytes(2, "big")
    out += len(text_bytes).to_bytes(2, "big")
    out += text_bytes
    return bytes(out)


def _encode_wifi_ip(decoded: Dict[str, Any]) -> bytes:
    body_bytes = render_wifi_ip_blob_body(
        host=str(decoded["host"]),
        port=int(decoded["port"]),
        method=str(decoded["method"]),
        path=str(decoded["path"]),
        header=str(decoded.get("header") or ""),
        content_type=str(decoded.get("content_type") or ""),
        body=str(decoded.get("body") or ""),
    )
    trailer = bytes.fromhex(str(decoded.get("trailer_hex") or "").replace(" ", ""))
    return body_bytes + trailer


# ---- wifi_https (code type 0x21, X2) ---------------------------------------
#
# Wire body layout, bench-validated on an X2 2026-10-24: a record written in
# this layout is stored, read back unchanged and executed with the method,
# headers and body as written (docs/internal/wifi-webhook-transport-plan.md,
# W2-W4):
#   [0..2]       = request-region length T (big-endian; counts these 2 bytes)
#   [2..4]       = URL length U (big-endian)
#   [4..4+U]     = URL (UTF-8): scheme, host, port, path and query
#   [4+U]        = method: 0 GET, 1 POST, 2 PUT
#   [5+U]        = header count
#   per header   = key length (1) + key + value length (2, BE) + value (UTF-8)
#   [..T]        = request body (UTF-8)
#   [T..]        = opaque trailer
#
# Unlike ``wifi_ip`` there is no IPv4/port prefix and no request text: the
# URL names the target, ``https`` included. These records live on an
# ordinary ``wifi_ip`` device, so the ``wifi_ip`` decoder reads them too
# (below) instead of a device class of their own.
#
# Records made in the vendor's iOS app differ in two ways (#329; captured
# from the app on an X2 2026-12-17, scripts/hub-bench/bench_349_*):
#   * T leaves out its own 2 bytes: T = len(region) - 2, with or without
#     headers or a body;
#   * header key and value lengths count characters, not bytes, so a
#     non-ASCII header has lengths shorter than its UTF-8 text.
# The hub stores them as sent. It does not bound the body by T: the body
# it sends is everything after the last header. The reader accepts both
# app forms, and only when they reproduce the record byte for byte; the
# writer always writes the layout above, which also repairs the second
# form (the hub mangles a header whose lengths count characters).

WIFI_HTTPS_METHODS: Tuple[str, ...] = ("GET", "POST", "PUT")
_WIFI_HTTPS_SCHEMES = ("http://", "https://")

# Private decoded key naming the app form a record was read in; see
# ``try_decode_blob``, which keeps it out of the public fields.
_APP_FORM_KEY = "_app_form"
_APP_FORM_LENGTH = "length_excludes_itself"
_APP_FORM_HEADER_CHARS = "header_lengths_in_characters"


def render_wifi_https_blob_body(
    *,
    url: str,
    method: str,
    headers: Sequence[Sequence[str]] = (),
    body: str = "",
) -> bytes:
    """Render the request region of a ``wifi_https`` (0x21) command record.

    ``headers`` is an ordered sequence of ``(key, value)`` pairs; order and
    duplicates are kept. Returns the bytes that precede the record's
    trailer; callers append their own checksum, as with
    :func:`render_wifi_ip_blob_body`.
    """

    return _render_wifi_https(url=url, method=method, headers=headers, body=body, app_form=())


def _render_wifi_https(
    *,
    url: str,
    method: str,
    headers: Sequence[Sequence[str]],
    body: str,
    app_form: Sequence[str],
) -> bytes:
    """The request region, in our layout or (to check a read) an app form."""

    method_name = str(method or "").upper()
    if method_name not in WIFI_HTTPS_METHODS:
        raise ValueError(
            f"wifi_https method must be one of {', '.join(WIFI_HTTPS_METHODS)}: {method!r}"
        )
    url_text = str(url or "")
    if not url_text.lower().startswith(_WIFI_HTTPS_SCHEMES):
        raise ValueError(f"wifi_https url needs an http:// or https:// scheme: {url!r}")
    url_bytes = url_text.encode("utf-8")
    header_pairs = [tuple(pair) for pair in headers]
    if len(header_pairs) > 0xFF:
        raise ValueError(f"wifi_https takes at most 255 headers, got {len(header_pairs)}")
    in_characters = _APP_FORM_HEADER_CHARS in app_form

    out = bytearray()
    out += len(url_bytes).to_bytes(2, "big")
    out += url_bytes
    out.append(WIFI_HTTPS_METHODS.index(method_name))
    out.append(len(header_pairs))
    for pair in header_pairs:
        if len(pair) != 2:
            raise ValueError(f"wifi_https header must be a (key, value) pair: {pair!r}")
        key_text, value_text = str(pair[0]), str(pair[1])
        key_bytes = key_text.encode("utf-8")
        value_bytes = value_text.encode("utf-8")
        key_len = len(key_text) if in_characters else len(key_bytes)
        value_len = len(value_text) if in_characters else len(value_bytes)
        if not key_bytes or key_len > 0xFF:
            raise ValueError(f"wifi_https header key must be 1..255 bytes: {pair[0]!r}")
        if value_len > 0xFFFF:
            raise ValueError(f"wifi_https header value is {value_len} long, the limit is 65535")
        out.append(key_len)
        out += key_bytes
        out += value_len.to_bytes(2, "big")
        out += value_bytes
    out += str(body or "").encode("utf-8")

    total = len(out) + (0 if _APP_FORM_LENGTH in app_form else 2)
    if total > 0xFFFF:
        raise ValueError(f"wifi_https request region is {total} bytes, the limit is 65535")
    return total.to_bytes(2, "big") + bytes(out)


def _take_utf8_characters(raw: bytes, pos: int, count: int) -> int:
    """Offset just past ``count`` UTF-8 characters from ``pos``."""

    for _ in range(count):
        if pos >= len(raw):
            raise ValueError("wifi_https header runs past the record")
        lead = raw[pos]
        if lead < 0x80:
            width = 1
        elif lead >> 5 == 0b110:
            width = 2
        elif lead >> 4 == 0b1110:
            width = 3
        elif lead >> 3 == 0b11110:
            width = 4
        else:
            raise ValueError("wifi_https header is not UTF-8")
        pos += width
    if pos > len(raw):
        raise ValueError("wifi_https header runs past the record")
    return pos


def _parse_wifi_https_app_form(raw: bytes, in_characters: bool) -> Dict[str, Any]:
    """Read an app-made record: T = len - 2, the body runs to the end.

    Header lengths count bytes, or characters when ``in_characters``.
    Raises ``ValueError`` when the record does not read this way, or when
    rendering the result in the same form does not give ``raw`` back.
    """

    url_len = int.from_bytes(raw[2:4], "big")
    pos = 4 + url_len
    if pos + 2 > len(raw):
        raise ValueError("wifi_https url runs past the record")
    url = raw[4:pos].decode("utf-8")
    method_code = raw[pos]
    if method_code >= len(WIFI_HTTPS_METHODS):
        raise ValueError(f"wifi_https method byte {method_code} is unknown")
    header_count = raw[pos + 1]
    pos += 2
    headers: list = []
    for _ in range(header_count):
        if pos + 1 > len(raw):
            raise ValueError("wifi_https header runs past the record")
        key_len = raw[pos]
        start = pos + 1
        key_end = _take_utf8_characters(raw, start, key_len) if in_characters else start + key_len
        if key_end + 2 > len(raw):
            raise ValueError("wifi_https header key runs past the record")
        value_len = int.from_bytes(raw[key_end : key_end + 2], "big")
        value_start = key_end + 2
        value_end = (
            _take_utf8_characters(raw, value_start, value_len)
            if in_characters
            else value_start + value_len
        )
        if value_end > len(raw):
            raise ValueError("wifi_https header value runs past the record")
        headers.append([raw[start:key_end].decode("utf-8"), raw[value_start:value_end].decode("utf-8")])
        pos = value_end
    form = [_APP_FORM_LENGTH] + ([_APP_FORM_HEADER_CHARS] if in_characters else [])
    fields = {
        "url": url,
        "method": WIFI_HTTPS_METHODS[method_code],
        "headers": headers,
        "body": raw[pos:].decode("utf-8"),
        "trailer_hex": "",
        _APP_FORM_KEY: form,
    }
    again = _render_wifi_https(
        url=url, method=fields["method"], headers=headers, body=fields["body"], app_form=form
    )
    if again != raw:
        raise ValueError("wifi_https record does not read back in the app's form")
    return fields


def parse_wifi_https_blob_body(data: Any) -> Dict[str, Any]:
    """Read a ``wifi_https`` (0x21) record body into its fields.

    Returns ``{"url", "method", "headers", "body", "trailer_hex"}`` with
    ``headers`` as a list of ``[key, value]`` pairs. Inverse of
    :func:`render_wifi_https_blob_body` plus the trailer. A record in one
    of the iOS app's forms (see above) reads with its whole tail as the
    body, no trailer, and one more key, ``_app_form``, naming the form.
    Raises ``ValueError`` for anything that does not follow the layout.
    """

    raw = _coerce_blob_bytes(data)
    if len(raw) < 6:
        raise ValueError("wifi_https blob too short for its length header")
    total = int.from_bytes(raw[0:2], "big")
    if total < 6 or total > len(raw):
        raise ValueError(
            f"wifi_https declared length {total} does not fit a {len(raw)}-byte blob"
        )
    if total == len(raw) - 2:
        # The iOS app's length. Our layout with a 2-byte trailer looks the
        # same; it only reads as an app form when the tail is text.
        for in_characters in (False, True):
            try:
                return _parse_wifi_https_app_form(raw, in_characters)
            except ValueError:  # includes UnicodeDecodeError
                continue
    url_len = int.from_bytes(raw[2:4], "big")
    pos = 4 + url_len
    if pos + 2 > total:
        raise ValueError("wifi_https url runs past the declared length")
    url = raw[4:pos].decode("utf-8")
    method_code = raw[pos]
    if method_code >= len(WIFI_HTTPS_METHODS):
        raise ValueError(f"wifi_https method byte {method_code} is unknown")
    header_count = raw[pos + 1]
    pos += 2
    headers: list = []
    for _ in range(header_count):
        if pos + 1 > total:
            raise ValueError("wifi_https header runs past the declared length")
        key_len = raw[pos]
        pos += 1
        if pos + key_len + 2 > total:
            raise ValueError("wifi_https header key runs past the declared length")
        key = raw[pos : pos + key_len].decode("utf-8")
        pos += key_len
        value_len = int.from_bytes(raw[pos : pos + 2], "big")
        pos += 2
        if pos + value_len > total:
            raise ValueError("wifi_https header value runs past the declared length")
        value = raw[pos : pos + value_len].decode("utf-8")
        pos += value_len
        headers.append([key, value])
    body = raw[pos:total].decode("utf-8")
    return {
        "url": url,
        "method": WIFI_HTTPS_METHODS[method_code],
        "headers": headers,
        "body": body,
        "trailer_hex": _bytes_to_hex(raw[total:]),
    }


# A ``wifi_ip`` device holds either record kind: the request-text record
# (code type 0x1C, X1S/X2) or the URL record (0x21, X2). The decoded fields
# tell them apart: ``url`` names the URL kind.


def _decode_wifi_ip_record(data: bytes) -> Dict[str, Any]:
    try:
        return _decode_wifi_ip(data)
    except ValueError:
        return parse_wifi_https_blob_body(data)


def _encode_wifi_ip_record(decoded: Dict[str, Any]) -> bytes:
    if "url" not in decoded:
        return _encode_wifi_ip(decoded)
    trailer = bytes.fromhex(str(decoded.get("trailer_hex") or "").replace(" ", ""))
    # ``_app_form`` only reaches here from try_decode_blob's own round trip;
    # the editor's decoded blocks never carry it, so edits write our layout.
    return (
        _render_wifi_https(
            url=str(decoded["url"]),
            method=str(decoded["method"]),
            headers=[tuple(pair) for pair in decoded.get("headers") or ()],
            body=str(decoded.get("body") or ""),
            app_form=tuple(decoded.get(_APP_FORM_KEY) or ()),
        )
        + trailer
    )


# ---- wifi_roku (class 0x0A) ----------------------------------------------
#
# Wire body layout:
#   [0]      = path length L
#   [1..1+L] = URL path fragment (ASCII), e.g. "launch/<appid>"
#   [1+L..]  = opaque trailer


def render_wifi_roku_blob_body(*, path: str) -> bytes:
    """Render the structural body of a ``wifi_roku`` command blob.

    Returns ``len(path)(1) + path`` — the persisted-blob bytes that
    precede the per-record checksum trailer. Callers that need the
    full ``data_hex`` form should append their own trailer bytes
    (the inner-record checksum, which is computed over the outer
    command record and is NOT part of this helper's contract).

    This is the entry point for the X1 wifi_roku create flow when it
    needs to build the action-path region of its ``define-command``
    payload. The backup encoder uses it too, then appends
    ``trailer_hex`` from the captured row.

    Note: paths are encoded as ASCII with no leading slash — Roku ECP
    paths are written as ``launch/<appid>``, ``keypress/<key>``, etc.
    """

    path_bytes = path.encode("ascii")
    if len(path_bytes) > 0xFF:
        raise ValueError(f"wifi_roku path too long ({len(path_bytes)} bytes)")
    out = bytearray()
    out.append(len(path_bytes))
    out += path_bytes
    return bytes(out)


def _decode_wifi_roku(data: bytes) -> Dict[str, Any]:
    if len(data) < 1:
        raise ValueError("wifi_roku blob is empty")
    path_len = data[0]
    if len(data) < 1 + path_len:
        raise ValueError("wifi_roku blob shorter than declared path length")
    try:
        path = data[1 : 1 + path_len].decode("ascii")
    except UnicodeDecodeError as exc:
        raise ValueError("wifi_roku path is not ASCII") from exc
    trailer = data[1 + path_len :]
    return {
        "path": path,
        "trailer_hex": _bytes_to_hex(trailer),
    }


def _encode_wifi_roku(decoded: Dict[str, Any]) -> bytes:
    body = render_wifi_roku_blob_body(path=str(decoded["path"]))
    trailer = bytes.fromhex(str(decoded.get("trailer_hex") or "").replace(" ", ""))
    return body + trailer


# ---- wifi_hue (class 0x1A) and wifi_sonos (class 0x1B) -------------------
#
# These two classes share the same wire layout. The semantic difference
# (Hue REST vs Sonos UPnP/SOAP) lives in what the user puts into
# ``path`` and ``body_block``; the encoder/decoder is one routine.
#
# Wire body layout:
#   [0]                  = path length P (1 byte)
#   [1..3]               = body-block length B (big-endian, 2 bytes)
#   [3..3+P]             = URL path fragment (ASCII)
#   [3+P..3+P+B]         = body block (ASCII)
#   [3+P+B..]            = opaque trailer
#
# ``body_block`` is a single ASCII region the hub injects between the
# request-line/Host headers (built from the device-level IP/port at
# replay time) and the network write. It contains, in observed
# samples, any extra header lines followed by a Content-Length line, a
# blank line, and the request body. The line terminator inside
# body_block is bare "\n", not "\r\n". Decoding treats it as a flat
# string; editors that want sub-structure can layer their own parser
# on top.


def _decode_wifi_hue_like(data: bytes) -> Dict[str, Any]:
    if len(data) < 3:
        raise ValueError("hue/sonos blob too short for length header")
    path_len = data[0]
    body_len = int.from_bytes(data[1:3], "big")
    end = 3 + path_len + body_len
    if len(data) < end:
        raise ValueError(
            "hue/sonos blob shorter than declared path + body length"
        )
    try:
        path = data[3 : 3 + path_len].decode("ascii")
    except UnicodeDecodeError as exc:
        raise ValueError("hue/sonos path is not ASCII") from exc
    try:
        body_block = data[3 + path_len : end].decode("ascii")
    except UnicodeDecodeError as exc:
        raise ValueError("hue/sonos body block is not ASCII") from exc
    trailer = data[end:]
    return {
        "path": path,
        "body_block": body_block,
        "trailer_hex": _bytes_to_hex(trailer),
    }


def _encode_wifi_hue_like(decoded: Dict[str, Any]) -> bytes:
    path = str(decoded["path"])
    body_block = str(decoded.get("body_block") or "")
    trailer = bytes.fromhex(str(decoded.get("trailer_hex") or "").replace(" ", ""))

    path_bytes = path.encode("ascii")
    body_bytes = body_block.encode("ascii")
    if len(path_bytes) > 0xFF:
        raise ValueError(f"hue/sonos path too long ({len(path_bytes)} bytes)")
    if len(body_bytes) > 0xFFFF:
        raise ValueError(
            f"hue/sonos body block too long ({len(body_bytes)} bytes)"
        )

    out = bytearray()
    out.append(len(path_bytes))
    out += len(body_bytes).to_bytes(2, "big")
    out += path_bytes
    out += body_bytes
    out += trailer
    return bytes(out)


# ---- ir descriptive replay blobs -----------------------------------------
#
# Wire body layout (descriptive variant only):
#   [0..2]               = declared length L (big-endian, 2 bytes)
#   [2..6]               = magic marker 00 00 11 00
#   [6..8]               = magic marker 94 70
#   [8..8+L]             = descriptor ASCII (e.g. "P:Sony12 R:40000 D:1 F:18 MUL:2")
#   [8+L..]              = opaque trailer (typically 4 trailing nulls
#                          from the hub's writer, captured verbatim)
#
# The decoder is content-sniffed via the magic bytes — non-descriptive
# IR blobs (raw learned-IR captures, database-style binary blobs) do
# not match and the decoder returns None so the caller falls back to
# raw hex. This preserves the existing behavior for IR rows that did
# not have a structured form before.
#
# IMPORTANT — round-trip fidelity:
#   The descriptor is stored as raw bytes [8..8+L] without any
#   normalization. The hub's own write-side builder canonicalizes
#   DenonK descriptors (adds a CHECKSUM: field when missing), but
#   running that canonicalizer on a dumped descriptor would change the
#   bytes and break round-trip. The encoder here re-emits whatever the
#   decoder captured.


_DESCRIPTIVE_IR_MAGIC = b"\x00\x00\x11\x00\x94\x70"


def render_ir_descriptive_blob_body(descriptor: str) -> bytes:
    """Render the structural body of a descriptive IR command blob.

    Returns ``declared_length(2 BE) + magic(6) + descriptor_bytes`` —
    the persisted-blob bytes that precede the writer's trailing-nulls
    convention and any readback framing.

    This is the canonical byte-layout writer for descriptive replay
    payloads. Two call sites share it:

    * :func:`_encode_descriptive_ir` (round-trip path) — emits this
      body, then appends ``trailer_hex`` from the captured row. The
      trailer typically starts with four ``0x00`` bytes (the writer's
      trailing-nulls convention) plus whatever framing bytes the
      readback path added.
    * :func:`lib.commands.build_descriptive_ir_blob_body` (synthesis
      path) — runs whitespace normalization, ``P:`` validation, and
      DenonK canonicalization on the descriptor first, then emits
      this body followed by the writer's four trailing ``0x00``
      bytes. Synthesis callers MUST keep that convention; round-trip
      callers MUST NOT — they re-emit whatever trailer was captured.

    The helper itself is intentionally minimal: it knows the byte
    layout and nothing about policy. Callers add canonicalization,
    validation, and trailer convention on top.
    """

    descriptor_bytes = descriptor.encode("ascii")
    if len(descriptor_bytes) > 0xFFFF:
        raise ValueError(
            f"ir descriptor too long ({len(descriptor_bytes)} bytes)"
        )
    return (
        len(descriptor_bytes).to_bytes(2, "big")
        + _DESCRIPTIVE_IR_MAGIC
        + descriptor_bytes
    )


def _decode_descriptive_ir(data: bytes) -> Dict[str, Any]:
    if len(data) < 8:
        raise ValueError("ir blob too short for descriptive header")
    if data[2:8] != _DESCRIPTIVE_IR_MAGIC:
        # Content sniff fails — caller falls back to raw hex via the
        # None return from try_decode_blob.
        raise ValueError("ir blob is not a descriptive replay payload")
    declared_len = int.from_bytes(data[0:2], "big")
    if declared_len <= 0:
        raise ValueError("ir descriptor declared length is zero")
    text_end = 8 + declared_len
    if text_end > len(data):
        raise ValueError("ir descriptor runs past end of blob")
    try:
        descriptor = data[8:text_end].decode("ascii")
    except UnicodeDecodeError as exc:
        raise ValueError("ir descriptor is not ASCII") from exc
    trailer = data[text_end:]
    return {
        "descriptor": descriptor,
        "trailer_hex": _bytes_to_hex(trailer),
    }


def _encode_descriptive_ir(decoded: Dict[str, Any]) -> bytes:
    body = render_ir_descriptive_blob_body(str(decoded["descriptor"]))
    trailer = bytes.fromhex(str(decoded.get("trailer_hex") or "").replace(" ", ""))
    return body + trailer


# ---- ir raw-timing replay blobs -------------------------------------------
#
# Wire body layout (raw-timing variant), live-validated 2026-08-31 against
# a vendor-cloud Samsung deploy on a physical TV (bench session,
# docs/internal/ha-infrared-plan.md IR0 findings):
#   [0..2]               = timing-section byte length (big-endian, 2 bytes;
#                          4 * number of timing words, terminator excluded)
#   [2..6]               = format field (00 00 00 00 on vendor-cloud raw
#                          deploys; other values observed on learned
#                          captures, semantics not yet mapped)
#   [6..8]               = carrier frequency in Hz (big-endian, 2 bytes)
#   [8..8+4N]            = alternating mark/space durations in microseconds,
#                          each one big-endian 4 bytes, mark first
#   [-4..]               = terminator 00 00 00 00
# Stored records carry one extra trailing byte after the terminator (a
# save-tail byte whose algorithm is not simple sum8); it is NOT required
# for one-shot playback and the builder does not emit it.
#
# CAUTION - the hub happily ACKs a malformed body and then emits nothing:
# the earlier IrScrutinizer-exporter framing (fixed 00 00 03 20 00 00
# header + BE32 carrier) declares a zero length and a 0 Hz carrier under
# this layout, and produced zero photons despite clean 0x0103 acks. Only
# a physically observed device response validates a framing change.
# The builder is the write side only; captured raw blobs are content-
# sniffed elsewhere (lib.proxy_ir_blob) and never decoded to a
# structured form.


_RAW_IR_FORMAT_FIELD = b"\x00\x00\x00\x00"
_RAW_IR_TERMINATOR = b"\x00\x00\x00\x00"

#: Gap appended when a timing sequence ends on a mark. Every hub-validated
#: raw blob ends on a gap (Girr bakes the inter-burst gap into each
#: sequence), while protocol encoders that emit signed timings typically
#: end on the final mark. Provisional value pending IR0 bench validation
#: (docs/internal/ha-infrared-plan.md).
RAW_IR_DEFAULT_TRAILING_GAP_US = 40_000


#: Pronto reference oscillator: carrier Hz = PRONTO_REFERENCE_HZ / freq_word.
_PRONTO_REFERENCE_HZ = 4_145_146


def parse_pronto_hex(text: str) -> tuple[list[int], int]:
    """Parse a learned-format (``0000``) pronto hex string.

    Returns ``(timings_us, carrier_hz)`` where timings alternate
    mark/space in microseconds, mark first - ready for
    :func:`build_raw_ir_blob_body`. The once-burst section is used;
    when it is empty the repeat section is emitted once instead (many
    published codes carry the whole signal in the repeat section).

    Implemented locally on purpose: the ``infrared-protocols`` library's
    pronto API differs between the versions HA cores pin (no hex parser
    at all in 8.x, ``from_pronto_hex`` in 9.x), and the arithmetic is
    small enough to own outright.
    """

    try:
        words = [int(token, 16) for token in text.split()]
    except ValueError as exc:
        raise ValueError(f"not hex words: {exc}") from exc
    if len(words) < 6:
        raise ValueError("pronto code too short (needs preamble + one pair)")
    if any(not 0 <= word <= 0xFFFF for word in words):
        raise ValueError("pronto words must be 16-bit values")
    preamble, freq_word, once_pairs, repeat_pairs = words[:4]
    if preamble != 0x0000:
        raise ValueError(
            f"unsupported pronto format 0x{preamble:04X} (only learned/0000)"
        )
    if freq_word == 0:
        raise ValueError("pronto frequency word is zero")
    expected = 4 + 2 * (once_pairs + repeat_pairs)
    if len(words) != expected:
        raise ValueError(
            f"pronto word count mismatch: preamble declares {expected}, got {len(words)}"
        )
    carrier_hz = round(_PRONTO_REFERENCE_HZ / freq_word)
    if once_pairs:
        start, count = 4, 2 * once_pairs
    else:
        if not repeat_pairs:
            raise ValueError("pronto code has neither once nor repeat pairs")
        start, count = 4, 2 * repeat_pairs
    cycle_us = 1_000_000 / carrier_hz
    timings = [
        max(1, round(word * cycle_us)) for word in words[start : start + count]
    ]
    if any(word == 0 for word in words[start : start + count]):
        raise ValueError("pronto timing word is zero")
    return timings, carrier_hz


def build_raw_ir_blob_body(
    timings_us: Sequence[int],
    carrier_hz: int,
    *,
    trailing_gap_us: int = RAW_IR_DEFAULT_TRAILING_GAP_US,
) -> bytes:
    """Render a raw-timing IR command blob body from mark/space durations.

    ``timings_us`` is a positionally alternating mark/space sequence in
    microseconds, mark first. Signs are ignored (sources like HA's
    ``infrared-protocols`` library emit marks positive and spaces
    negative; the blob encodes alternation by position only). A sequence
    that ends on a mark (odd length) gets ``trailing_gap_us`` appended so
    the body ends on a gap like every hub-validated capture.

    The result is a complete ``library_data`` body: feed it to
    ``play_ir_blob`` for one-shot playback or persist it on an IR device.
    """

    if not timings_us:
        raise ValueError("raw IR timing sequence is empty")
    if not 0 < carrier_hz < 2**32:
        raise ValueError(f"carrier frequency out of range: {carrier_hz}")
    durations = [abs(int(value)) for value in timings_us]
    if any(value == 0 for value in durations):
        raise ValueError("raw IR timing sequence contains a zero duration")
    if len(durations) % 2:
        if not 0 < trailing_gap_us < 2**32:
            raise ValueError(f"trailing gap out of range: {trailing_gap_us}")
        durations.append(int(trailing_gap_us))
    if carrier_hz >= 2**16:
        raise ValueError(f"carrier frequency out of range: {carrier_hz}")
    if 4 * len(durations) >= 2**16:
        raise ValueError(f"raw IR timing sequence too long: {len(durations)}")
    out = bytearray()
    out += (4 * len(durations)).to_bytes(2, "big")
    out += _RAW_IR_FORMAT_FIELD
    out += carrier_hz.to_bytes(2, "big")
    for value in durations:
        if value >= 2**32:
            raise ValueError(f"raw IR duration out of range: {value}")
        out += value.to_bytes(4, "big")
    out += _RAW_IR_TERMINATOR
    return bytes(out)


#: Timings/carrier of the X2 descriptor-parser reset play: four 20 us
#: blips 5 ms apart at 65 kHz. The X2's family-0x0F one-shot play path
#: keeps descriptor (``P:``) parser state across plays - a multi-field
#: descriptor (Panasonic, SharpDVD, DenonK, ...) leaves stale fields that
#: the next descriptor play inherits - and any raw play carrying at least
#: 8 timing words re-initialises it (loopback bench 2026-09-03; fewer words
#: do not, content and carrier are irrelevant). These blips are barely one
#: carrier cycle wide at a carrier outside every consumer IR band, so a
#: receiver sees only undecodable energy. 1 us marks must NOT be used: they
#: corrupt the hub's next emission.
X2_PARSER_RESET_TIMINGS_US: tuple[int, ...] = (20, 5000) * 4
X2_PARSER_RESET_CARRIER_HZ = 65000


def parse_raw_ir_blob_body(blob: bytes) -> Tuple[list, int]:
    """Extract ``(timings_us, carrier_hz)`` from a raw-timing IR blob.

    Inverse of :func:`build_raw_ir_blob_body`, tolerant of the stored
    variants seen on real hubs. Learned captures use the same framing
    with the header fields meaning ``[0:2]`` pulse-block byte length,
    ``[2:4]`` repeat-block byte length, ``[4]`` sign and ``[5:8]`` a
    3-byte carrier; the emit layout's zero format field is the
    degenerate case of that. The word count is taken from the declared
    block lengths whenever they are consistent with the blob, because
    the X1 never writes the zero terminator after a learned capture -
    the slot holds stale RAM from an earlier, longer capture (loopback
    bench, 2026-09-03). Only when the declared lengths do not fit (or a
    zero word sits inside the declared span) are the words read up to
    the first zero terminator word instead. Trailing save-tail byte(s)
    after the terminator slot are ignored either way.

    Raises ``ValueError`` for blobs that are not raw-timing shaped -
    notably descriptive ``P:`` payloads and the pre-2026-08-31 exporter
    framing (whose carrier field reads zero).
    """

    if not isinstance(blob, (bytes, bytearray)) or len(blob) < 8 + 2 * 4 + 4:
        raise ValueError("blob too short for a raw IR timing body")
    if bytes(blob[2:8]) == _DESCRIPTIVE_IR_MAGIC:
        raise ValueError("descriptive IR payload carries no raw timings")
    carrier_hz = int.from_bytes(blob[6:8], "big")
    if not 10_000 <= carrier_hz <= 500_000:
        raise ValueError(f"implausible carrier field: {carrier_hz} Hz")
    timings: list = []
    declared_bytes = int.from_bytes(blob[0:2], "big") + int.from_bytes(blob[2:4], "big")
    if declared_bytes and declared_bytes % 4 == 0 and 8 + declared_bytes + 4 <= len(blob):
        for offset in range(8, 8 + declared_bytes, 4):
            timings.append(int.from_bytes(blob[offset : offset + 4], "big"))
        if any(value == 0 for value in timings):
            timings = []
    if not timings:
        pos = 8
        while pos + 4 <= len(blob):
            word = int.from_bytes(blob[pos : pos + 4], "big")
            pos += 4
            if word == 0:
                break
        else:
            raise ValueError("raw IR blob has no terminator word")
        end = pos - 4
        for offset in range(8, end, 4):
            timings.append(int.from_bytes(blob[offset : offset + 4], "big"))
    if len(timings) < 2:
        raise ValueError("raw IR blob has fewer than two timing words")
    if any(not 20 <= value <= 2_000_000 for value in timings):
        raise ValueError("raw IR blob timing word out of plausible range")
    return timings, carrier_hz


def descriptive_ir_descriptor(blob: bytes) -> str | None:
    """The ASCII descriptor of a descriptive (``P:``) replay blob, or None.

    The one rule every caller uses (CR-L2-8): the descriptive magic, a
    declared length that fits the blob, and ASCII text. The facade's
    ``IrPayload.kind``, the X2 parser-reset gate and the backup decoder all
    classify a blob the same way through this function.
    """

    try:
        return _decode_descriptive_ir(bytes(blob))["descriptor"]
    except (ValueError, TypeError):
        return None


def looks_like_descriptive_ir_blob(blob: bytes) -> bool:
    """True for a well-formed descriptive (``P:``) replay payload."""

    return descriptive_ir_descriptor(blob) is not None


#: Pronto words are 16-bit; longer gaps clamp to the maximum.
_PRONTO_MAX_WORD = 0xFFFF


def render_pronto_hex(timings_us: Sequence[int], carrier_hz: int) -> str:
    """Render timings as a learned-format (``0000``) pronto hex string.

    Inverse of :func:`parse_pronto_hex`: everything goes into the
    once-burst section (multi-frame signals keep their inter-frame gaps
    inline, matching how validated hub blobs carry repeats), the repeat
    section stays empty, and an odd sequence is closed with the default
    trailing gap. Round-trips through ``parse_pronto_hex`` within
    carrier-quantization tolerance.
    """

    if not timings_us:
        raise ValueError("raw IR timing sequence is empty")
    if not 10_000 <= int(carrier_hz) <= 500_000:
        raise ValueError(f"carrier frequency out of range: {carrier_hz}")
    durations = [abs(int(value)) for value in timings_us]
    if any(value == 0 for value in durations):
        raise ValueError("raw IR timing sequence contains a zero duration")
    if len(durations) % 2:
        durations.append(RAW_IR_DEFAULT_TRAILING_GAP_US)
    freq_word = max(1, min(_PRONTO_MAX_WORD, round(_PRONTO_REFERENCE_HZ / int(carrier_hz))))
    cycles_per_us = int(carrier_hz) / 1_000_000
    words = [0x0000, freq_word, len(durations) // 2, 0x0000]
    words += [
        max(1, min(_PRONTO_MAX_WORD, round(value * cycles_per_us)))
        for value in durations
    ]
    return " ".join(f"{word:04X}" for word in words)


def _decode_wifi_mqtt(data: bytes) -> Dict[str, Any]:
    """Decode a ``wifi_mqtt`` (0x20) command record body.

    The body is exactly two bytes — nominally ``(device_id, command_id)``
    as the vendor app writes them — and the hub ignores both: at press
    time it publishes its OWN device and key ids to ``<MAC>/up``. The fields are surfaced
    read-only so the editor can label them as ignored; there is nothing
    to configure.
    """

    if len(data) != 2:
        raise ValueError("wifi_mqtt record body must be exactly two bytes")
    return {
        "device_id": data[0],
        "command_id": data[1],
        "trailer_hex": "",
    }


def _encode_wifi_mqtt(decoded: Dict[str, Any]) -> bytes:
    trailer = bytes.fromhex(str(decoded.get("trailer_hex") or "").replace(" ", ""))
    return (
        bytes([int(decoded["device_id"]) & 0xFF, int(decoded["command_id"]) & 0xFF])
        + trailer
    )


# ---------------------------------------------------------------------------
# Registry + high-level entry points
# ---------------------------------------------------------------------------


_DECODERS: Dict[str, Callable[[bytes], Dict[str, Any]]] = {
    DEVICE_CLASS_WIFI_IP: _decode_wifi_ip_record,
    DEVICE_CLASS_WIFI_ROKU: _decode_wifi_roku,
    DEVICE_CLASS_WIFI_HUE: _decode_wifi_hue_like,
    DEVICE_CLASS_WIFI_SONOS: _decode_wifi_hue_like,
    DEVICE_CLASS_WIFI_MQTT: _decode_wifi_mqtt,
    DEVICE_CLASS_IR: _decode_descriptive_ir,
}

_ENCODERS: Dict[str, Callable[[Dict[str, Any]], bytes]] = {
    DEVICE_CLASS_WIFI_IP: _encode_wifi_ip_record,
    DEVICE_CLASS_WIFI_ROKU: _encode_wifi_roku,
    DEVICE_CLASS_WIFI_HUE: _encode_wifi_hue_like,
    DEVICE_CLASS_WIFI_SONOS: _encode_wifi_hue_like,
    DEVICE_CLASS_WIFI_MQTT: _encode_wifi_mqtt,
    DEVICE_CLASS_IR: _encode_descriptive_ir,
}


def is_decodable_class(device_class: Any) -> bool:
    """Return True for a device-class string this module can round-trip."""

    return normalize_device_class(device_class) in DECODABLE_CLASSES


def try_decode_blob(device_class: Any, data: Any) -> Dict[str, Any] | None:
    """Decode + round-trip-verify a virtual-device command blob.

    Returns a structured ``{"class", "fields", "trailer_hex"}`` mapping
    on success, ``None`` on any failure. Callers MUST treat a ``None``
    return as "this row stays raw" — no exception is raised.

    The shape of the returned dict mirrors
    ``docs/protocol/command-blob-decoders.md``:

    .. code-block:: yaml

        class: wifi_ip
        trailer_hex: "f1"
        fields:
          host: "192.168.2.77"
          port: 8060
          method: "POST"
          path: "/launch/.../short"
          header: ""
          content_type: "application/x-www-form-urlencoded"
          body: ""

    """

    normalized = normalize_device_class(device_class)
    if normalized not in _DECODERS:
        return None
    try:
        raw = _coerce_blob_bytes(data)
    except (TypeError, ValueError):
        return None
    if not raw:
        return None

    try:
        decoded = _DECODERS[normalized](raw)
    except (ValueError, KeyError, IndexError, TypeError):
        return None

    # Separate trailer_hex from the structural fields for the public
    # shape: external readers (backup format, UI) want
    #   {class, trailer_hex, fields: {...}}
    # while the per-class encoder takes a flat dict because that is
    # easier to write. Keep both shapes in sync.
    trailer_hex = decoded.pop("trailer_hex", "")
    # Keys starting with "_" tell the encoder how to reproduce this exact
    # record (a URL record in an app form); they are not fields, so an
    # edited block re-encodes in our own layout.
    private = {key: decoded.pop(key) for key in [k for k in decoded if str(k).startswith("_")]}
    flat_for_encode = dict(decoded)
    flat_for_encode.update(private)
    flat_for_encode["trailer_hex"] = trailer_hex

    try:
        round_trip = _ENCODERS[normalized](flat_for_encode)
    except (ValueError, KeyError, TypeError):
        return None
    if round_trip != raw:
        return None

    return {
        "class": normalized,
        "trailer_hex": trailer_hex,
        "fields": decoded,
    }


def encode_decoded_blob(decoded_block: Dict[str, Any]) -> bytes:
    """Re-encode a structured ``decoded`` block back to raw bytes.

    Inverse of :func:`try_decode_blob` for the success path. Raises
    ``ValueError`` on any class / shape mismatch; this is the editor
    entry point and a malformed input should not be silently dropped.
    """

    class_name = normalize_device_class(decoded_block.get("class"))
    if class_name not in _ENCODERS:
        raise ValueError(
            f"encode_decoded_blob: unknown class {decoded_block.get('class')!r}"
        )
    fields = decoded_block.get("fields")
    if not isinstance(fields, dict):
        raise ValueError("encode_decoded_blob: missing or non-dict 'fields'")
    flat = dict(fields)
    flat["trailer_hex"] = decoded_block.get("trailer_hex", "")
    return _ENCODERS[class_name](flat)


# ---------------------------------------------------------------------------
# Display rendering (used by the Fetch Blob tools card)
# ---------------------------------------------------------------------------


def format_decoded_for_display(decoded_block: Dict[str, Any]) -> str:
    """Render a structured ``decoded`` block as the text shown in the
    Fetch Blob tool's "Descriptor" view.

    The output is intentionally compact and aligned with the structural
    fields, not the original wire bytes. The trailer is omitted from
    the rendering — it carries no user-meaningful information.
    """

    class_name = normalize_device_class(decoded_block.get("class"))
    fields = decoded_block.get("fields")
    if not isinstance(fields, dict):
        return ""

    if class_name == DEVICE_CLASS_WIFI_IP and "url" in fields:
        lines = [
            "url: {0}".format(fields.get("url", "")),
            "method: {0}".format(fields.get("method", "")),
        ]
        for pair in fields.get("headers") or ():
            key, value = (list(pair) + ["", ""])[:2]
            lines.append("header: {0}: {1}".format(key, value))
        body = str(fields.get("body") or "")
        if body:
            lines.append("body:")
            for line in body.split("\n"):
                lines.append("  {0}".format(line))
        return "\n".join(lines)

    if class_name == DEVICE_CLASS_WIFI_IP:
        lines = [
            "host: {0}".format(fields.get("host", "")),
            "port: {0}".format(fields.get("port", "")),
            "method: {0}".format(fields.get("method", "")),
            "path: {0}".format(fields.get("path", "")),
        ]
        header = str(fields.get("header") or "")
        if header:
            lines.append("header:")
            for line in header.split("\r\n"):
                lines.append("  {0}".format(line))
        content_type = str(fields.get("content_type") or "")
        if content_type:
            lines.append("content_type: {0}".format(content_type))
        body = str(fields.get("body") or "")
        if body:
            lines.append("body:")
            for line in body.split("\n"):
                lines.append("  {0}".format(line))
        return "\n".join(lines)

    if class_name == DEVICE_CLASS_WIFI_ROKU:
        return "path: {0}".format(fields.get("path", ""))

    if class_name in (DEVICE_CLASS_WIFI_HUE, DEVICE_CLASS_WIFI_SONOS):
        lines = ["path: {0}".format(fields.get("path", ""))]
        body_block = str(fields.get("body_block") or "")
        if body_block:
            lines.append("body_block:")
            for line in body_block.split("\n"):
                lines.append("  {0}".format(line))
        return "\n".join(lines)

    if class_name == DEVICE_CLASS_IR:
        # Match the historical Fetch Blob descriptor view: the raw
        # ``P:Sony12 R:... etc.`` text, unadorned. Existing UI tests
        # and the tools card depend on this rendering being verbatim.
        return str(fields.get("descriptor") or "")

    return ""


__all__ = [
    "DECODABLE_CLASSES",
    "WIFI_HTTPS_METHODS",
    "encode_decoded_blob",
    "format_decoded_for_display",
    "is_decodable_class",
    "parse_wifi_https_blob_body",
    "render_ir_descriptive_blob_body",
    "render_wifi_https_blob_body",
    "render_wifi_ip_blob_body",
    "render_wifi_ip_http_text",
    "render_wifi_roku_blob_body",
    "try_decode_blob",
]
