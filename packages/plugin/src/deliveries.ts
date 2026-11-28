/**
 * What Korsi sends a plugin's server, read into typed values.
 *
 * Korsi calls seven addresses under the plugin's `base_url`, each signed (`./signature.ts`):
 *
 * - `POST /korsi/lifecycle` -- `installed` (with the credential) or `removed`;
 * - `POST /korsi/events` -- an event, at least once;
 * - `POST /korsi/tools/{name}` -- Korsyar asks on a person's behalf, with their sealed handle;
 * - `POST /korsi/actions/{name}` -- an `ActionCall`: make one change a person confirmed on a card
 *   the plugin's specialist prepared (ADR-0080), with their sealed handle, at least once;
 * - `POST /korsi/connections` -- a `ConnectionCall` about a person's connected account: check these
 *   credentials, tell me what changed, act on their calendar (ADR-0067). The person's secrets are
 *   in it, for this call only;
 * - `POST /korsi/extension/operations/{key}` -- a `CarriedCall` to a base plugin: a plugin built on
 *   it asks for one of the operations its `extensible` section opened (plugin API 1.11, ADR-0133);
 * - `POST /korsi/extension/sockets/{socket}/{operation}` -- a `CarriedCall` to an add-on: its base
 *   asks through a socket the add-on fills.
 *
 * Any of them may be answered `409 { "code": "plugin.unprovisioned" }` by a plugin that has no
 * credential for the installation -- a container with no disk, restarted: Korsi gives it the
 * credential again and asks once more (ADR-0086).
 *
 * These parse a body that has already been verified; `KorsiPlugin` does both.
 */
import { RequestRejected } from './errors.js';
import type { RawBody } from './signature.js';

/** Where Korsi calls, under the plugin's `base_url`. */
export const LIFECYCLE_PATH = '/korsi/lifecycle';
export const EVENTS_PATH = '/korsi/events';
export const TOOLS_PATH = '/korsi/tools/';
export const ACTIONS_PATH = '/korsi/actions/';
export const CONNECTIONS_PATH = '/korsi/connections';
/**
 * Where a base is asked for one of its operations, and an add-on through a socket it fills
 * (plugin API 1.11, ADR-0133): `<path>{key}` and `<path>{socket}/{operation}`.
 */
export const EXTENSION_OPERATIONS_PATH = '/korsi/extension/operations/';
export const EXTENSION_SOCKETS_PATH = '/korsi/extension/sockets/';

/** How long Korsi waits for an action's answer, unless the call says otherwise: 30 seconds. */
export const ACTION_DEADLINE_SECONDS = 30;
/** How long Korsi waits for the answer to a call it carries between two plugins: 10 seconds. */
export const EXTENSION_DEADLINE_SECONDS = 10;
/**
 * The topic an add-on hears its base's event under: `base.<event key>`, with `data.base` the
 * base's plugin id and `data.payload` what it announced (ADR-0133).
 */
export const BASE_EVENT_PREFIX = 'base.';

/** The kinds of connection call, as `ConnectionCall.call` names them. */
export const VERIFY = 'connection.verify';
export const SYNC = 'connection.sync';
export const CALENDAR = 'connection.calendar';
/**
 * Signing a person in at the provider (plugin API 1.10, ADR-0111): `op` `start` answers
 * `{ authorization_url }`; `op` `finish` answers `{ account, secrets }`.
 */
export const SIGN_IN = 'connection.sign_in';
/**
 * The secretary sending something out through one of the connection's outputs (1.10, ADR-0111):
 * answer `{ ok: true, reference }`, the same on every attempt of one `deliveryId`.
 */
export const OUTPUT = 'connection.output';

