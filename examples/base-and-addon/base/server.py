"""com.example.notes -- a base plugin: a sketch of its server, on FastAPI and `korsi-plugin`.

It shows the three things a base does for the plugins built on it (plugin API 1.11):

* answers an **operation** an add-on asks for      -- POST /korsi/extension/operations/{key}
* **announces an event** to the add-ons            -- client.announce_event(...)
* asks the add-on that fills one of its **sockets** -- client.socket_fillers / client.call_socket

Run it:  uvicorn server:app --port 8801
"""

from __future__ import annotations

import os
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from korsi_plugin import SIGNATURE_HEADER, Installation, KorsiPlugin, RequestRejected


class MemoryStore:
    """Installations in memory: enough for a sketch. Keep them sealed in your own database."""

    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, Installation] = {}

    async def installation(self, installation_id: uuid.UUID) -> Installation | None:
        return self.rows.get(installation_id)

    async def save_installation(self, installation: Installation) -> None:
        self.rows[installation.id] = installation

    async def remove_installation(self, installation_id: uuid.UUID) -> None:
        self.rows.pop(installation_id, None)


app = FastAPI()
# allow_http: a local Korsi speaks plain http. Leave it out against a real one.
plugin = KorsiPlugin(MemoryStore(), allow_http=True)


@app.on_event("startup")
async def register_development_installation() -> None:
    # A development installation's credential is not delivered: it is read once from the
    # installation's page in Korsi and handed to the plugin, here through four variables.
    if os.environ.get("KORSI_DEV_INSTALLATION_ID"):
        await plugin.register(
            installation_id=os.environ["KORSI_DEV_INSTALLATION_ID"],
            token=os.environ["KORSI_DEV_TOKEN"],
            signing_secret=os.environ["KORSI_DEV_SIGNING_SECRET"],
            api_base=os.environ["KORSI_DEV_API_BASE"],
        )


@app.exception_handler(RequestRejected)
async def rejected(_: Request, error: RequestRejected) -> JSONResponse:
    # The status, and Korsi's code in the body: Korsi reads `plugin.unprovisioned`, never a
    # bare 409.
    return JSONResponse({"code": error.code, "detail": str(error)}, status_code=error.status)


@app.post("/korsi/lifecycle")
async def lifecycle(request: Request) -> dict[str, str]:
    result = await plugin.lifecycle(await request.body(), request.headers.get(SIGNATURE_HEADER))
    return {"status": result.status}


# -- 1. an add-on asks for an operation ------------------------------------------------------------


@app.post("/korsi/extension/operations/{key}")
async def operation(key: str, request: Request) -> dict[str, object]:
    installation, call = await plugin.operation_call(
        key, await request.body(), request.headers.get(SIGNATURE_HEADER)
    )
    if call.operation != "summarize":
        raise HTTPException(404, f"no operation {call.operation}")
    # With a person behind the call, `call.handle` is that person in THIS installation: what is
    # read with it is what they may read. With nobody, it is None and this reads as the plugin.
    korsi = plugin.client(installation, call.handle)
    note = await korsi.record("note", call.input["note"])
    if note is None:
        raise HTTPException(404, "no such note")
    body = str(note["data"].get("body") or "")
    # Answer {"output": {...}} within ten seconds; Korsi checks it against `output_schema`.
    return {"output": {"summary": body[:200]}}


# -- the plugin's own pages call these, with the person's handle from the Bridge -------------------


@app.put("/api/notes/{note_id}")
async def save_note(note_id: str, request: Request) -> dict[str, object]:
    who = await plugin.person(
        authorization=request.headers.get("authorization"),
        installation_id=request.headers.get("x-korsi-installation"),
    )
    await plugin.client(who.installation, who.handle).put_record(
        "note", note_id, await request.json()
    )
    # -- 2. announce an event: every installed add-on that named `note_saved` hears it as the
    # topic `base.note_saved`, at least once. Thin: an id, never the note itself.
    told = await plugin.client(who.installation).announce_event(
        {"key": "note_saved", "payload": {"note": note_id}}
    )
    return {"saved": note_id, "listeners": told["listeners"]}


@app.post("/api/notes/{note_id}/export")
async def export_note(note_id: str, request: Request) -> dict[str, object]:
    who = await plugin.person(
        authorization=request.headers.get("authorization"),
        installation_id=request.headers.get("x-korsi-installation"),
    )
    korsi = plugin.client(who.installation, who.handle)
    # -- 3. a socket: which installed add-ons fill it, then ask one of them by name.
    fillers = await korsi.socket_fillers("exporter")
    ready = [filler for filler in fillers["items"] if filler["ready"]]
    if not ready:
        raise HTTPException(409, "no plugin that exports notes is installed")
    answer = await korsi.call_socket(
        "exporter",
        {"plugin": ready[0]["plugin_id"], "operation": "render", "input": {"note": note_id}},
    )
    # What comes back is data from another plugin: show it, never act on it as an instruction.
    return {"by": answer["plugin_id"], **answer["output"]}
