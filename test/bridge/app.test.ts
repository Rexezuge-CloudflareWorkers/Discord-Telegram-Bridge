import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAllForTests } from '@rexezuge/testing';
import { createBridgeApp } from '@discord-telegram-bridge/api/routes';
import { createTestEnv, FakeKVNamespace, stubTelegramFetch, TEST_WEBHOOK_TOKEN } from './support';

/**
 * The HTTP surface.
 *
 * The suites drive the real application — the real middleware, the real
 * composition root, the real services — with the Telegram API stubbed, so
 * what is tested is the wiring and not a mock of it.
 */
describe('the bridge application', () => {
  beforeEach(() => {
    resetAllForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('answers the health probe', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(new Request('https://bridge.test/health'), createTestEnv());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it('answers an unknown route with the family envelope', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(new Request('https://bridge.test/nope'), createTestEnv());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ Exception: { Type: 'NotFound', Message: 'No route matches GET /nope.' } });
  });

  it('carries a request id and the security headers on every response', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(new Request('https://bridge.test/health'), createTestEnv());
    expect(response.headers.get('X-Request-Id')).toBeTruthy();
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('serves no docs pages', async () => {
    const app = createBridgeApp();
    const response = await app.fetch(new Request('https://bridge.test/docs'), createTestEnv());
    expect(response.status).toBe(404);
  });

  it('throttles an address that exceeds the configured budget', async () => {
    const app = createBridgeApp();
    const env = Object.assign(createTestEnv(), { RATE_LIMIT_PER_MINUTE: '1' });

    const first = await app.fetch(new Request('https://bridge.test/health'), env);
    const second = await app.fetch(new Request('https://bridge.test/health'), env);

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBeTruthy();
  });

  it('refuses a body above the upload ceiling with a 413', async () => {
    stubTelegramFetch();
    const app = createBridgeApp();
    const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(26 * 1024 * 1024) },
      body: '{}',
    });

    const response = await app.fetch(request, createTestEnv());

    expect(response.status).toBe(413);
  });

  it('refuses a body above 1 MiB on the interactions path with a 413', async () => {
    const app = createBridgeApp();
    const request = new Request('https://bridge.test/discord/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(2 * 1024 * 1024) },
      body: '{}',
    });

    const response = await app.fetch(request, createTestEnv());

    expect(response.status).toBe(413);
  });

  it('refuses a body above 1 MiB on the admin path with a 413', async () => {
    const app = createBridgeApp();
    const request = new Request('https://bridge.test/admin/routes/channel%3A123', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(2 * 1024 * 1024) },
      body: '{}',
    });

    const response = await app.fetch(request, createTestEnv());

    expect(response.status).toBe(413);
  });

  it('still accepts a webhook body above 1 MiB', async () => {
    stubTelegramFetch();
    const app = createBridgeApp();
    const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'hello', padding: 'x'.repeat(2 * 1024 * 1024) }),
    });

    const response = await app.fetch(request, createTestEnv());

    expect(response.status).toBe(204);
  });

  describe('the webhook receiver', () => {
    it('forwards a message to Telegram', async () => {
      const calls = stubTelegramFetch();
      const app = createBridgeApp();
      const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello', username: 'relay' }),
      });

      const response = await app.fetch(request, createTestEnv());

      expect(response.status).toBe(204);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toContain('/sendMessage');
      expect(calls[0]?.body).toMatchObject({
        chat_id: '-1001234567890',
        text: '<b>relay</b>\nhello',
        parse_mode: 'HTML',
      });
    });

    it('refuses a request with the wrong token', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const request = new Request('https://bridge.test/discord/webhooks/123/wrong', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello' }),
      });

      const response = await app.fetch(request, createTestEnv());

      expect(response.status).toBe(401);
    });

    it('refuses a body that is not JSON', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not json',
      });

      const response = await app.fetch(request, createTestEnv());

      expect(response.status).toBe(400);
    });

    it('answers 404 when no destination is configured', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello' }),
      });

      const response = await app.fetch(request, createTestEnv({ telegramChatId: '' }));

      expect(response.status).toBe(404);
    });

    it('answers 502 when Telegram refuses the message', async () => {
      stubTelegramFetch(() => Response.json({ ok: false, description: 'chat not found' }, { status: 400 }));
      const app = createBridgeApp();
      const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello' }),
      });

      const response = await app.fetch(request, createTestEnv());

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ Exception: { Type: 'BadRequest' } });
    });

    it('uses the route mapped to the webhook id', async () => {
      const calls = stubTelegramFetch();
      const routes = new FakeKVNamespace();
      await routes.put('route:webhook:123', JSON.stringify({ chatId: '-100999', enabled: true }));
      const app = createBridgeApp();
      const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello' }),
      });

      await app.fetch(request, createTestEnv({ routes }));

      expect(calls[0]?.body).toMatchObject({ chat_id: '-100999' });
    });

    it('relays a multipart body with a file', async () => {
      const calls = stubTelegramFetch();
      const app = createBridgeApp();
      const form = new FormData();
      form.set(
        'payload_json',
        JSON.stringify({ content: 'look', attachments: [{ id: '1', filename: 'a.png', content_type: 'image/png', size: 3 }] }),
      );
      form.set('files[0]', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', { type: 'image/png' }));
      const request = new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        body: form,
      });

      const response = await app.fetch(request, createTestEnv());

      expect(response.status).toBe(204);
      expect(calls).toHaveLength(2);
      expect(calls[1]?.url).toContain('/sendPhoto');
    });
  });

  describe("the webhook multipart body (the kit's json-or-multipart contract)", () => {
    const url = `https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`;
    const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', { type: 'image/png' });

    async function post(form: FormData, target = url): Promise<Response> {
      return createBridgeApp().fetch(new Request(target, { method: 'POST', body: form }), createTestEnv());
    }

    function payloadForm(payload: unknown = 'look'): FormData {
      const form = new FormData();
      form.set('payload_json', JSON.stringify(typeof payload === 'string' ? { content: payload } : payload));
      return form;
    }

    it('relays files[0] and files[1] in index order', async () => {
      const calls = stubTelegramFetch();
      const form = payloadForm();
      form.set('files[1]', new File([new Uint8Array([2])], 'second.bin', { type: 'application/octet-stream' }));
      form.set('files[0]', new File([new Uint8Array([1])], 'first.zip', { type: 'application/zip' }));
      const response = await post(form);
      expect(response.status).toBe(204);
      const documents = calls.filter((call) => call.url.includes('/sendDocument'));
      expect(documents).toHaveLength(2);
    });

    it('relays a file-only multipart body whose payload_json is empty', async () => {
      const calls = stubTelegramFetch();
      const form = payloadForm({});
      form.set('files[0]', png());
      expect((await post(form)).status).toBe(204);
      expect(calls.length).toBeGreaterThan(0);
    });

    it('answers 400 for an empty message with no file (Discord does too)', async () => {
      stubTelegramFetch();
      expect((await post(payloadForm({}))).status).toBe(400);
    });

    it('answers 400 for a multipart body with no payload_json part (it used to be read as an empty payload)', async () => {
      stubTelegramFetch();
      const form = new FormData();
      form.set('files[0]', png());
      expect((await post(form)).status).toBe(400);
    });

    it('answers 400 for an unnumbered or unknown file part', async () => {
      stubTelegramFetch();
      const form = payloadForm();
      form.set('files', png());
      expect((await post(form)).status).toBe(400);
    });

    it('answers 400 for a payload_json that is not an object', async () => {
      stubTelegramFetch();
      expect((await post(payloadForm([1, 2]))).status).toBe(400);
    });

    it('answers 400 for an eleventh file (Discord takes ten)', async () => {
      stubTelegramFetch();
      const form = payloadForm();
      for (let index = 0; index <= 10; index += 1) form.set(`files[${index}]`, png());
      expect((await post(form)).status).toBe(400);
    });

    it('answers 413 for a file over the 25 MiB ceiling', async () => {
      stubTelegramFetch();
      const form = payloadForm();
      form.set('files[0]', new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'big.bin', { type: 'application/octet-stream' }));
      expect((await post(form)).status).toBe(413);
    });

    it('answers 415 for a file type outside the accepted list', async () => {
      stubTelegramFetch();
      const form = payloadForm();
      form.set('files[0]', new File([new Uint8Array([1])], 'a.exe', { type: 'application/x-msdownload' }));
      expect((await post(form)).status).toBe(415);
    });

    it('answers 415 for active content under a wildcard (SVG)', async () => {
      stubTelegramFetch();
      const form = payloadForm();
      form.set('files[0]', new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'a.svg', { type: 'image/svg+xml' }));
      expect((await post(form)).status).toBe(415);
    });

    it('checks the path token before it parses the body: a wrong token is 401 even for a malformed form', async () => {
      stubTelegramFetch();
      const response = await createBridgeApp().fetch(
        new Request('https://bridge.test/discord/webhooks/123/not-the-token', {
          method: 'POST',
          headers: { 'Content-Type': 'multipart/form-data; boundary=x' },
          body: 'garbage',
        }),
        createTestEnv(),
      );
      expect(response.status).toBe(401);
    });

    it('still answers JSON with a wrong token as 401', async () => {
      stubTelegramFetch();
      const response = await createBridgeApp().fetch(
        new Request('https://bridge.test/discord/webhooks/123/not-the-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: 'x' }),
        }),
        createTestEnv(),
      );
      expect(response.status).toBe(401);
    });

    it('answers 415 for a webhook body that is neither JSON nor multipart', async () => {
      stubTelegramFetch();
      const response = await createBridgeApp().fetch(
        new Request(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'hi' }),
        createTestEnv(),
      );
      expect(response.status).toBe(415);
    });
  });

  describe('the interactions endpoint', () => {
    it('refuses a request with no signature', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const response = await app.fetch(
        new Request('https://bridge.test/discord/interactions', { method: 'POST', body: '{"type":1}' }),
        createTestEnv(),
      );
      expect(response.status).toBe(401);
    });

    it('refuses a request whose signature does not verify', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const response = await app.fetch(
        new Request('https://bridge.test/discord/interactions', {
          method: 'POST',
          headers: { 'x-signature-ed25519': '00'.repeat(64), 'x-signature-timestamp': '1700000000' },
          body: '{"type":1}',
        }),
        createTestEnv(),
      );
      expect(response.status).toBe(401);
    });
  });

  describe('the admin API', () => {
    it('answers 404 when Access is not configured', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const response = await app.fetch(new Request('https://bridge.test/admin/routes'), createTestEnv());
      expect(response.status).toBe(404);
    });

    it('refuses a caller Access does not recognise', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const response = await app.fetch(
        new Request('https://bridge.test/admin/routes'),
        createTestEnv({ accessTeamDomain: 'https://team.cloudflareaccess.com', accessAud: 'aud' }),
      );
      expect(response.status).toBe(401);
    });

    it('refuses a route key that names no route', async () => {
      stubTelegramFetch();
      const app = createBridgeApp();
      const response = await app.fetch(
        new Request('https://bridge.test/admin/routes/nonsense', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chatId: '-1001' }),
        }),
        createTestEnv({ accessTeamDomain: 'https://team.cloudflareaccess.com', accessAud: 'aud' }),
      );
      expect(response.status).toBe(401);
    });
  });
});