/** Topics of the plugin's own life, always delivered. Others are those its manifest asks for. */
export const Topic = Object.freeze({
  proposalSettled: 'plugin.proposal.settled',
  installationUpdated: 'plugin.installation.updated',
  installationRemoved: 'plugin.installation.removed',
  walletLow: 'plugin.wallet.low',
  planChanged: 'plugin.plan.changed',
  sourceReviewed: 'plugin.source.reviewed',
  /**
   * A message arrived in the mail of a person who turned this plugin on for it (ADR-0067).
   * Delivered with `KorsiEvent.handle`: read it as them with `GET /mail/{subjectId}`.
   */
  mailReceived: 'source.message.received',
  /** Their mailbox no longer has a message. Korsi keeps it; it may be filed or cited. */
  mailDeleted: 'source.message.deleted',
  /** Under `meetings.read` (ADR-0083); a restricted meeting's go only to the installation hosting it. */
  meetingStarted: 'meeting.started',
  meetingEnded: 'meeting.ended',
  /** The transcript read from the recording is ready: the record, where the live text was a preview. */
  meetingTranscriptReady: 'meeting.transcript_ready',
  /** Under `cases.read` (ADR-0084): a case changed stage, whoever moved it. */
  caseStageMoved: 'operation.case.stage_moved',
} as const);

/** A body that is not what Korsi sends. Answer 400. */
export class MalformedRequest extends RequestRejected {
  constructor(message: string) {
    super(message, 400);
  }
}

type Json = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readJson(body: RawBody): Json {
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
  } catch {
    throw new MalformedRequest('the body is not JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MalformedRequest('the body is not a JSON object');
  }
  return parsed as Json;
}

function uuid(payload: Json, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new MalformedRequest(`${key} is missing or not an id`);
  }
  return value.toLowerCase();
}

function text(payload: Json, key: string): string {
  const value = payload[key];
  if (typeof value !== 'string' || !value) throw new MalformedRequest(`${key} is missing`);
  return value;
}

function object(payload: Json, key: string): Json {
  const value = payload[key] ?? {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new MalformedRequest(`${key} is not an object`);
  }
  return value as Json;
}

/**
 * What a plugin keeps about one installation: Korsi's address for it and its credential. `token`
 * and `signingSecret` are secrets: keep them encrypted at rest.
 */
export interface Installation {
  id: string;
  pluginId: string;
  version: string;
  /** The plugin plane of the Korsi this installation is in: `https://<korsi>/plugin/v1`. */
  apiBase: string;
  /** The installation's own credential, for `/plugin/v1` and Korsi's MCP server. */
  token: string;
  /** What Korsi signs every call it makes to this installation with. */
  signingSecret: string;
  scopes: string[];
  settings: Record<string, unknown>;
}

/** `installed`: the installation's credential, delivered once Korsi registered it. */
export interface Installed {
  event: 'installed';
  installationId: string;
  pluginId: string;
  version: string;
  pluginApi: string | null;
  apiBase: string;
  token: string;
  tokenExpiresAt: string | null;
  signingSecret: string;
  scopes: string[];
  settings: Record<string, unknown>;
}

/** `removed`: *claimed*, unsigned -- Korsi no longer holds the secret to sign it with. */
export interface Removed {
  event: 'removed';
  installationId: string;
}

export function parseLifecycle(payload: Json): Installed | Removed {
  if (payload.event === 'installed') {
    return {
      event: 'installed',
      installationId: uuid(payload, 'installation_id'),
      pluginId: text(payload, 'plugin_id'),
      version: text(payload, 'version'),
      pluginApi: (payload.plugin_api as string | undefined) ?? null,
      apiBase: text(payload, 'api_base').replace(/\/+$/, ''),
      token: text(payload, 'token'),
      tokenExpiresAt: (payload.token_expires_at as string | undefined) ?? null,
      signingSecret: text(payload, 'signing_secret'),
      scopes: Array.isArray(payload.scopes) ? payload.scopes.map(String) : [],
      settings: object(payload, 'settings'),
    };
  }
  if (payload.event === 'removed') {
    return { event: 'removed', installationId: uuid(payload, 'installation_id') };
  }
  throw new MalformedRequest(`unknown lifecycle event ${JSON.stringify(payload.event)}`);
}

