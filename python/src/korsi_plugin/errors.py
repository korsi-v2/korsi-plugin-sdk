"""What can go wrong talking to Korsi, as exceptions a plugin branches on.

**Korsi's refusals are problem documents** (``application/problem+json``) with a stable ``code``,
such as ``plugin.wallet_insufficient``. :class:`KorsiRefused` carries it, so callers decide by code,
never by message text: ``title`` is written for a person, in the caller's language, and changes.

**Korsi not answering is a different thing** (:class:`KorsiUnreachable`): the network, a timeout,
a proxy. Nothing about the plugin's standing follows from it -- in particular, not that an
installation was removed.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final


class RequestRejected(Exception):
    """A request *to the plugin* that it must refuse; ``status`` is the HTTP answer to give.

    Raised by :class:`korsi_plugin.KorsiPlugin` for a call that is not Korsi's (a bad signature), is
    for an installation the plugin does not know, or carries a handle Korsi does not vouch for. A
    web framework maps the whole family to ``status`` in one handler.
    """

    status: int = 400
    #: Korsi's code for the refusal, where Korsi acts on it -- ``plugin.unprovisioned`` -- else
    #: ``None``. Answer it in the body (``{"code": ..., "detail": ...}``): Korsi reads the code,
    #: never the status alone.
    code: str | None = None

    def __init__(self, message: str, *, status: int | None = None) -> None:
        super().__init__(message)
        if status is not None:
            self.status = status


class KorsiError(Exception):
    """Anything this SDK raises about Korsi."""


class KorsiUnreachable(KorsiError):
    """Korsi did not answer: the network, a timeout. Try again later; conclude nothing."""


class KorsiRefused(KorsiError):
    """Korsi answered with a problem. ``code`` is the contract; ``title`` is for people and logs."""

    def __init__(
        self,
        status: int,
        code: str,
        title: str | None = None,
        *,
        params: Mapping[str, Any] | None = None,
        request_id: str | None = None,
        errors: list[dict[str, Any]] | None = None,
        retry_after: float | None = None,
        problem: bool = True,
    ) -> None:
        super().__init__(f"{status} {code}: {title or ''}".rstrip(": "))
        self.status = status
        self.code = code
        self.title = title
        self.params: Mapping[str, Any] = params or {}
        self.request_id = request_id
        self.errors = errors or []
        #: Seconds to wait before asking again, when Korsi said (``Retry-After``): ``429
        #: plugin.rate_limited``, the installation spent one of its budgets -- reads, writes,
        #: sources, proposals, models; ``409 plugin.text_pending``, a scan still being read.
        self.retry_after = retry_after
        #: Whether Korsi itself answered (a problem document), rather than something in front of it
        #: -- a proxy's bare 401, a WAF's 403 -- that only looks like a refusal.
        self.problem = problem

    @property
    def detail(self) -> str | None:
        """The problem's sentence, for a log line or an error shown to a developer."""
        return self.title


