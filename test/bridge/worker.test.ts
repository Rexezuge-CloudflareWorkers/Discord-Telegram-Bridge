import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '@discord-telegram-bridge/api';
import { createTestEnv, stubTelegramFetch, TEST_WEBHOOK_TOKEN } from './support';
import { resetAllForTests } from '@rexezuge/testing';

/**
 * The Worker's entrypoint.
 *
 * The default export is what Cloudflare loads, so the suite drives it exactly
 * as the platform would: a request, the bindings, and an execution context.
 */
describe('the worker', () => {
  beforeEach(() => {
    resetAllForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('serves a request', async () => {
    stubTelegramFetch();
    const response = await worker.fetch(new Request('https://bridge.test/health'), createTestEnv(), {
      waitUntil: () => {},
      passThroughOnException: () => {},
    });
    expect(response.status).toBe(200);
  });

  it('answers a request with no route with the family envelope', async () => {
    stubTelegramFetch();
    const response = await worker.fetch(new Request('https://bridge.test/nope'), createTestEnv(), {
      waitUntil: () => {},
      passThroughOnException: () => {},
    });
    expect(response.status).toBe(404);
  });

  it('answers a masked 500 and reports the redacted cause when a service fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', () => Promise.reject(new Error('boom bot123:SECRET')));
    const response = await worker.fetch(
      new Request(`https://bridge.test/discord/webhooks/123/${TEST_WEBHOOK_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: 'hello' }),
      }),
      createTestEnv(),
      { waitUntil: () => {}, passThroughOnException: () => {} },
    );
    expect(response.status).toBe(500);
    const reported = JSON.stringify(consoleError.mock.calls);
    expect(reported).toContain('Unhandled error while serving a bridge request:');
    expect(reported).not.toContain('SECRET');
    consoleError.mockRestore();
  });

  it('does nothing on the scheduled path', async () => {
    stubTelegramFetch();
    await expect(
      worker.scheduled({ cron: '* * * * *', scheduledTime: 0, noRetry: () => {} }, createTestEnv(), {
        waitUntil: () => {},
        passThroughOnException: () => {},
      }),
    ).resolves.toBeUndefined();
  });
});
