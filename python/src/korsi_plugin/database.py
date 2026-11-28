"""A plugin's private database, for a plugin Korsi runs (``runtime.database``, plugin API 1.12).

Korsi gives each installation of such a plugin one PostgreSQL database and one role of its own,
beside its container, and hands them over in three variables (ADR-0137):

``KORSI_DATABASE_URL``
    ``postgresql://kp_<id>@plugin-db:5432/kp_<id>`` -- where, as whom, without the password.
``KORSI_DATABASE_PASSWORD``
    The role's password.
``KORSI_DATABASE_QUOTA_BYTES``
    The size the manifest asked for. Past it, Korsi makes the database read-only for new sessions
    until it is back under nine tenths of it. Do not override ``default_transaction_read_only``.

:func:`database_url` joins the first two for a driver. The role may hold ten connections at once,
a statement may run for a minute and a transaction may sit idle for five; keep a small pool.
Connect again after a failure: the database restarts with its resource, and a new installation's
role may still be on its way when the container starts.

What Korsi, Korsyar or another plugin must see does not belong here: that is a record or a
proposal, as before.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from typing import Final
from urllib.parse import quote, urlsplit, urlunsplit

URL_VARIABLE: Final = "KORSI_DATABASE_URL"
PASSWORD_VARIABLE: Final = "KORSI_DATABASE_PASSWORD"  # noqa: S105 - a variable's name
QUOTA_VARIABLE: Final = "KORSI_DATABASE_QUOTA_BYTES"


def database_url(
    environ: Mapping[str, str] | None = None, *, scheme: str | None = None
) -> str | None:
    """The installation's database URL with its password, or ``None`` when it has none.

    ``scheme`` replaces ``postgresql`` for a driver that names itself there
    (``postgresql+psycopg``, ``postgresql+asyncpg``). The password is percent-encoded.
    """
    env = os.environ if environ is None else environ
    url = env.get(URL_VARIABLE)
    if not url:
        return None
    parts = urlsplit(url)
    if parts.scheme not in ("postgresql", "postgres") or not parts.hostname or not parts.username:
        msg = f"{URL_VARIABLE} is not a postgresql:// URL with a user and a host"
        raise ValueError(msg)
    password = env.get(PASSWORD_VARIABLE, "")
    user = quote(parts.username, safe="")
    credentials = f"{user}:{quote(password, safe='')}" if password else user
    host = parts.hostname + (f":{parts.port}" if parts.port else "")
    return urlunsplit(
        (scheme or parts.scheme, f"{credentials}@{host}", parts.path, parts.query, "")
    )


def database_quota_bytes(environ: Mapping[str, str] | None = None) -> int | None:
    """The size the installation's database may reach, or ``None`` when it has none."""
    env = os.environ if environ is None else environ
    value = env.get(QUOTA_VARIABLE)
    return int(value) if value and value.isdigit() else None


__all__ = [
    "PASSWORD_VARIABLE",
    "QUOTA_VARIABLE",
    "URL_VARIABLE",
    "database_quota_bytes",
    "database_url",
]
