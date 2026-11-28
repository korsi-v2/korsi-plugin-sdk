# A base plugin and an add-on built on it

Two small plugins to copy from, for plugin API 1.11 (Korsi's ADR-0133):

| | Plugin | What it shows |
|---|---|---|
| [`base/`](base) | `com.example.notes` | The `extensible` section: a record type, an operation, an event and a socket opened to other plugins. Its server answers the operation, announces the event and asks the add-on that fills its socket. |
| [`addon/`](addon) | `com.example.notes-export` | The `requires` section. Its server reads the base's records, asks the base for the operation, answers the socket call and hears the `base.note_saved` event. |

Each folder is a manifest (`korsi-plugin.yaml`, which Korsi's own reader accepts) and a server
sketch (`server.py`, FastAPI on [`korsi-plugin`](../../python)). The sketches keep installations in
memory and have no pages: they show the calls, not a finished plugin.

## How the two talk

Never to each other. An add-on does not learn its base's address and holds none of its credentials.
Everything crosses Korsi, which checks that both are installed in the same organization and acting,
that the add-on's manifest named the interface and the organization's administrator approved it,
and what the person behind the call may see.

| Interface | Who starts | What the starter calls on Korsi (`/plugin/v1`) | What the other plugin receives |
|---|---|---|---|
| records | add-on | `GET /bases/{plugin_id}/records/{type_key}[/{external_id}]` | nothing: Korsi serves the base's records |
| operation | add-on | `POST /bases/{plugin_id}/operations/{key}` with `{input}` | the base: `POST {base_url}/korsi/extension/operations/{key}` |
| event | base | `POST /extension/events` with `{key, subject_id?, payload}` | each add-on: an event, topic `base.<key>`, `data: {base, payload}` |
| socket | base | `GET /extension/sockets/{key}`, then `POST /extension/sockets/{key}/calls` with `{plugin, operation, input}` | the add-on: `POST {base_url}/korsi/extension/sockets/{socket}/{operation}` |

A carried call is signed with `Korsi-Signature` under the *receiving* installation's signing secret,
exactly like a tool call, and is answered `{"output": {...}}` within ten seconds.
`KorsiPlugin.operation_call` and `KorsiPlugin.socket_call` verify and parse it (`operationCall` and
`socketCall` in `@korsi/plugin`).

## Trying the pair in plugin development mode

In an organization Korsi's operators put in *plugin development mode*, whoever may install plugins
loads a manifest file from the store page (the button «افزونهٔ خودم») with no review. Load the base
first, then the add-on: an add-on installs only where its base is installed.

1. Run both servers and give each a public address -- a tunnel to your laptop will do:
   `uvicorn server:app --port 8801` in `base/`, `--port 8802` in `addon/`.
2. Load `base/korsi-plugin.yaml` from the store page and install it. On the installation's page,
   set «نشانی افزونه» to the base's tunnel address and read its credential (once): the installation
   id, the token, the signing secret and the API base.
3. Restart the base's server with them:

   ```bash
   export KORSI_DEV_INSTALLATION_ID=... KORSI_DEV_TOKEN=... KORSI_DEV_SIGNING_SECRET=...
   export KORSI_DEV_API_BASE=https://<korsi>/plugin/v1
   uvicorn server:app --port 8801
   ```

4. Do the same for `addon/korsi-plugin.yaml` and its server.
5. Change a manifest and load it again: the development installation moves onto the new manifest,
   and scopes it newly requires are granted in the same act.

A development release runs on your own machine or server (`runtime.placement: external`), never
beside the instance.

## What Korsi refuses, by code

| Code | When |
|---|---|
| `409 plugin.base_missing`, `plugin.base_inactive`, `plugin.base_incompatible` | Installing the add-on, or calling its base, while the base is not installed, not acting (suspended), or not what the add-on was built on (closed, a version outside the range, an interface gone) |
| `409 plugin.base_in_use` | Removing a base while an add-on built on it is installed |
| `403 plugin.base_not_declared` | Reaching for a base, or an interface of it, the manifest's `requires` does not name |
| `422 plugin.interface_invalid` | An input, or an event's payload (at most 8,000 bytes), that does not fit the interface's schema |
| `502 plugin.extension_call_failed` | The other plugin gave no answer Korsi could use |

A suspended base only makes the add-on's calls to it fail; nothing of the add-on's is removed. Each
plugin has its own plans and its own wallet: nothing is shared between a base and its add-ons.