class Code:
    """Korsi's stable codes a plugin most often branches on. The full list is Korsi's catalog."""

    UNAUTHENTICATED: Final = "auth.unauthenticated"
    FORBIDDEN: Final = "auth.forbidden"
    NOT_FOUND: Final = "resource.not_found"
    INVALID: Final = "request.invalid"
    RATE_LIMITED: Final = "request.rate_limited"
    #: One of the installation's budgets (reads, writes, sources, proposals, models) is spent:
    #: ``429``, with ``Retry-After``.
    PLUGIN_RATE_LIMITED: Final = "plugin.rate_limited"
    #: Korsi itself is busy or a dependency is down: ask again, with the same idempotency key.
    SERVICE_UNAVAILABLE: Final = "service.unavailable"
    PROVIDER_UNREACHABLE: Final = "provider.unreachable"

    NOT_A_PLUGIN: Final = "plugin.not_a_plugin"
    INSTALLATION_NOT_FOUND: Final = "plugin.installation_not_found"
    INSTALLATION_INACTIVE: Final = "plugin.installation_inactive"
    HANDLE_INVALID: Final = "plugin.handle_invalid"
    PLUGIN_NOT_VISIBLE: Final = "plugin.not_visible"
    SCOPE_MISSING: Final = "plugin.scope_missing"
    #: The plugin's own permission keys (ADR-0082): one Korsi was asked about is not declared.
    PERMISSION_UNKNOWN: Final = "plugin.permission_unknown"
    #: What a plugin answers -- never what Korsi answers it -- for an installation it has no
    #: credential for (ADR-0086): ``409 {"code": "plugin.unprovisioned"}``. Korsi gives the
    #: credential again and asks once more; a 409 without this code is the plugin's own refusal.
    UNPROVISIONED: Final = "plugin.unprovisioned"

    RECORD_TYPE_UNKNOWN: Final = "plugin.record_type_unknown"
    RECORD_INVALID: Final = "plugin.record_invalid"
    RECORD_NOT_FOUND: Final = "plugin.record_not_found"
    RECORD_VERSION_CONFLICT: Final = "plugin.record_version_conflict"
    RECORD_READ_ONLY: Final = "plugin.record_read_only"
    #: A record query named a field its type does not declare, or compared it as it cannot be.
    RECORD_FIELD_UNKNOWN: Final = "plugin.record_field_unknown"

    PROPOSAL_INVALID: Final = "plugin.proposal_invalid"
    PROPOSAL_TYPE_NOT_DECLARED: Final = "plugin.proposal_type_not_declared"
    INTAKE_KIND_NOT_DECLARED: Final = "plugin.intake_kind_not_declared"
    PERSONAL_NEEDS_PERSON: Final = "plugin.personal_needs_person"

    NO_ACTIVE_PLAN: Final = "plugin.no_active_plan"
    SERVICE_UNKNOWN: Final = "plugin.service_unknown"
    WALLET_INSUFFICIENT: Final = "plugin.wallet_insufficient"
    HOLD_NOT_FOUND: Final = "plugin.hold_not_found"
    HOLD_SETTLED: Final = "plugin.hold_settled"

    #: The publisher's paid services are paused (its wallet ran out, ADR-0081): ``402``.
    PUBLISHER_FUNDS: Final = "plugin.publisher_funds"
    #: A model Korsi does not lend plugins: ``GET /models`` lists the ones it does.
    MODEL_NOT_ALLOWED: Final = "plugin.model_not_allowed"
    #: A file nobody handed this installation in Korsi's picker: ``404``.
    FILE_NOT_GRANTED: Final = "plugin.file_not_granted"
    #: A scan Korsi is still reading: ask again after ``params["retry_after_seconds"]`` (``409``).
    TEXT_PENDING: Final = "plugin.text_pending"
    #: A file Korsi will not read the text of; ``params["reason"]`` says why (``409``).
    TEXT_UNAVAILABLE: Final = "plugin.text_unavailable"
    #: A meeting this installation does not host: ``404``.
    MEETING_NOT_HOSTED: Final = "plugin.meeting_not_hosted"

    #: A plugin built on another (plugin API 1.11, ADR-0133). The base is not installed here,
    #: installed and not acting now (suspended -- ask again later), or no longer what the add-on
    #: was built on (``params["reason"]``: ``closed``, ``version`` or ``interface``): ``409``.
    BASE_MISSING: Final = "plugin.base_missing"
    BASE_INACTIVE: Final = "plugin.base_inactive"
    BASE_INCOMPATIBLE: Final = "plugin.base_incompatible"
    #: A base, or an interface of it, the manifest's ``requires`` does not name: ``403``.
    BASE_NOT_DECLARED: Final = "plugin.base_not_declared"
    #: No such interface in the plugin's own ``extensible`` section, or -- for a socket call -- no
    #: installed, approved, acting add-on by that name fills it: ``404``.
    INTERFACE_UNKNOWN: Final = "plugin.interface_unknown"
    #: What was sent does not fit the interface's schema; ``params["reason"]`` says how: ``422``.
    INTERFACE_INVALID: Final = "plugin.interface_invalid"
    #: Korsi carried the call and got no answer it could use from the other plugin: ``502``.
    EXTENSION_CALL_FAILED: Final = "plugin.extension_call_failed"
    #: A development release spent the organization's development budget on Korsi's paid services
    #: (ADR-0132): ``402``. Everything else keeps working; Korsi's operator raises the figure.
    DEV_BUDGET_SPENT: Final = "plugin.dev_budget_spent"


def is_rate_limited(error: BaseException) -> bool:
    """Whether ``error`` is Korsi asking the plugin to slow down; ``retry_after`` says how long."""
    return isinstance(error, KorsiRefused) and (
        error.status == 429 or error.code in (Code.PLUGIN_RATE_LIMITED, Code.RATE_LIMITED)
    )


def is_text_pending(error: BaseException) -> bool:
    """Whether ``error`` is a scan Korsi is still reading; :func:`text_pending_seconds` says when
    to ask again."""
    return isinstance(error, KorsiRefused) and error.code == Code.TEXT_PENDING


def text_pending_seconds(error: KorsiRefused, fallback: float = 30.0) -> float:
    """How long to wait before asking a pending scan's text again, in seconds."""
    given = error.params.get("retry_after_seconds", error.retry_after)
    try:
        seconds = float(given) if given is not None else fallback
    except (TypeError, ValueError):
        return fallback
    return seconds if seconds > 0 else fallback


def is_publisher_funds(error: BaseException) -> bool:
    """Whether ``error`` is the publisher's paid services paused (ADR-0081): models, OCR and the
    specialist stop until the publisher's wallet is topped up. Everything else keeps working, so a
    plugin says so and goes on without them."""
    return isinstance(error, KorsiRefused) and error.code == Code.PUBLISHER_FUNDS


def credential_refused(error: KorsiRefused) -> bool:
    """Whether Korsi's refusal means *this credential no longer belongs to an installation*.

    The only evidence a plugin should accept that it was removed: an unsigned ``removed`` message
    could come from anybody, so a plugin believes it only once Korsi itself -- its problem
    document, not a proxy's bare status -- refuses the stored token. That is a 401 (the machine
    user is switched off), ``plugin.not_a_plugin`` (the token no longer maps to a live
    installation), ``plugin.installation_not_found``, or ``plugin.installation_inactive`` *with
    state removed*. A suspended installation is refused too, and comes back; a 5xx says nothing.
    """
    if not error.problem:
        return False
    if error.status == 401:
        return True
    if error.code in (Code.NOT_A_PLUGIN, Code.INSTALLATION_NOT_FOUND):
        return True
    return error.code == Code.INSTALLATION_INACTIVE and error.params.get("state") == "removed"