export function installationOf(installed: Installed): Installation {
  return {
    id: installed.installationId,
    pluginId: installed.pluginId,
    version: installed.version,
    apiBase: installed.apiBase,
    token: installed.token,
    signingSecret: installed.signingSecret,
    scopes: installed.scopes,
    settings: installed.settings,
  };
}

/**
 * One event in the installation's stream: thin -- a topic, ids, a little data, no content.
 * Delivered at least once: the same `id` may arrive again, and is the same event.
 */
export interface KorsiEvent {
  id: string;
  sequence: number;
  topic: string;
  installationId: string;
  subjectId: string | null;
  data: Record<string, unknown>;
  occurredAt: Date;
  /**
   * A person's event, for the connection they turned on (ADR-0067): whose it is, and a handle to
   * read with as them -- minted for this delivery, good for five minutes, and only while the
   * connection is on. `null` for the installation's own events.
   */
  connectionId: string | null;
  userId: string | null;
  handle: string | null;
}

export function parseEvent(payload: Json): KorsiEvent {
  const occurredAt = new Date(text(payload, 'occurred_at'));
  if (Number.isNaN(occurredAt.getTime())) throw new MalformedRequest('occurred_at is malformed');
  const subject = payload.subject_id;
  return {
    id: uuid(payload, 'id'),
    sequence: Number(payload.sequence ?? 0),
    topic: text(payload, 'topic'),
    installationId: uuid(payload, 'installation_id'),
    subjectId: typeof subject === 'string' && subject ? subject : null,
    data: object(payload, 'data'),
    occurredAt,
    connectionId: payload.connection_id ? uuid(payload, 'connection_id') : null,
    userId: payload.user_id ? uuid(payload, 'user_id') : null,
    handle: payload.handle ? String(payload.handle) : null,
  };
}

const keys = (payload: Json, key: string): string[] => {
  const value = payload[key] ?? [];
  if (!Array.isArray(value)) throw new MalformedRequest(`${key} is not a list`);
  return value.map(String);
};

/**
 * Korsyar asking one of the plugin's read tools, for a person. Read Korsi with `handle`: it is that
 * person, narrowed to this installation's scopes, for five minutes. Answer `{ content }` within ten
 * seconds, and change nothing: a tool that wants a change sends a proposal, or is an action tool.
 */
export interface ToolCall {
  name: string;
  installationId: string;
  userId: string;
  arguments: Record<string, unknown>;
  handle: string;
  locale: string | null;
  /**
   * The plugin's own permissions the person holds in this installation, by their bare keys
   * (`see_compensation`, ADR-0082). Inside the plugin, enforcing them is the plugin's job.
   */
  permissions: string[];
}

export function parseToolCall(name: string, payload: Json): ToolCall {
  return {
    name,
    installationId: uuid(payload, 'installation_id'),
    userId: uuid(payload, 'user_id'),
    arguments: object(payload, 'arguments'),
    handle: text(payload, 'handle'),
    locale: (payload.locale as string | undefined) ?? null,
    permissions: keys(payload, 'permissions'),
  };
}

/** One of the plugin's own records, by the plugin's own keys for it. */
export interface RecordRef {
  type: string;
  external_id: string;
}

/**
 * What became of an earlier change on the same card, as Korsi sends it: the case a `case.create`
 * made (`result.case_id`), the records an action wrote. An `ActionCall` carries those of the
 * changes it builds on, applied ones only.
 */
export interface ChangeOutcome {
  key: string;
  status: 'applied' | 'failed' | 'skipped';
  skipped_because?: 'unticked' | 'earlier_not_applied' | null;
  /** An action's: what the plugin said it did, and the records it wrote. */
  summary?: string | null;
  records?: RecordRef[];
  /** A proposal's: the proposal Korsi recorded for it, and what applying it produced. */
  proposal_id?: string | null;
  result?: Record<string, unknown> | null;
  error_code?: string | null;
  error_params?: Record<string, unknown> | null;
}

