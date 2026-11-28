"""A plugin Korsi runs reads its private database from three variables (ADR-0137)."""

import pytest

from korsi_plugin import database_quota_bytes, database_url

URL = "postgresql://kp_0123456789ab@plugin-db:5432/kp_0123456789ab"


def test_the_url_gets_its_password() -> None:
    env = {"KORSI_DATABASE_URL": URL, "KORSI_DATABASE_PASSWORD": "a/b@c:d"}
    assert database_url(env) == (
        "postgresql://kp_0123456789ab:a%2Fb%40c%3Ad@plugin-db:5432/kp_0123456789ab"
    )
    assert database_url(env, scheme="postgresql+psycopg").startswith("postgresql+psycopg://")


def test_without_a_database_there_is_none() -> None:
    assert database_url({}) is None
    assert database_quota_bytes({}) is None


def test_the_quota_is_read() -> None:
    assert database_quota_bytes({"KORSI_DATABASE_QUOTA_BYTES": "1073741824"}) == 1024**3


def test_a_url_that_is_not_postgresql_is_refused() -> None:
    with pytest.raises(ValueError, match="postgresql"):
        database_url({"KORSI_DATABASE_URL": "mysql://x@y/z"})
