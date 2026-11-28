"""A plugin built on another plugin (plugin API 1.11, ADR-0133): both ends, through the SDK.

What an add-on and a base ask Korsi -- the generated methods of the seven routes under ``/bases``
and ``/extension`` -- and what each receives from Korsi: a call carried from the other plugin,
verified the way a tool call is, and a base's event in the add-on's ordinary stream.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest

from korsi_plugin import (
    BASE_EVENT_PREFIX,
    EXTENSION_OPERATIONS_PATH,
    EXTENSION_SOCKETS_PATH,
    ROUTES,
    Code,
    Event,
    Installation,
    KorsiClient,
    KorsiPlugin,
    KorsiRefused,
    MalformedRequest,
    SignatureInvalid,
    Unprovisioned,
    sign,
)
from tests.fake_korsi import (
    ANA,
    API_BASE,
    HANDLE,
    INSTALLATION,
    OTHER_INSTALLATION,
    SECRET,
    TOKEN,
    FakeKorsi,
    problem,
    transport,
)

BASE = "com.example.notes"
ADDON = "com.example.notes-export"


# -- what a plugin asks Korsi ---------------------------------------------------------------------


def test_every_route_between_two_plugins_has_its_method() -> None:
    expected = {
        ("GET", "/bases"): "list_bases",
        ("GET", "/bases/{plugin_id}/records/{type_key}"): "list_base_records",
        ("GET", "/bases/{plugin_id}/records/{type_key}/{external_id}"): "get_base_record",
        ("POST", "/bases/{plugin_id}/operations/{key}"): "call_base_operation",
        ("POST", "/extension/events"): "announce_event",
        ("GET", "/extension/sockets/{key}"): "socket_fillers",
        ("POST", "/extension/sockets/{key}/calls"): "call_socket",
    }
    for route, name in expected.items():
        assert ROUTES[route] == name
        assert callable(getattr(KorsiClient, name))


async def test_an_addon_reads_its_base_and_asks_it() -> None:
    requests: list[httpx.Request] = []

    def korsi(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        path = request.url.path.removeprefix("/plugin/v1")
        if path == "/bases":
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "plugin_id": BASE,
                            "version_range": ">=1.0,<2.0",
                            "installed_version": "1.0.0",
                            "readiness": "ready",
                            "reason": None,
                            "records": ["note"],
                            "operations": ["summarize"],
                            "events": ["note_saved"],
                            "fills": ["exporter"],
                        }
                    ]
                },
            )
        if path == f"/bases/{BASE}/records/note":
            last = request.url.params.get("cursor") == "p2"
            return httpx.Response(
                200,
                json={
                    "items": [{"external_id": "n2" if last else "n1"}],
                    "next_cursor": None if last else "p2",
                },
            )
        if path.startswith(f"/bases/{BASE}/records/note/"):
            return httpx.Response(200, json={"external_id": "a/b", "title": "A note"})
        if path == f"/bases/{BASE}/operations/summarize":
            return httpx.Response(200, json={"plugin_id": BASE, "output": {"summary": "short"}})
        if path == f"/bases/{BASE}/operations/archive":
            return problem(403, "plugin.base_not_declared", base=BASE, key="archive")
        return problem(409, "plugin.base_inactive", base=BASE)

    async with KorsiClient(API_BASE, HANDLE, transport=httpx.MockTransport(korsi)) as plane:
        bases = await plane.list_bases()
        assert [(base["plugin_id"], base["readiness"]) for base in bases["items"]] == [
            (BASE, "ready")
        ]
        notes = [
            note["external_id"]
            async for note in plane.iter_base_records(BASE, "note", query="plan", limit=1)
        ]
        assert notes == ["n1", "n2"]
        assert (await plane.get_base_record(BASE, "note", "a/b"))["title"] == "A note"
        answer = await plane.call_base_operation(BASE, "summarize", {"input": {"note": "n1"}})
        assert answer == {"plugin_id": BASE, "output": {"summary": "short"}}

        # An interface the manifest's ``requires`` did not name, and a base that is suspended.
        with pytest.raises(KorsiRefused) as refused:
            await plane.call_base_operation(BASE, "archive", {"input": {}})
        assert (refused.value.status, refused.value.code) == (403, Code.BASE_NOT_DECLARED)
        with pytest.raises(KorsiRefused) as refused:
            await plane.list_base_records("com.example.other", "note")
        assert (refused.value.status, refused.value.code) == (409, Code.BASE_INACTIVE)

    _bases, first, second, one, asked, *_ = requests
    assert first.url.params.get("query") == "plan"
    assert first.url.params.get("limit") == "1"
    assert second.url.params.get("cursor") == "p2"
    # The base's own id for the record travels quoted, as every id in a path does.
    assert one.url.raw_path.decode().endswith("/records/note/a%2Fb")
    assert (asked.method, json.loads(asked.content)) == ("POST", {"input": {"note": "n1"}})


async def test_a_base_announces_and_asks_the_addon_that_fills_its_socket() -> None:
    requests: list[httpx.Request] = []

    def korsi(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        path = request.url.path.removeprefix("/plugin/v1")
        if path == "/extension/events":
            return httpx.Response(200, json={"key": "note_saved", "listeners": 1})
        if path == "/extension/sockets/exporter":
            return httpx.Response(
                200,
                json={
                    "socket": "exporter",
                    "items": [
                        {
                            "plugin_id": ADDON,
                            "names": {"en": "Notes export"},
                            "version": "0.1.0",
                            "ready": True,
                        }
                    ],
                },
            )
        if path == "/extension/sockets/exporter/calls":
            return httpx.Response(200, json={"plugin_id": ADDON, "output": {"text": "# A note"}})
        return problem(404, "plugin.interface_unknown", kind="socket", key="nobody")

    async with KorsiClient(API_BASE, TOKEN, transport=httpx.MockTransport(korsi)) as plane:
        told = await plane.announce_event({"key": "note_saved", "payload": {"note": "n1"}})
        assert told == {"key": "note_saved", "listeners": 1}
        fillers = await plane.socket_fillers("exporter")
        assert [(item["plugin_id"], item["ready"]) for item in fillers["items"]] == [(ADDON, True)]
        answer = await plane.call_socket(
            "exporter", {"plugin": ADDON, "operation": "render", "input": {"note": "n1"}}
        )
        assert answer["output"] == {"text": "# A note"}
        with pytest.raises(KorsiRefused) as refused:
            await plane.socket_fillers("nobody")
        assert (refused.value.status, refused.value.code) == (404, Code.INTERFACE_UNKNOWN)

    announced, _fillers, called, _unknown = requests
    assert json.loads(announced.content) == {"key": "note_saved", "payload": {"note": "n1"}}
    assert json.loads(called.content) == {
        "plugin": ADDON,
        "operation": "render",
        "input": {"note": "n1"},
    }


# -- what a plugin receives from Korsi ------------------------------------------------------------


class Store:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, Installation] = {}

    async def installation(self, installation_id: uuid.UUID) -> Installation | None:
        return self.rows.get(installation_id)

    async def save_installation(self, installation: Installation) -> None:
        self.rows[installation.id] = installation

    async def remove_installation(self, installation_id: uuid.UUID) -> None:
        self.rows.pop(installation_id, None)


def body(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, separators=(",", ":")).encode()


def carried(**overrides: Any) -> dict[str, Any]:
    """What Korsi sends a base for an operation, with nobody behind the call."""
    return {
        "installation_id": str(INSTALLATION),
        "caller": {
            "plugin_id": ADDON,
            "installation_id": str(OTHER_INSTALLATION),
            "version": "0.1.0",
        },
        "operation": "summarize",
        "input": {"note": "n1"},
        "user_id": None,
        "handle": None,
        "permissions": [],
        "api_base": API_BASE,
        "locale": "fa",
        **overrides,
    }


@pytest.fixture
async def plugin() -> AsyncIterator[KorsiPlugin]:
    async with KorsiPlugin(Store(), transport=transport(FakeKorsi())) as made:
        await made.register(
            installation_id=INSTALLATION, token=TOKEN, signing_secret=SECRET, api_base=API_BASE
        )
        yield made


def test_the_addresses_are_under_korsi_extension() -> None:
    assert EXTENSION_OPERATIONS_PATH + "summarize" == "/korsi/extension/operations/summarize"
    assert EXTENSION_SOCKETS_PATH + "exporter/render" == "/korsi/extension/sockets/exporter/render"


async def test_a_base_is_asked_for_an_operation_by_the_plugin_itself(plugin: KorsiPlugin) -> None:
    raw = body(carried())
    installation, call = await plugin.operation_call("summarize", raw, sign(SECRET, raw))
    assert installation.id == INSTALLATION
    assert (call.operation, call.base, call.socket) == ("summarize", None, None)
    assert call.input == {"note": "n1"}
    assert (call.caller.plugin_id, call.caller.version) == (ADDON, "0.1.0")
    assert call.caller.installation_id == OTHER_INSTALLATION
    # Nobody is behind it: the base answers as itself.
    assert call.user_id is None
    assert call.handle is None
    assert call.permissions == ()


async def test_with_a_person_behind_the_call_the_base_reads_korsi_as_them(
    plugin: KorsiPlugin,
) -> None:
    raw = body(carried(user_id=str(ANA), handle=HANDLE, permissions=["see_private"]))
    installation, call = await plugin.operation_call("summarize", raw, sign(SECRET, raw))
    assert call.user_id == ANA
    assert call.permissions == ("see_private",)
    assert call.handle is not None
    assert HANDLE not in repr(call)
    me = await plugin.client(installation, call.handle).whoami()
    assert me.user_id == ANA


async def test_an_addon_is_asked_through_the_socket_it_fills(plugin: KorsiPlugin) -> None:
    raw = body(
        carried(
            caller={"plugin_id": BASE, "installation_id": str(OTHER_INSTALLATION), "version": "1"},
            base=BASE,
            socket="exporter",
            operation="render",
        )
    )
    _installation, call = await plugin.socket_call("exporter", "render", raw, sign(SECRET, raw))
    assert (call.base, call.socket, call.operation) == (BASE, "exporter", "render")
    assert call.caller.plugin_id == BASE


async def test_the_body_must_name_what_the_address_does(plugin: KorsiPlugin) -> None:
    # The signature does not cover the path, so a genuine body sent to another address is refused.
    raw = body(carried())
    with pytest.raises(MalformedRequest):
        await plugin.operation_call("delete_everything", raw, sign(SECRET, raw))
    with pytest.raises(MalformedRequest):
        await plugin.socket_call("exporter", "summarize", raw, sign(SECRET, raw))
    through_a_socket = body(carried(base=BASE, socket="exporter", operation="render"))
    with pytest.raises(MalformedRequest):
        await plugin.operation_call("render", through_a_socket, sign(SECRET, through_a_socket))
    with pytest.raises(MalformedRequest):
        await plugin.socket_call(
            "importer", "render", through_a_socket, sign(SECRET, through_a_socket)
        )
    nameless = body({key: value for key, value in carried().items() if key != "caller"})
    with pytest.raises(MalformedRequest):
        await plugin.operation_call("summarize", nameless, sign(SECRET, nameless))


async def test_a_carried_call_is_refused_unless_korsi_signed_it(plugin: KorsiPlugin) -> None:
    raw = body(carried())
    with pytest.raises(SignatureInvalid):
        await plugin.operation_call("summarize", raw, sign("another-secret", raw))
    with pytest.raises(SignatureInvalid):
        await plugin.operation_call("summarize", raw, None)


async def test_a_plugin_that_lost_its_credential_says_so_to_a_carried_call(
    plugin: KorsiPlugin,
) -> None:
    raw = body(carried(installation_id=str(uuid.UUID(int=99))))
    with pytest.raises(Unprovisioned) as refused:
        await plugin.operation_call("summarize", raw, sign(SECRET, raw))
    assert (refused.value.status, refused.value.code) == (409, Code.UNPROVISIONED)


async def test_an_addon_hears_its_bases_event_in_its_own_stream(plugin: KorsiPlugin) -> None:
    raw = body(
        {
            "id": str(uuid.UUID(int=21)),
            "sequence": 21,
            "topic": "base.note_saved",
            "installation_id": str(INSTALLATION),
            "subject_id": None,
            "data": {"base": BASE, "payload": {"note": "n1"}},
            "occurred_at": "2026-11-24T10:00:00+00:00",
        }
    )
    heard: list[Event] = []

    async def handler(_installation: Installation, event: Event) -> None:
        heard.append(event)

    assert await plugin.event(raw, sign(SECRET, raw), handler) == "handled"
    assert await plugin.event(raw, sign(SECRET, raw), handler) == "duplicate"
    (event,) = heard
    assert event.topic == BASE_EVENT_PREFIX + "note_saved"
    assert event.data == {"base": BASE, "payload": {"note": "n1"}}