/**
 * Korsi making one change a person confirmed (ADR-0080). The plugin's specialist used one of its
 * *action* tools in Korsyar's conversation; that prepared a card and nothing else; the person
 * confirmed it -- maybe after editing it -- and now Korsi calls `POST /korsi/actions/{name}` with
 * exactly the arguments the card showed, checked against the tool's `input_schema` again.
 *
 * - Read and write Korsi with `handle`: it is that person, narrowed to this installation's scopes.
 * - **At least once.** `idempotencyKey` (`<cardId>:<changeKey>`) is the same on every delivery of
 *   this change: make the change under it, so a second delivery -- after a restart, the process's
 *   memory gone -- finds it made and answers the same.
 * - `earlier` holds what the changes it builds on produced, by their keys: a position created
 *   under the case the card's `case.create` made reads `earlier.case.result.case_id`.
 * - Answer within `deadlineSeconds`, with `{ ok: true, summary, records }` or, refusing,
 *   `{ ok: false, error: { code, message } }` in `locale`: the card shows it as the plugin's words.
 */
export interface ActionCall {
  name: string;
  installationId: string;
  /** The person who confirmed the card, whom `handle` stands for. */
  userId: string;
  arguments: Record<string, unknown>;
  handle: string;
  /** The plugin plane's address, as the installation's own. */
  apiBase: string;
  locale: string;
  /** The plugin's own permissions the person holds, by their bare keys, as a tool call has them. */
  permissions: string[];
  cardId: string;
  changeKey: string;
  idempotencyKey: string;
  earlier: Record<string, ChangeOutcome>;
  deadlineSeconds: number;
}

/** A body naming another tool than the address it came to: the signature does not cover the path. */
export function parseActionCall(name: string, payload: Json): ActionCall {
  const tool = text(payload, 'tool');
  if (tool !== name) throw new MalformedRequest(`the body is for ${tool}, not ${name}`);
  const earlier = object(payload, 'earlier');
  const deadlineSeconds = Number(payload.deadline_seconds ?? ACTION_DEADLINE_SECONDS);
  if (!Number.isInteger(deadlineSeconds) || deadlineSeconds < 1) {
    throw new MalformedRequest('deadline_seconds is not readable');
  }
  return {
    name,
    installationId: uuid(payload, 'installation_id'),
    userId: uuid(payload, 'user_id'),
    arguments: object(payload, 'arguments'),
    handle: text(payload, 'handle'),
    apiBase: text(payload, 'api_base').replace(/\/+$/, ''),
    locale: String(payload.locale || 'fa'),
    permissions: keys(payload, 'permissions'),
    cardId: uuid(payload, 'card_id'),
    changeKey: text(payload, 'change_key'),
    idempotencyKey: text(payload, 'idempotency_key'),
    earlier: earlier as Record<string, ChangeOutcome>,
    deadlineSeconds,
  };
}

/**
 * Korsi asking about one person's connection (ADR-0067).
 *
 * `call` is `VERIFY` (are these credentials an account? answer `{ ok: true, account: { subject,
 * label, address, host } }` or `{ ok: false, error: { code: 'auth_failed', message } }`), `SYNC`
 * (what changed since `state`? answer `{ changes, state, more, skipped }`) or `CALENDAR` (`op` with
 * `args`; answer `{ result }`). The shapes are published as `korsi-connection-calls.schema.json`.
 *
 * `secrets` are the person's, opened by Korsi for this call only: never log them, never keep them
 * (they are left out of `JSON.stringify` and `console.log`). Answer within `deadlineSeconds` --
 * stop early and say `more` rather than run over.
 */
