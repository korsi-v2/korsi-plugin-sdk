"""com.example.notes-export -- an add-on built on com.example.notes: a sketch of its server.

It shows the four things an add-on does with its base (plugin API 1.11):

* reads the base's **records**                     -- client.get_base_record / iter_base_records
* asks the base for an **operation**               -- client.call_base_operation
* answers a call through the **socket** it fills   -- POST /korsi/extension/sockets/{socket}/…
* hears the base's **event**                       -- topic `base.note_saved` on /korsi/events

It never learns the base's address and never holds its credential: every call goes through Korsi.

Run it:  uvicorn server:app --port 8802
"""

from __future__ import annotations

import os
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from korsi_plugin import (
    BASE_EVENT_PREFIX,
    SIGNATURE_HEADER,
    Code,
    Event,
    Installation,
    KorsiPlugin,
    KorsiRefused,
    RequestRejected,
)

BASE = "com.example.notes"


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
#: The last summary the base gave for each note: a sketch's memory, gone with a restart.
summaries: dict[str, str] = {}


@app.on_event("startup")
async def register_development_installation() -> None:
    # A development installation's credential is read once from its page in Korsi.
    if os.environ.get("KORSI_DEV_INSTALLATION_ID"):
        await plugin.register(
            installation_id=os.environ["KORSI_DEV_INSTALLATION_ID"],
            token=os.environ["KORSI_DEV_TOKEN"],
            signing_secret=os.environ["KORSI_DEV_SIGNING_SECRET"],
            api_base=os.environ["KORSI_DEV_API_BASE"],
        )


@app.exception_handler(RequestRejected)
async def rejected(_: Request, error: RequestRejected) -> JSONResponse:
    return JSONResponse({"code": error.code, "detail": str(error)}, status_code=error.status)


@app.post("/korsi/lifecycle")
async def lifecycle(request: Request) -> dict[str, str]:
    result = await plugin.lifecycle(await request.body(), request.headers.get(SIGNATURE_HEADER))
    return {"status": result.status}


# -- 1 and 3. the base asks through the socket this plugin fills -----------------------------------


@app.post("/korsi/extension/sockets/{socket}/{operation}")
async def socket_call(socket: str, operation: str, request: Request) -> dict[str, object]:
    installation, call = await plugin.socket_call(
        socket, operation, await request.body(), request.headers.get(SIGNATURE_HEADER)
    )
    if (call.socket, call.operation) != ("exporter", "render"):
        raise HTTPException(404, f"no {call.socket}/{call.operation}")
    # With a person behind the call, the handle is that person in THIS installation, so the note is
    # read as they may read it; with nobody, only notes the whole organization sees come back.
    korsi = plugin.client(installation, call.handle)
    # Reading the base's records: a type the base opened and this manifest's `requires` named.
    note = await korsi.get_base_record(call.base or BASE, "note", call.input["note"])
    title = note["title"] or note["external_id"]
    text = f"# {title}\n\n{note['data'].get('body') or ''}\n"
    # Answer {"output": {...}} within ten seconds; Korsi checks it against `output_schema`.
    return {"output": {"text": text, "media_type": "text/markdown"}}


# -- 2 and 4. the base's event, and asking the base for an operation -------------------------------


async def on_event(installation: Installation, event: Event) -> None:
    if event.topic != BASE_EVENT_PREFIX + "note_saved":
        return
    # data = {"base": "<the base's plugin id>", "payload": {...what the base announced...}}
    base, payload = event.data["base"], event.data["payload"]
    korsi = plugin.client(installation)  # nobody is behind an event: as the plugin itself
    try:
        answer = await korsi.call_base_operation(
            base, "summarize", {"input": {"note": payload["note"]}}
        )
    except KorsiRefused as refused:
        if refused.code == Code.BASE_INACTIVE:
            return  # the base is suspended: nothing of ours is lost, and it comes back
        raise  # 5xx to Korsi, which delivers the event again later
    summaries[payload["note"]] = str(answer["output"]["summary"])


@app.post("/korsi/events")
async def events(request: Request) -> dict[str, str]:
    # Verified, deduplicated, and given back to Korsi's retry when the handler raises.
    status = await plugin.event(
        await request.body(), request.headers.get(SIGNATURE_HEADER), on_event
    )
    return {"status": status}


@app.get("/api/status")
async def status(request: Request) -> dict[str, object]:
    """For this plugin's own page: how its base stands in this organization."""
    who = await plugin.person(
        authorization=request.headers.get("authorization"),
        installation_id=request.headers.get("x-korsi-installation"),
    )
    bases = await plugin.client(who.installation, who.handle).list_bases()
    # readiness: ready | missing | inactive | incompatible (reason: closed | version | interface)
    return {"bases": bases["items"], "summaries": len(summaries)}
