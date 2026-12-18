"""Wire-access sequencing mixin for :class:`X1Proxy`.

The hub services one request at a time and silently drops any A->H frame
that arrives while it is streaming a response burst (devices, activities,
commands, buttons, macros, activity-map, inputs, key-sort pages, ...).
A dropped frame produces no error -- the caller just times out later
(live-bench finding: an X1 device-create sent 1 ms after REQ_DEVICES was
dropped; a favorites-order read fired 4 ms after a macro-labels fetch was
dropped mid-burst).

This mixin owns the two primitives that keep every send on a quiet wire:

* :meth:`exchange` -- an exclusive, quiesced scope for one blocking
  request/response cycle; and
* :meth:`execute_exchange` -- the common send-one-frame-and-classify
  step, run inside an exchange scope (:meth:`_send_step` is its
  backwards-compatible alias).

Fire-and-forget catalog reads take the other path
(:meth:`X1Proxy.enqueue_cmd` -> ``BurstScheduler``); between the two,
every A->H frame is serialized. ``tests/lib/test_sequencer_boundary.py``
enforces that no raw send exists outside these paths.
"""

from __future__ import annotations

import contextlib
import threading
import time
from typing import TYPE_CHECKING

from .ack import AckOutcome, SendStepResult
from .device_create import ACK_OPCODE_STATUS, ACK_STATUS_BYTE_OK
from .remote_sync_frames import FAMILY_ENTITY_SYNC
from .write_batch import REMOTE_SYNC_FAMILY
from .hub_logging import LogTag

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost


# Past a list read's own silence deadline, how long a wire claim still
# waits for the scheduler's idle tick to end it before cutting in.
_LIST_TICK_SLACK_S = 1.0


