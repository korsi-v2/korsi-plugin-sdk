# Korsi plugin SDKs

What a [Korsi](https://korsi.ai) plugin needs on both sides, so no publisher writes Korsi's
signature check, its lifecycle rules or its Bridge again — and gets one of them subtly wrong.

| Package | For | What it gives |
|---|---|---|
| [`korsi-plugin`](python) (Python) | the plugin's server | `KorsiPlugin`: the lifecycle, events (deduplicated; a person's mail events with a handle to read as them), tool calls, action calls (ADR-0080), connection calls (ADR-0067), calls Korsi carries from another plugin (ADR-0133) and a page's caller, each verified, each answering `plugin.unprovisioned` for an installation it has no credential for (ADR-0086); `KorsiClient`, the plugin plane (`/plugin/v1`) typed from Korsi's OpenAPI -- record queries, handed files, Korsi's models, free slots, hosted meetings; the manifest's types; the wallet, exactly; `SQLiteEventLog` |
| [`@korsi/plugin`](packages/plugin) (Node, TypeScript) | the plugin's server | the same surface as `korsi-plugin`, through the egress proxy when one is set, but no durable event log of its own: bring an `EventLog` |
| [`@korsi/bridge`](packages/bridge) | the plugin's pages | the Bridge protocol (`korsi-bridge/1`) as types -- Korsi's forms for proposals, its file picker, showing a Korsi page or the plugin's own app, the live room's push; finding the Korsi that frames the page and loading its runtime; calling the plugin's own server as the person, its lost credential given again |
| [`@korsi/plugin-ui`](packages/plugin-ui) | the plugin's pages, any framework | Korsi's theme as CSS variables; Korsi's typefaces; dates and digits as the organization writes them (Jalali, Persian digits) through `Intl`; `mountKorsiPage` |
| [`@korsi/plugin-react`](packages/plugin-react) | React pages | `KorsiProvider`, `useKorsi`, `useHandle`, `usePluginApi`, `useKorsiFormat`, `usePluginData`, `useMessages`, `usePickFile`, `useMeetingLive`; in MUI (`@korsi/plugin-react/mui`) the page frame `KorsiPage`, `createKorsiTheme`, and `Label`, `StatCard`, `EmptyState`, `NameAvatar` |

**For an organization's IT** (not a plugin): `korsi-feed`, in both server packages, pushes a CSV,
JSON or (Python) XLSX file to one of the organization's feeds through Korsi's machine door,
`/system/v1`, with a system connection's client credentials from `KORSI_SYSTEM_*` -- `check` it
offline, `push --dry-run`, `apply`, then schedule `push --complete` (ADR-0097; the guide is Korsi's
`docs/integrations/organization-systems-it-guide-fa.md`).

