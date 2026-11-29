import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessJwksFetch, forgeAccessRequest } from '@rexezuge/testing';
import type { ForgeAccessJwtOptions } from '@rexezuge/testing';
import { createBridgeApp } from '@discord-telegram-bridge/api/routes';
import { createTestEnv, FakeKVNamespace, TEST_TELEGRAM_CHAT_ID } from './support';

/**
 * The admin API.
 *
 * Cloudflare Access is real: tokens are signed with the kit's test key and the
 * verifier fetches the matching JWKS from a stubbed `fetch`, so the suite runs
 * the production `accessAuth` rather than a stub of it.
 */
const TEAM_DOMAIN = 'https://team.cloudflareaccess.com';
const AUDIENCE = 'audience';

/**
 * The environment that has Access configured.
 */
function accessEnv(routes?: FakeKVNamespace): Env {
  return createTestEnv({ routes, accessTeamDomain: TEAM_DOMAIN, accessAud: AUDIENCE });
}

/**
 * A request carrying a really signed Access token.
 */
function adminRequest(path: string, init: RequestInit = {}, options: Partial<ForgeAccessJwtOptions> = {}): Promise<Request> {
  return forgeAccessRequest(
    `https://bridge.test${path}`,
    { email: 'admin@example.com', aud: AUDIENCE, teamDomain: TEAM_DOMAIN, ...options },
    init,
  );
}

/**
 * A `PUT` of a route with a JSON body.
 */
function putRoute(body: string, key = 'channel%3A123'): Promise<Request> {
  return adminRequest(`/admin/routes/${key}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
}

describe('the admin API', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', accessJwksFetch(TEAM_DOMAIN));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists the routes', async () => {
    const routes = new FakeKVNamespace();
    await routes.put('route:channel:1', JSON.stringify({ chatId: '-1001', enabled: true }));
    const app = createBridgeApp();

    const response = await app.fetch(await adminRequest('/admin/routes'), accessEnv(routes));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ routes: [{ key: 'channel:1', route: { chatId: '-1001' } }] });
  });

  it('writes a route', async () => {
    const routes = new FakeKVNamespace();
    const app = createBridgeApp();

    const response = await app.fetch(await putRoute(JSON.stringify({ chatId: '-1001', threadId: 7, label: 'alerts' })), accessEnv(routes));

    expect(response.status).toBe(200);
    expect(JSON.parse((await routes.get('route:channel:123')) ?? 'null')).toEqual({
      chatId: '-1001',
      threadId: 7,
      label: 'alerts',
      enabled: true,
    });
  });

  it('writes a route that is switched off', async () => {
    const routes = new FakeKVNamespace();
    const app = createBridgeApp();

    await app.fetch(await putRoute(JSON.stringify({ chatId: '-1001', enabled: false })), accessEnv(routes));

    expect(JSON.parse((await routes.get('route:channel:123')) ?? 'null')).toMatchObject({ enabled: false });
  });

  it('refuses a route with no chat id', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(await putRoute(JSON.stringify({ threadId: 7 })), accessEnv());
    expect(response.status).toBe(400);
  });

  it('refuses a route whose thread id is not an integer', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(await putRoute(JSON.stringify({ chatId: '-1001', threadId: 'seven' })), accessEnv());
    expect(response.status).toBe(400);
  });

  it('refuses a route whose enabled flag is not a boolean', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(await putRoute(JSON.stringify({ chatId: '-1001', enabled: 'yes' })), accessEnv());
    expect(response.status).toBe(400);
  });

  it('refuses a body that is not a route object', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(await putRoute(JSON.stringify(['nope'])), accessEnv());
    expect(response.status).toBe(400);
  });

  it('refuses a body that is not JSON', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(await putRoute('not json'), accessEnv());
    expect(response.status).toBe(400);
  });

  it('refuses a key that names no route', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(await putRoute(JSON.stringify({ chatId: '-1001' }), 'nonsense'), accessEnv());
    expect(response.status).toBe(400);
  });

  it('deletes a route', async () => {
    const routes = new FakeKVNamespace();
    await routes.put('route:channel:123', JSON.stringify({ chatId: '-1001', enabled: true }));
    const app = createBridgeApp();

    const response = await app.fetch(await adminRequest('/admin/routes/channel%3A123', { method: 'DELETE' }), accessEnv(routes));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ deleted: true });
    expect(await routes.get('route:channel:123')).toBeNull();
  });

  it('answers 401 when Access rejects the caller', async () => {
    const app = createBridgeApp();

    const response = await app.fetch(new Request('https://bridge.test/admin/routes'), accessEnv());

    expect(response.status).toBe(401);
  });

  it('answers 401 when Access marks the address unverified', async () => {
    const app = createBridgeApp();

    const response = await app.fetch(await adminRequest('/admin/routes', {}, { emailVerified: false }), accessEnv());

    expect(response.status).toBe(401);
  });

  it('answers 404 when Access is not configured', async () => {
    const app = createBridgeApp();

    const response = await app.fetch(new Request('https://bridge.test/admin/routes'), createTestEnv());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ Exception: { Type: 'NotFound', Message: 'The admin API is not configured.' } });
  });

  it('refuses a write that is not JSON with a 415', async () => {
    const app = createBridgeApp();
    const request = await adminRequest('/admin/routes/channel%3A123', {
      method: 'PUT',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ chatId: '-1001' }),
    });

    const response = await app.fetch(request, accessEnv());

    expect(response.status).toBe(415);
  });

  it('marks admin responses no-store', async () => {
    const app = createBridgeApp();

    const response = await app.fetch(await adminRequest('/admin/routes'), accessEnv());

    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('routes a message to the chat the admin API mapped', async () => {
    const calls: { body: unknown }[] = [];
    vi.stubGlobal('fetch', async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      calls.push({ body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null });
      return Response.json({ ok: true, result: {} }, { status: 200 });
    });
    const routes = new FakeKVNamespace();
    await routes.put('route:channel:123', JSON.stringify({ chatId: '-100777', enabled: true }));
    const app = createBridgeApp();

    await app.fetch(
      new Request('https://bridge.test/discord/webhooks/123/webhook-secret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello' }),
      }),
      createTestEnv({ routes, telegramChatId: TEST_TELEGRAM_CHAT_ID }),
    );

    expect(calls[0]?.body).toMatchObject({ chat_id: '-100777' });
  });
});