class ExchangeMixin(_ProxyHost if TYPE_CHECKING else object):
    """Mixin providing the exchange guard and the one-step executor."""

    def _claim_wire(self, kind: str, timeout: float = 8.0) -> None:
        """Wait for a quiet wire and take it for ``kind`` in one atomic step.

        The hub serializes requests and silently drops a frame that
        arrives while it is answering a read burst (devices, activities,
        commands, ...), so an exchange waits for any in-flight read to
        finish first (live-bench finding: an X1 device-create sent 1 ms
        after REQ_DEVICES was dropped and timed out). The check and the
        claim are one step, so a burst started in between cannot be
        overwritten. On timeout the exchange takes the wire anyway and
        the per-step ack timeout governs.

        While it waits, reads queued behind the in-flight burst stay
        queued: the exchange takes the wire next (CR-BP3-1), so a stream
        of catalog reads can delay it by one burst, never starve it.

        A device or activity list is never cut into: it may wait up to
        ``LIST_ROW_GAP_S`` for its next row, past ``timeout``, and the
        exchange waits until the scheduler ends it (the hub is mid-reply,
        so a send then is a send while it works).
        """

        deadline = time.monotonic() + timeout
        with self._burst.claimant():
            while not self._burst.try_claim(kind):
                if time.monotonic() >= deadline:
                    list_end = self._burst.read_deadline(("devices", "activities"))
                    # The tick that ends the list runs every 0.5 s at most.
                    if list_end is not None and time.monotonic() < list_end + _LIST_TICK_SLACK_S:
                        time.sleep(0.05)
                        continue
                    self._log.warning(
                        "%s read burst (%s) still active after %.1fs quiesce wait",
                        LogTag.CMD,
                        self._burst.kind,
                        timeout,
                    )
                    self._burst.start(kind)
                    return
                time.sleep(0.05)

    @contextlib.contextmanager
    def exchange(self, name: str):
        """Exclusive, quiesced wire access for one request/response cycle.

        Every blocking send-and-wait-for-answer helper wraps its wire
        traffic in this scope; fire-and-forget catalog reads go through
        :meth:`X1Proxy.enqueue_cmd`. Between the two, every A->H frame
        starts on a quiet wire (the hub silently drops frames that
        arrive while it is streaming a response burst).

        - Serializes against other exchanges via an RLock (reentrant: a
          helper that already holds an exchange may call helpers that
          open their own — only the outermost level quiesces and marks
          the wire).
        - Waits for any in-flight catalog read burst to finish before
          yielding.
        - Marks the wire busy for the duration by starting an
          ``exchange:<name>`` pseudo-burst on the BurstScheduler, so
          fire-and-forget reads enqueued meanwhile are deferred and
          auto-drained when the exchange ends. The idle tick never
          drains a pseudo-burst; this ``finally`` is its sole
          terminator. A read burst the exchange provokes nests under
          the hold instead of replacing it.
        """

        if threading.get_ident() == self._frame_thread_ident:
            # The frame-processing thread parses hub frames and fires
            # notify_ack; blocking it inside an exchange would starve the
            # very ack the exchange waits on.
            raise RuntimeError("exchange() must not run on the frame-processing thread")
        with self._exchange_lock:
            self._exchange_depth += 1
            try:
                if self._exchange_depth == 1:
                    self._claim_wire(f"exchange:{name}")
                yield
            finally:
                self._exchange_depth -= 1
                if self._exchange_depth == 0:
                    self._burst.end_exchange(
                        can_issue=self.can_issue_commands,
                        sender=self._send_cmd_frame,
                    )

    def _status_exchange(
        self,
        name: str,
        opcode: int,
        payload: bytes,
        *,
        timeout: float = 5.0,
        reset_acks: bool = False,
    ) -> AckOutcome:
        """Send one raw opcode in its own exchange and classify the hub's
        STATUS_ACK the way every step does (L-P3): status 0x00 is acked, any
        other status a rejection, no answer a timeout."""

        with self.exchange(name):
            if reset_acks:
                self.reset_ack_queues()
            send_ts = time.monotonic()
            self._send_cmd_frame(opcode, payload)
            ack = self.wait_for_ack_any([(ACK_OPCODE_STATUS, None)], timeout=timeout, not_before=send_ts)
        if ack is None:
            return AckOutcome.timeout
        body = ack[1]
        if body and body[0] != ACK_STATUS_BYTE_OK:
            self._log.warning(
                "%s[STEP] %s hub rejected status=0x%02X", LogTag.ACK, name, body[0]
            )
            self._note_step_refusal(body[0])
            return AckOutcome.rejected
        return AckOutcome.acked

    def execute_exchange(
        self,
        *,
        step_name: str,
        family: int,
        payload: bytes,
        ack_opcode: int,
        ack_first_byte: int | None = None,
        ack_fallback_opcodes: tuple[int, ...] = (),
        timeout: float = 5.0,
        retries: int = 0,
        retry_delay: float = 0.0,
    ) -> SendStepResult:
        """Send one frame inside an :meth:`exchange` scope and classify the reply.

        The whole attempt loop runs inside ONE exchange scope: a retry of
        the same step must not let another exchange interleave between
        attempts.

        Returns a :class:`SendStepResult` whose ``outcome`` is one of
        :class:`AckOutcome`. A ``STATUS_ACK`` (``0x0103``) reply whose
        first payload byte is non-zero is classified as
        :attr:`AckOutcome.rejected` even when the step asked for the
        success byte; this matches the behaviour already present in
        :func:`run_create_sequence` and lets multi-step orchestrations
        fail fast on the first hub-side refusal instead of spinning out
        the per-step timeout.
        """

        # A physical remote-sync step inside a write batch is recorded and
        # sent once at the batch end (phase 4, H2); answer as acked so the
        # orchestration that sent it carries on.
        defer = getattr(self, "_defer_remote_sync", None)
        if family == REMOTE_SYNC_FAMILY and callable(defer) and defer(step_name):
            return SendStepResult(AckOutcome.acked, ack_opcode=ack_opcode, ack_payload=b"\x00")

        candidates: list[tuple[int, int | None]] = [(ack_opcode, ack_first_byte)]
        candidates.extend((fallback_opcode, None) for fallback_opcode in ack_fallback_opcodes)

        # STATUS_ACK reply slot. When the caller is waiting for the OK
        # byte specifically, also wake on any other first byte so a
        # rejection surfaces immediately rather than waiting out the
        # timeout. The classifier below turns a non-zero answer into a
        # ``rejected`` outcome.
        wildcard_status_reject = (
            ack_opcode == ACK_OPCODE_STATUS
            and ack_first_byte == ACK_STATUS_BYTE_OK
        )
        if wildcard_status_reject:
            candidates.append((ack_opcode, None))

        total_attempts = max(1, int(retries) + 1)
        with self.exchange(step_name):
            for attempt in range(1, total_attempts + 1):
                matched = self._execute_exchange_attempt(
                    step_name=step_name,
                    family=family,
                    payload=payload,
                    ack_opcode=ack_opcode,
                    ack_first_byte=ack_first_byte,
                    candidates=candidates,
                    timeout=timeout,
                    attempt=attempt,
                    total_attempts=total_attempts,
                )
                if matched is not None:
                    return matched

                if attempt < total_attempts:
                    self._log.warning(
                        "%s[STEP] %s retrying after ack timeout (attempt %d/%d)",
                        LogTag.ACK,
                        step_name,
                        attempt,
                        total_attempts,
                    )
                    if retry_delay > 0:
                        time.sleep(retry_delay)

        self._log.warning(
            "%s[STEP] %s timeout waiting ack=0x%04X first_byte=%s",
            LogTag.ACK,
            step_name,
            ack_opcode,
            f"0x{ack_first_byte:02X}" if ack_first_byte is not None else "*",
        )
        return SendStepResult(outcome=AckOutcome.timeout)

    def _execute_exchange_attempt(
        self,
        *,
        step_name: str,
        family: int,
        payload: bytes,
        ack_opcode: int,
        ack_first_byte: int | None,
        candidates: list[tuple[int, int | None]],
        timeout: float,
        attempt: int,
        total_attempts: int,
    ) -> SendStepResult | None:
        """Run one send+classify attempt; ``None`` means ack timeout (retry)."""

        self._log.debug(
            "%s[STEP] %s tx family=0x%02X expect_ack=0x%04X first_byte=%s attempt=%d/%d",
            LogTag.ACK,
            step_name,
            family,
            ack_opcode,
            f"0x{ack_first_byte:02X}" if ack_first_byte is not None else "*",
            attempt,
            total_attempts,
        )
        send_ts = time.monotonic()
        self._send_family_frame(family, payload)

        matched = self.wait_for_ack_any(
            candidates,
            timeout=timeout,
            not_before=send_ts,
        )
        if matched is None:
            return None

        matched_opcode, matched_payload = matched
        first_byte = matched_payload[0] if matched_payload else None
        is_status_reject = (
            matched_opcode == ACK_OPCODE_STATUS
            and first_byte is not None
            and first_byte != ACK_STATUS_BYTE_OK
        )
        if is_status_reject:
            self._log.warning(
                "%s[STEP] %s hub rejected status=0x%02X",
                LogTag.ACK,
                step_name,
                first_byte,
            )
            self._note_step_refusal(matched_payload[0])
            return SendStepResult(
                outcome=AckOutcome.rejected,
                ack_opcode=matched_opcode,
                ack_payload=bytes(matched_payload),
            )
        if matched_opcode != ack_opcode:
            self._log.warning(
                "%s[STEP] %s matched fallback ack=0x%04X (expected=0x%04X)",
                LogTag.ACK,
                step_name,
                matched_opcode,
                ack_opcode,
            )
        self._log.debug("%s[STEP] %s acked via 0x%04X", LogTag.ACK, step_name, matched_opcode)
        if family in (REMOTE_SYNC_FAMILY, FAMILY_ENTITY_SYNC):
            # A remote-sync trigger the hub took: writes refused soon after
            # are read as "the hub is updating its remote".
            self._note_remote_sync_sent()
        return SendStepResult(
            outcome=AckOutcome.acked,
            ack_opcode=matched_opcode,
            ack_payload=bytes(matched_payload),
        )

    def _send_step(
        self,
        *,
        step_name: str,
        family: int,
        payload: bytes,
        ack_opcode: int,
        ack_first_byte: int | None = None,
        ack_fallback_opcodes: tuple[int, ...] = (),
        timeout: float = 5.0,
        retries: int = 0,
        retry_delay: float = 0.0,
    ) -> SendStepResult:
        """Thin delegating wrapper over :meth:`execute_exchange`.

        Kept so the ~15 existing call sites (wifi create flow and
        friends) stay untouched; new code should call
        :meth:`execute_exchange` directly.
        """

        return self.execute_exchange(
            step_name=step_name,
            family=family,
            payload=payload,
            ack_opcode=ack_opcode,
            ack_first_byte=ack_first_byte,
            ack_fallback_opcodes=ack_fallback_opcodes,
            timeout=timeout,
            retries=retries,
            retry_delay=retry_delay,
        )


__all__ = ["ExchangeMixin"]