export interface ConnectionCall {
  call: typeof VERIFY | typeof SYNC | typeof CALENDAR | typeof SIGN_IN | typeof OUTPUT;
  callId: string;
  installationId: string;
  connectionId: string;
  connectionKey: string;
  userId: string;
  locale: string;
  timezone: string;
  values: Record<string, string>;
  readonly secrets: Record<string, string>;
  settings: Record<string, unknown>;
  deadlineSeconds: number;
  issuedAt: Date;
  /** A sync's: what this plugin answered as `state` last time, or `null` on a first sync. */
  state: Record<string, unknown> | null;
  /** A sync's: `max_items`, `max_bytes`, `backfill_days`. */
  limits: Record<string, unknown>;
  /** A calendar call's operation and its arguments; a sign-in's step, `start` or `finish`. */
  op: string | null;
  args: Record<string, unknown>;
  /**
   * A sign-in's: where the provider sends the person back, Korsi's state and PKCE challenge
   * (`start`), and the provider's code with Korsi's verifier (`finish`).
   */
  redirectUri: string | null;
  oauthState: string | null;
  codeChallenge: string | null;
  code: string | null;
  codeVerifier: string | null;
  /** An output's: one send, the same on every attempt; which output; what kind; and the link. */
  deliveryId: string | null;
  outputKey: string | null;
  kind: string | null;
  shareLink: Record<string, unknown> | null;
}

const optionalText = (payload: Json, key: string): string | null =>
  payload[key] == null ? null : String(payload[key]);

const strings = (value: Json): Record<string, string> =>
  Object.fromEntries(Object.entries(value).map(([key, item]) => [key, String(item)]));

export function parseConnectionCall(payload: Json): ConnectionCall {
  const call = payload.call;
  if (
    call !== VERIFY &&
    call !== SYNC &&
    call !== CALENDAR &&
    call !== SIGN_IN &&
    call !== OUTPUT
  ) {
    throw new MalformedRequest(`not a connection call: ${JSON.stringify(call)}`);
  }
  // A sign-in's `state` is Korsi's OAuth state, a string; a sync's is the plugin's object.
  const oauthState = call === SIGN_IN && payload.state != null ? String(payload.state) : null;
  const state = call === SIGN_IN ? null : (payload.state ?? null);
  if (state !== null && (typeof state !== 'object' || Array.isArray(state))) {
    throw new MalformedRequest('state is not an object');
  }
  const issuedAt = new Date(text(payload, 'issued_at'));
  const deadlineSeconds = Number(payload.deadline_seconds ?? 0);
  if (Number.isNaN(issuedAt.getTime()) || !Number.isInteger(deadlineSeconds)) {
    throw new MalformedRequest('issued_at or deadline_seconds is not readable');
  }
  const parsed = {
    call,
    callId: uuid(payload, 'call_id'),
    installationId: uuid(payload, 'installation_id'),
    connectionId: uuid(payload, 'connection_id'),
    connectionKey: text(payload, 'connection_key'),
    userId: uuid(payload, 'user_id'),
    locale: String(payload.locale || 'fa'),
    timezone: String(payload.timezone || 'UTC'),
    values: strings(object(payload, 'values')),
    settings: object(payload, 'settings'),
    deadlineSeconds,
    issuedAt,
    state: state as Record<string, unknown> | null,
    limits: object(payload, 'limits'),
    op: typeof payload.op === 'string' ? payload.op : null,
    args: object(payload, 'args'),
    redirectUri: optionalText(payload, 'redirect_uri'),
    oauthState,
    codeChallenge: optionalText(payload, 'code_challenge'),
    code: optionalText(payload, 'code'),
    codeVerifier: optionalText(payload, 'code_verifier'),
    deliveryId: call === OUTPUT ? uuid(payload, 'delivery_id') : null,
    outputKey: optionalText(payload, 'output_key'),
    kind: optionalText(payload, 'kind'),
    shareLink: payload.share_link == null ? null : object(payload, 'share_link'),
  };
  // Not enumerable: a log line that prints the call never prints the person's secrets.
  return Object.defineProperty(parsed, 'secrets', {
    value: strings(object(payload, 'secrets')),
    enumerable: false,
  }) as ConnectionCall;
}