The developer guide — Persian first, and English — is on the developer portal,
[developers.korsi.ai](https://developers.korsi.ai/docs/guide) (and in Korsi's own documentation,
`docs/plugins/README-fa.md`). The sample plugin, *email commitments*
([developers.korsi.ai/docs/example](https://developers.korsi.ai/docs/example)), is built on
`korsi-plugin` and `@korsi/plugin-react`.

## Getting it

Nothing here is on PyPI or npm yet; the SDK is this repository,
[github.com/korsi-v2/korsi-plugin-sdk](https://github.com/korsi-v2/korsi-plugin-sdk). Pin a commit
-- `main` moves with Korsi.

**Python** installs straight from GitHub:

```toml
# pyproject.toml
dependencies = ["korsi-plugin"]

[tool.uv.sources]
korsi-plugin = { git = "https://github.com/korsi-v2/korsi-plugin-sdk", subdirectory = "python", rev = "<commit>" }
```

```bash
pip install "korsi-plugin @ git+https://github.com/korsi-v2/korsi-plugin-sdk@<commit>#subdirectory=python"
```

**Node and pages** need a checkout beside your plugin, built once:

```bash
git clone https://github.com/korsi-v2/korsi-plugin-sdk.git
cd korsi-plugin-sdk && yarn install && yarn build && cd ..
yarn add file:./korsi-plugin-sdk/packages/plugin   # the server SDK; it depends on no other package here
```

A page compiles `@korsi/bridge`, `@korsi/plugin-ui` and `@korsi/plugin-react` from that checkout's
`src` -- they depend on one another, which `file:` cannot resolve -- with one alias per package in
its bundler; the sample plugin's `web/vite.config.js` is the whole of it:

```js
const sdk = path.resolve(here, '../korsi-plugin-sdk/packages');
resolve: {
  alias: [
    { find: '@korsi/plugin-react/mui', replacement: path.join(sdk, 'plugin-react/src/mui.ts') },
    { find: '@korsi/plugin-react', replacement: path.join(sdk, 'plugin-react/src/index.ts') },
    { find: '@korsi/plugin-ui', replacement: path.join(sdk, 'plugin-ui/src/index.ts') },
    { find: '@korsi/bridge', replacement: path.join(sdk, 'bridge/src/index.ts') },
  ],
  dedupe: ['react', 'react-dom', '@mui/material', '@emotion/react', '@emotion/cache'],
},
```

A container build of a server that depends on a checkout needs it as a second build context
(`docker build --build-context korsi-plugin-sdk=../korsi-plugin-sdk/python .`); one that installs
from GitHub needs nothing more.

Without a Korsi checkout beside this one, the Bridge's test against Korsi's own runtime is skipped;
point `KORSI_BRIDGE_RUNTIME` at a copy of any Korsi's `/sdk/korsi-bridge.js` to run it.

## Plugin API 1.12: a private database for a plugin Korsi runs

A plugin with `placement: instance` may declare `runtime.database: {engine: postgresql, size_mb}`
(ADR-0137). Each installation gets one PostgreSQL database and one role of its own beside its
container, handed over as `KORSI_DATABASE_URL` (without the password), `KORSI_DATABASE_PASSWORD`
and `KORSI_DATABASE_QUOTA_BYTES`. `database_url()` / `databaseUrl()` join the first two for a
driver; `database_quota_bytes()` / `databaseQuotaBytes()` read the third. The plugin connects
directly; nothing crosses the plane. A release that newly asks for a database waits for the
organization's administrator, like one asking for a new scope.

## Plugin API 1.11: a plugin built on another, and plugin development mode

**A plugin built on another plugin** (ADR-0133). A base plugin opens record types, operations,
events and sockets in its manifest's `extensible` section; an add-on names the base and what it uses
of it in `requires`. Nothing goes from plugin to plugin: both ends call Korsi.

| | Python | Node |
|---|---|---|
| An add-on: its bases and how each stands here | `list_bases()` | `listBases()` |
| An add-on: the base's records | `list_base_records()`, `iter_base_records()`, `get_base_record()` | `listBaseRecords()`, `iterBaseRecords()`, `getBaseRecord()` |
| An add-on: ask the base for an operation | `call_base_operation(plugin_id, key, {"input": ...})` | `callBaseOperation(pluginId, key, { input })` |
| A base: announce an event | `announce_event({"key", "payload"})` | `announceEvent({ key, payload })` |
| A base: who fills a socket, and ask one | `socket_fillers(key)`, `call_socket(key, {"plugin", "operation", "input"})` | `socketFillers(key)`, `callSocket(key, { plugin, operation, input })` |
| A base receives `POST /korsi/extension/operations/{key}` | `KorsiPlugin.operation_call(key, body, signature)` | `operationCall(key, body, signature)` |
| An add-on receives `POST /korsi/extension/sockets/{socket}/{operation}` | `KorsiPlugin.socket_call(socket, operation, body, signature)` | `socketCall(socket, operation, body, signature)` |

The seven client methods are generated from Korsi's document like every other route. The two
deliveries are verified with the receiving installation's signing secret exactly as a tool call is,
and parsed into a `CarriedCall`: `operation`, `input`, `caller` (the other plugin's id, installation
and version), `user_id` and `handle` when a person is behind the call (both `None`/`null` when the
plugin itself asks), `permissions`, `api_base`, `locale`, and for a socket call `base` and `socket`.
Answer `{"output": {...}}` within ten seconds. An add-on hears a base's event in its ordinary event
stream -- the webhook and `GET /events` -- as the topic `base.<event key>` (`BASE_EVENT_PREFIX`)
with `data: {base, payload}`. Korsi's refusals to branch on are in `Code`: `plugin.base_missing`,
`plugin.base_inactive`, `plugin.base_incompatible`, `plugin.base_not_declared`,
`plugin.interface_unknown`, `plugin.interface_invalid` and `plugin.extension_call_failed`.

The examples to copy from:

| Example | What it is |
|---|---|
| [`examples/base-and-addon`](examples/base-and-addon) | A base and an add-on: two manifests Korsi's reader accepts and a Python server sketch for each |
| [`finance-management/examples/book-sample`](https://github.com/korsi-v2/finance-management/tree/main/examples/book-sample) (in the finance plugin's repository) | A connector to an accounting book, filling the finance plugin's `accounting_book` socket: a test book in memory answering all ten operations within the carrier's limits, with tests. The template for event teams connecting another accounting system |

**Plugin development mode** (ADR-0132) needs nothing new from the SDK: in an organization Korsi's
operators put in the mode, a team loads its own manifest from the store page with no review,
installs it for development, reads the credential once from the installation's page and hands it to
`KorsiPlugin.register(...)`, as a development installation always did. What such a release spends on
Korsi's paid services comes out of the organization's development budget; when it is used up Korsi
answers `402 plugin.dev_budget_spent` (`Code.DEV_BUDGET_SPENT`, `Code.devBudgetSpent`). The steps are
in the developer guide.

## Two rules the packages are built around

**The contract is Korsi's.** `openapi/plugin-v1.json` is a copy of the plugin plane's own document
(`/plugin/v1/openapi.json`, generated from the models Korsi validates with). Both SDKs' types *and
calls* are generated from it (`scripts/generate_models.py`): every route is a client method named
after the function Korsi serves it with -- `GET /cases` served by `list_cases` is `list_cases()` /
`listCases()`, and a page with `next_cursor` also gets `iter_cases()` / `iterCases()`. The routes in
the generator's `HAND_WRITTEN` are wrapped by hand, in something better than the raw call
(`whoami()` reads ids, `consume()` takes an exact quantity, `record()` is `None` when missing,
`complete()` asks again with the same key, `fileText()` can wait for a scan, `fileContent()`
streams); the generator refuses to run if one of them disappears or a new name collides. The
manifest's types come the same way from `openapi/korsi-plugin.schema.json`, Korsi's published schema
of `korsi-plugin.yaml` (`Manifest` in Node, `korsi_plugin.manifest` in Python). A test in each SDK
holds the clients to the document, and `openapi/testdata/org-api.patch.json` proves on a fixture
that new routes become methods that type-check and call Korsi correctly. When Korsi's plane changes:

```bash
scripts/sync-openapi.sh                        # from the korsi-api checkout beside this one
scripts/sync-openapi.sh https://acme.korsi.ai  # or from a running Korsi
```

**The Bridge's runtime is the Korsi's, not the package's.** `@korsi/bridge` carries types and a
loader; the runtime is imported at run time from the Korsi framing the page
(`<korsi>/sdk/korsi-bridge.js`), so a page always speaks the protocol of the Korsi it is in. The
same goes for the fonts (`<korsi>/sdk/fonts/`). A test imports Korsi's own runtime file from the
`korsi-app` checkout beside this one and holds the types to it. Functions a newer Korsi added are
in `OPTIONAL_BRIDGE_FUNCTIONS` -- `openProposal`, `pickFile`, `showInKorsi`, `openApp`,
`onMeetingLive`, `renewCredential`, `setTitle`, `keepDocument`, `sendDocument`, `pickRecord`,
`pickContext`, `pickDone`, `pickCancel` -- and a page checks for each before offering what needs
it.

## Three rules a plugin Korsi runs lives by

A plugin released with `placement: instance` runs in Korsi's own container: no volume, a small
`/tmp`, and one way out -- the egress proxy named in `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`,
which both SDKs follow by themselves.

- **Answer a delivery you have no credential for `409 { "code": "plugin.unprovisioned" }`.** Every
  delivery kind raises `Unprovisioned` for it; render its `code` in the body. Korsi gives the
  credential again and asks once more, and a page's call does the same through the Bridge
  (ADR-0086). A 409 without the code is the plugin's own refusal.
- **Handle everything at least once.** The SDKs' in-memory logs spare a repeat while the process
  lives; after a restart only the plugin's records remember, so key each change there.
- **Keep nothing on disk.** Installations live in memory, everything durable in the plugin's
  records.

## Publishing, and the store page

Releasing a plugin is not this SDK's: it goes through Korsi's publisher API (`/developer/v1`, a
publisher key as `Authorization: Bearer kp_…`), from the developer portal
([developers.korsi.ai](https://developers.korsi.ai)) or from your own CI
([developers.korsi.ai/docs/api](https://developers.korsi.ai/docs/api)). A release is its manifest,
reviewed and signed by Korsi. What every organization's store shows *around* it is not in the
manifest, is not reviewed, and is changed at any time (ADR-0102) -- so none of it is a field of
`korsi-plugin.yaml`, and `openapi/korsi-plugin.schema.json` does not carry it:

| What | Where |
|---|---|
| A one-line promise, a category, plain answers to five questions (`does`, `data`, `touches`, `who`, `cost`), up to 12 things it does | `PUT /developer/v1/plugins/{plugin_id}/listing` |
| One video up to 3 minutes with Persian subtitles (WebVTT), 3 to 8 screenshots at 16:9 -- uploaded to Korsi, never a link | `PUT /developer/v1/plugins/{plugin_id}/media?kind=video\|screenshot\|subtitles` (the file as the body), `DELETE /developer/v1/media/{id}` |
| What is new in a version, a line each | `release_notes` on `POST /developer/v1/releases`, or later `PUT /developer/v1/releases/{plugin_id}/{version}/notes` |
| The publisher's bio, website, contact and logo | `PUT /developer/v1/profile`, `PUT /developer/v1/profile/logo` |
| Reviews of your plugins, your one reply to each, a report for abuse | `GET /developer/v1/reviews`, `PUT`/`DELETE /developer/v1/reviews/{id}/reply`, `POST /developer/v1/reviews/{id}/report` |

A review reaches the publisher with the author's role and kind of business, never the organization.

## Working on it

```bash
# Python
cd python && uv sync
uv run pytest && uv run ruff check . && uv run ruff format --check . && uv run mypy

# Node and the browser packages
yarn install
yarn verify   # generated types current, prettier, tsc (build and tests), vitest
yarn build    # dist/ for every package
```

Node 20.19 or later; Python 3.11 or later (3.13 in development, as in the rest of Korsi).

**This SDK is kept current with Korsi.** A Korsi change to anything a plugin talks to -- the plugin
plane (`/plugin/v1`), the connection calls, the lifecycle, event or tool-call deliveries, the
Bridge's runtime, or the theme and typefaces Korsi sends a page -- updates this repository in the
same piece of work: `scripts/sync-openapi.sh`, the hand-written surface if it needs it, both SDKs'
tests, and the developer portal's guide where it describes the SDK (Korsi's definition of done,
item 12).
