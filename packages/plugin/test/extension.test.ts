/**
 * A plugin built on another plugin (plugin API 1.11, ADR-0133): both ends, through the SDK.
 *
 * What an add-on and a base ask Korsi -- the generated methods of the seven routes under `/bases`
 * and `/extension` -- and what each receives from Korsi: a call carried from the other plugin,
 * verified the way a tool call is, and a base's event in the add-on's ordinary stream.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import {
  BASE_EVENT_PREFIX,
  Code,
  EXTENSION_OPERATIONS_PATH,
  EXTENSION_SOCKETS_PATH,
  KorsiClient,
  KorsiPlugin,
  KorsiRefused,
  MalformedRequest,
  ROUTES,
  sign,
  SignatureInvalid,
  Unprovisioned,
  type Installation,
  type InstallationStore,
  type KorsiEvent,
} from '@korsi/plugin';

import {
  ANA,
  API_BASE,
  FakeKorsi,
  HANDLE,
  INSTALLATION,
  OTHER_INSTALLATION,
  problem,
  SECRET,
  TOKEN,
} from './fake-korsi.js';

const BASE = 'com.example.notes';
const ADDON = 'com.example.notes-export';

type Asked = { method: string; url: URL; body: any };

/** A plane that answers what `answer` says and keeps what it was asked. */
function plane(answer: (path: string, url: URL) => Response, bearer = TOKEN) {
  const asked: Asked[] = [];
  const fetch_: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    asked.push({
      method: init?.method ?? 'GET',
      url,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return answer(url.pathname.replace(/^\/plugin\/v1/, ''), url);
  };
  return { asked, client: new KorsiClient(API_BASE, bearer, { fetch: fetch_ }) };
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('what a plugin asks Korsi about the plugin it is built on', () => {
  it('has a method for each of the seven routes', () => {
    expect(ROUTES).toMatchObject({
      'GET /bases': 'listBases',
      'GET /bases/{plugin_id}/records/{type_key}': 'listBaseRecords',
      'GET /bases/{plugin_id}/records/{type_key}/{external_id}': 'getBaseRecord',
      'POST /bases/{plugin_id}/operations/{key}': 'callBaseOperation',
      'POST /extension/events': 'announceEvent',
      'GET /extension/sockets/{key}': 'socketFillers',
      'POST /extension/sockets/{key}/calls': 'callSocket',
    });
  });

  it('lets an add-on read its base and ask it', async () => {
    const { asked, client } = plane((path, url) => {
      if (path === '/bases') {
        return json({
          items: [
            {
              plugin_id: BASE,
              version_range: '>=1.0,<2.0',
              installed_version: '1.0.0',
              readiness: 'ready',
              reason: null,
              records: ['note'],
              operations: ['summarize'],
              events: ['note_saved'],
              fills: ['exporter'],
            },
          ],
        });
      }
      if (path === `/bases/${BASE}/records/note`) {
        const last = url.searchParams.get('cursor') === 'p2';
        return json({
          items: [{ external_id: last ? 'n2' : 'n1' }],
          next_cursor: last ? null : 'p2',
        });
      }
      if (path.startsWith(`/bases/${BASE}/records/note/`)) {
        return json({ external_id: 'a/b', title: 'A note' });
      }
      if (path === `/bases/${BASE}/operations/summarize`) {
        return json({ plugin_id: BASE, output: { summary: 'short' } });
      }
      if (path === `/bases/${BASE}/operations/archive`) {
        return problem(403, 'plugin.base_not_declared', { base: BASE, key: 'archive' });
      }
      return problem(409, 'plugin.base_inactive', { base: BASE });
    }, HANDLE);

    const bases = await client.listBases();
    expect(bases.items.map((base) => [base.plugin_id, base.readiness])).toEqual([[BASE, 'ready']]);
    const notes: string[] = [];
    for await (const note of client.iterBaseRecords(BASE, 'note', { query: 'plan', limit: 1 })) {
      notes.push(note.external_id);
    }
    expect(notes).toEqual(['n1', 'n2']);
    expect((await client.getBaseRecord(BASE, 'note', 'a/b')).title).toBe('A note');
    expect(await client.callBaseOperation(BASE, 'summarize', { input: { note: 'n1' } })).toEqual({
      plugin_id: BASE,
      output: { summary: 'short' },
    });

    // An interface the manifest's `requires` did not name, and a base that is suspended.
    const undeclared = await client
      .callBaseOperation(BASE, 'archive', { input: {} })
      .catch((error) => error);
    expect(undeclared).toBeInstanceOf(KorsiRefused);
    expect(undeclared).toMatchObject({ status: 403, code: Code.baseNotDeclared });
    const inactive = await client.listBaseRecords('com.example.other', 'note').catch((e) => e);
    expect(inactive).toMatchObject({ status: 409, code: Code.baseInactive });

    const [, first, second, one, operation] = asked;
    expect(first?.url.searchParams.get('query')).toBe('plan');
    expect(first?.url.searchParams.get('limit')).toBe('1');
    expect(second?.url.searchParams.get('cursor')).toBe('p2');
    // The base's own id for the record travels quoted, as every id in a path does.
    expect(one?.url.pathname.endsWith('/records/note/a%2Fb')).toBe(true);
    expect(operation).toMatchObject({ method: 'POST', body: { input: { note: 'n1' } } });
  });

  it('lets a base announce an event and ask the add-on that fills its socket', async () => {
    const { asked, client } = plane((path) => {
      if (path === '/extension/events') return json({ key: 'note_saved', listeners: 1 });
      if (path === '/extension/sockets/exporter') {
        return json({
          socket: 'exporter',
          items: [
            { plugin_id: ADDON, names: { en: 'Notes export' }, version: '0.1.0', ready: true },
          ],
        });
      }
      if (path === '/extension/sockets/exporter/calls') {
        return json({ plugin_id: ADDON, output: { text: '# A note' } });
      }
      return problem(404, 'plugin.interface_unknown', { kind: 'socket', key: 'nobody' });
    });

    expect(await client.announceEvent({ key: 'note_saved', payload: { note: 'n1' } })).toEqual({
      key: 'note_saved',
      listeners: 1,
    });
    const fillers = await client.socketFillers('exporter');
    expect(fillers.items.map((item) => [item.plugin_id, item.ready])).toEqual([[ADDON, true]]);
    const answer = await client.callSocket('exporter', {
      plugin: ADDON,
      operation: 'render',
      input: { note: 'n1' },
    });
    expect(answer.output).toEqual({ text: '# A note' });
    const unknown = await client.socketFillers('nobody').catch((error) => error);
    expect(unknown).toMatchObject({ status: 404, code: Code.interfaceUnknown });

    expect(asked[0]?.body).toEqual({ key: 'note_saved', payload: { note: 'n1' } });
    expect(asked[2]?.body).toEqual({ plugin: ADDON, operation: 'render', input: { note: 'n1' } });
  });
});

class Store implements InstallationStore {
  rows = new Map<string, Installation>();
  async installation(id: string) {
    return this.rows.get(id) ?? null;
  }
  async saveInstallation(installation: Installation) {
    this.rows.set(installation.id, installation);
  }
  async removeInstallation(id: string) {
    this.rows.delete(id);
  }
}

const body = (payload: object) => JSON.stringify(payload);

/** What Korsi sends a base for an operation, with nobody behind the call. */
const carried = (overrides: object = {}) => ({
  installation_id: INSTALLATION,
  caller: { plugin_id: ADDON, installation_id: OTHER_INSTALLATION, version: '0.1.0' },
  operation: 'summarize',
  input: { note: 'n1' },
  user_id: null,
  handle: null,
  permissions: [],
  api_base: API_BASE,
  locale: 'fa',
  ...overrides,
});

describe('what a plugin receives from the plugin it works with', () => {
  let plugin: KorsiPlugin;

  beforeEach(async () => {
    plugin = new KorsiPlugin(new Store(), { fetch: new FakeKorsi().fetch });
    await plugin.register({
      installationId: INSTALLATION,
      token: TOKEN,
      signingSecret: SECRET,
      apiBase: API_BASE,
    });
  });

  it('arrives under /korsi/extension', () => {
    expect(`${EXTENSION_OPERATIONS_PATH}summarize`).toBe('/korsi/extension/operations/summarize');
    expect(`${EXTENSION_SOCKETS_PATH}exporter/render`).toBe(
      '/korsi/extension/sockets/exporter/render'
    );
  });

  it('asks a base for an operation, as the plugin itself', async () => {
    const raw = body(carried());
    const { installation, call } = await plugin.operationCall('summarize', raw, sign(SECRET, raw));
    expect(installation.id).toBe(INSTALLATION);
    expect(call).toMatchObject({
      operation: 'summarize',
      base: null,
      socket: null,
      input: { note: 'n1' },
      caller: { pluginId: ADDON, installationId: OTHER_INSTALLATION, version: '0.1.0' },
      // Nobody is behind it: the base answers as itself.
      userId: null,
      handle: null,
      permissions: [],
      apiBase: API_BASE,
    });
  });

  it('lets the base read Korsi as the person behind the call', async () => {
    const raw = body(carried({ user_id: ANA, handle: HANDLE, permissions: ['see_private'] }));
    const { installation, call } = await plugin.operationCall('summarize', raw, sign(SECRET, raw));
    expect(call).toMatchObject({ userId: ANA, permissions: ['see_private'] });
    expect((await plugin.client(installation, call.handle!).whoami()).userId).toBe(ANA);
  });

  it('asks an add-on through the socket it fills', async () => {
    const raw = body(
      carried({
        caller: { plugin_id: BASE, installation_id: OTHER_INSTALLATION, version: '1.0.0' },
        base: BASE,
        socket: 'exporter',
        operation: 'render',
      })
    );
    const { call } = await plugin.socketCall('exporter', 'render', raw, sign(SECRET, raw));
    expect(call).toMatchObject({ base: BASE, socket: 'exporter', operation: 'render' });
    expect(call.caller.pluginId).toBe(BASE);
  });

  it('refuses a body that names something else than the address', async () => {
    // The signature does not cover the path, so a genuine body sent to another address is refused.
    const raw = body(carried());
    const signature = sign(SECRET, raw);
    await expect(plugin.operationCall('delete_everything', raw, signature)).rejects.toBeInstanceOf(
      MalformedRequest
    );
    await expect(plugin.socketCall('exporter', 'summarize', raw, signature)).rejects.toBeInstanceOf(
      MalformedRequest
    );
    const socket = body(carried({ base: BASE, socket: 'exporter', operation: 'render' }));
    await expect(
      plugin.operationCall('render', socket, sign(SECRET, socket))
    ).rejects.toBeInstanceOf(MalformedRequest);
    await expect(
      plugin.socketCall('importer', 'render', socket, sign(SECRET, socket))
    ).rejects.toBeInstanceOf(MalformedRequest);
    const { caller: _caller, ...nameless } = carried();
    await expect(
      plugin.operationCall('summarize', body(nameless), sign(SECRET, body(nameless)))
    ).rejects.toBeInstanceOf(MalformedRequest);
  });

  it('is refused unless Korsi signed it, and says so when the credential is lost', async () => {
    const raw = body(carried());
    await expect(
      plugin.operationCall('summarize', raw, sign('another-secret', raw))
    ).rejects.toBeInstanceOf(SignatureInvalid);
    await expect(plugin.operationCall('summarize', raw, null)).rejects.toBeInstanceOf(
      SignatureInvalid
    );
    const stranger = body(carried({ installation_id: '33333333-3333-4333-8333-333333333333' }));
    const error = await plugin
      .operationCall('summarize', stranger, sign(SECRET, stranger))
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(Unprovisioned);
    expect(error).toMatchObject({ status: 409, code: Code.unprovisioned });
  });

  it("delivers a base's event in the add-on's own stream", async () => {
    const raw = body({
      id: '00000000-0000-4000-8000-000000000021',
      sequence: 21,
      topic: 'base.note_saved',
      installation_id: INSTALLATION,
      subject_id: null,
      data: { base: BASE, payload: { note: 'n1' } },
      occurred_at: '2026-11-24T10:00:00+00:00',
    });
    const heard: KorsiEvent[] = [];
    const handler = async (_: Installation, event: KorsiEvent) => {
      heard.push(event);
    };
    expect(await plugin.event(raw, sign(SECRET, raw), handler)).toBe('handled');
    expect(await plugin.event(raw, sign(SECRET, raw), handler)).toBe('duplicate');
    expect(heard).toHaveLength(1);
    expect(heard[0]?.topic).toBe(`${BASE_EVENT_PREFIX}note_saved`);
    expect(heard[0]?.data).toEqual({ base: BASE, payload: { note: 'n1' } });
  });
});