/** The plugin on the other end of a carried call, as Korsi names it: never its address. */
export interface CallingPlugin {
  pluginId: string;
  installationId: string;
  version: string;
}

/**
 * A call Korsi carries from one plugin to another in the same organization (plugin API 1.11,
 * ADR-0133). The two never meet: Korsi checked that both are installed and acting, that the
 * add-on's manifest named the interface and the organization approved it, and `input` against the
 * interface's `input_schema`.
 *
 * - To a **base**, at `POST /korsi/extension/operations/{key}`: a plugin built on it asks for
 *   `operation`. `base` and `socket` are `null`.
 * - To an **add-on**, at `POST /korsi/extension/sockets/{socket}/{operation}`: its base asks
 *   through `socket`, which the add-on fills; `base` is the base's plugin id.
 *
 * Answer `{ output: {...} }` within ten seconds (`EXTENSION_DEADLINE_SECONDS`); Korsi checks it
 * against the interface's `output_schema` when there is one. With a person behind the call,
 * `userId` says who and `handle` is that person *in this installation*, for five minutes: read
 * Korsi with it and whatever comes back is what they may read. With nobody behind it both are
 * `null`, and the plugin answers as itself. Neither end writes Korsi's records through this: a
 * change is still proposed, and a person confirms it.
 */
export interface CarriedCall {
  /** The operation asked for: the base's own, or one of the socket's. */
  operation: string;
  /** The installation that is asked -- this plugin's. */
  installationId: string;
  caller: CallingPlugin;
  input: Record<string, unknown>;
  userId: string | null;
  handle: string | null;
  /** This plugin's own permissions the person holds here; empty with nobody behind the call. */
  permissions: string[];
  /** The plugin plane's address, as the installation's own. */
  apiBase: string;
  locale: string;
  /** A socket call's: the base that asks, and which of its sockets. */
  base: string | null;
  socket: string | null;
}

function parseCarriedCall(payload: Json): CarriedCall {
  const caller = object(payload, 'caller');
  return {
    operation: text(payload, 'operation'),
    installationId: uuid(payload, 'installation_id'),
    caller: {
      pluginId: text(caller, 'plugin_id'),
      installationId: uuid(caller, 'installation_id'),
      version: text(caller, 'version'),
    },
    input: object(payload, 'input'),
    userId: payload.user_id ? uuid(payload, 'user_id') : null,
    handle: payload.handle ? String(payload.handle) : null,
    permissions: keys(payload, 'permissions'),
    apiBase: text(payload, 'api_base').replace(/\/+$/, ''),
    locale: String(payload.locale || 'fa'),
    base: optionalText(payload, 'base'),
    socket: optionalText(payload, 'socket'),
  };
}

/**
 * A base's: refuses a body naming another operation than the address -- the signature does not
 * cover the path -- or one that came through a socket.
 */
export function parseOperationCall(key: string, payload: Json): CarriedCall {
  const call = parseCarriedCall(payload);
  if (call.socket !== null) {
    throw new MalformedRequest(
      `the body is for the socket ${call.socket}, not the operation ${key}`
    );
  }
  if (call.operation !== key) {
    throw new MalformedRequest(`the body is for ${call.operation}, not ${key}`);
  }
  return call;
}

/** An add-on's: refuses a body naming another socket or operation than the address. */
export function parseSocketCall(socket: string, operation: string, payload: Json): CarriedCall {
  const call = parseCarriedCall(payload);
  if (call.socket !== socket || call.operation !== operation || !call.base) {
    throw new MalformedRequest(
      `the body is for ${call.socket}/${call.operation}, not ${socket}/${operation}`
    );
  }
  return call;
}
