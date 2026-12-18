"""Hub identification: the model comes from the hub itself, on every connect.

A wrong hub model corrupts reads and writes, because the record layouts of
the X1, X1S and X2 differ. So on every connection the engine asks the hub
for its banner, which names the model, and sends nothing else until that
banner has arrived (:meth:`IdentityMixin.identify_hub`). A model passed in by
the caller, advertised over mDNS or stored from an earlier session is only a
starting point; the banner on the current connection is what counts.

The gate sits where the engine's own frames start: ``enqueue_cmd`` refuses
everything except the banner request while the hub is unidentified, and
``_send_cmd_frame`` drops any other frame as the last line of defence. In
proxy mode the official app's frames travel a separate path and are never
held back; when the app asks the hub for its banner, the reply identifies the
hub for us too.
"""

from __future__ import annotations

import threading
from typing import TYPE_CHECKING

from .protocol_const import OP_REQ_BANNER, OPNAMES

if TYPE_CHECKING:
    from .proxy_host import _ProxyHost

#: Requests :meth:`IdentityMixin.identify_hub` makes before it gives up.
HUB_IDENTIFY_ATTEMPTS = 3
#: How long each request waits for the banner. A hub on Wi-Fi was measured
#: pausing its replies for 11.7 s with the session intact (2026-11-27).
HUB_IDENTIFY_ATTEMPT_TIMEOUT_S = 15.0
#: Pause between requests: a hub that let one request time out may still be
#: working on it, and the hub handles one request at a time.
HUB_IDENTIFY_BACKOFF_S = 2.0


class IdentityMixin(_ProxyHost if TYPE_CHECKING else object):
    """Per-connection hub identification and the send gate that relies on it."""

    def _init_hub_identity(self) -> None:
        self._hub_identified = False
        self._hub_identified_event = threading.Event()
        self._identify_lock = threading.Lock()
        self._identity_refusal_logged = False
        self._identify_failure_logged = False

    @property
    def hub_identified(self) -> bool:
        """True once the hub has sent its banner on the current connection."""

        return self._hub_identified

    def _reset_hub_identity(self) -> None:
        """A connection began or ended: the model has to be read again."""

        self._hub_identified = False
        self._hub_identified_event.clear()
        self._identity_refusal_logged = False
        self._identify_failure_logged = False

    def _mark_hub_identified(self, model: str) -> None:
        """A banner naming ``model`` arrived on the current connection."""

        if not self._hub_identified:
            self._log.info("[IDENTIFY] the hub identified itself as %s", model)
        self._hub_identified = True
        self._hub_identified_event.set()

    def _identity_allows(self, opcode: int, *, where: str) -> bool:
        """Whether a frame with ``opcode`` may go to the hub now.

        Until the hub has identified itself on this connection, only the
        banner request may. ``where`` names the gate for the debug log:
        ``"queue"`` refuses a request before it is queued, ``"send"`` is the
        last check before a frame goes out and only sees frames that never
        went through the queue. The first refusal on a connection logs a
        WARNING, later ones log at DEBUG.
        """

        if self._hub_identified or opcode == OP_REQ_BANNER:
            return True
        name = OPNAMES.get(opcode, f"OP_{opcode:04X}")
        if not self._identity_refusal_logged:
            self._identity_refusal_logged = True
            self._log.warning(
                "[IDENTIFY] not sending %s: the hub has not identified its model on this "
                "connection. Only the banner request is sent until it has, because reading "
                "or writing on a guessed model corrupts both.",
                name,
            )
        else:
            self._log.debug("[IDENTIFY] not sending %s (%s gate): hub not identified", name, where)
        return False

    def identify_hub(
        self,
        *,
        attempts: int = HUB_IDENTIFY_ATTEMPTS,
        attempt_timeout_s: float = HUB_IDENTIFY_ATTEMPT_TIMEOUT_S,
        backoff_s: float = HUB_IDENTIFY_BACKOFF_S,
    ) -> bool:
        """Ask the hub for its banner until it answers. True once identified.

        Blocking: run it in an executor. Makes up to ``attempts`` banner
        requests, one at a time, each waiting ``attempt_timeout_s`` for the
        banner, with ``backoff_s`` between them. When the hub never answers it
        logs one ERROR and returns False; the gate then keeps every other
        frame back until a later call or a reconnect succeeds. The ERROR and
        the per-attempt warnings are logged once per connection: a caller
        that keeps asking a silent hub logs its later rounds at DEBUG.
        Returns at once when the hub is already identified, and returns False
        without sending while the hub is not connected or the Sofabaton app
        holds it.
        """

        with self._identify_lock:
            if self._hub_identified:
                return True
            # An earlier round on this connection already reported the silence.
            quiet = self._identify_failure_logged
            report = self._log.debug if quiet else self._log.warning
            total = max(1, int(attempts))
            for attempt in range(1, total + 1):
                if not self.can_issue_commands():
                    connected = bool(getattr(self, "_hub_connected", False))
                    self._log.info(
                        "[IDENTIFY] cannot ask the hub for its model now: %s",
                        "the Sofabaton app holds the hub" if connected else "the hub is not connected",
                    )
                    return self._hub_identified
                if attempt == 1:
                    (self._log.debug if quiet else self._log.info)("[IDENTIFY] asking the hub for its model")
                self.request_banner_info()
                if self._hub_identified_event.wait(max(0.0, float(attempt_timeout_s))):
                    if attempt > 1:
                        self._log.info("[IDENTIFY] the hub answered on attempt %d of %d", attempt, total)
                    return True
                if attempt < total:
                    report(
                        "[IDENTIFY] no banner from the hub within %gs (attempt %d of %d); "
                        "asking again in %gs",
                        attempt_timeout_s,
                        attempt,
                        total,
                        backoff_s,
                    )
                    if self._hub_identified_event.wait(max(0.0, float(backoff_s))):
                        return True
            if quiet:
                self._log.debug(
                    "[IDENTIFY] still no banner from the hub after %d more attempts of %gs each",
                    total,
                    attempt_timeout_s,
                )
                return False
            self._identify_failure_logged = True
            self._log.error(
                "[IDENTIFY] the hub did not identify its model after %d attempts of %gs each. "
                "Nothing else is sent to it until it does, because reading or writing on a "
                "guessed model corrupts both. Check that the hub is powered and reachable. "
                "Further attempts on this connection log at DEBUG.",
                total,
                attempt_timeout_s,
            )
            return False
