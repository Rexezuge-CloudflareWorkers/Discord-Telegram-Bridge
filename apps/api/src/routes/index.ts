import { bridgeContract, WEBHOOK_UPLOAD_MAX_BYTES } from '@discord-telegram-bridge/contracts';
import { accessAuth, createApiApp, registerContract } from '@rexezuge/http/hono';
import type { ApiApp } from '@rexezuge/http/hono';
import { createLogger } from '@rexezuge/runtime';
import { createRequestScope } from '../composition';
import { rateLimitBudget } from '../middleware/rateLimit';
import type { BridgeVariables } from '../types';
import { accessSettings, adminRoutesDelete, adminRoutesList, adminRoutesPut, requireAccessConfigured } from './adminRoutes';
import { healthGet } from './healthGet';
import { interactionsPost } from './interactionsPost';
import { requireWebhookToken, webhookPost } from './webhookPost';

/**
 * The HTTP surface.
 *
 * Four surfaces, each with its own authentication: a liveness probe that
 * needs none, a webhook receiver that needs the token in its path, an
 * interactions endpoint that needs a valid signature, and an admin API that
 * needs Cloudflare Access. All six endpoints are `@rexezuge/contracts`
 * definitions (`packages/contracts`); the interactions handler reads the raw
 * request itself, because the signature covers the raw bytes. The webhook's
 * JSON-or-multipart body is parsed by the kit.
 */

/**
 * Everything else (the interactions JSON, the admin API's JSON) is small.
 */
const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

interface BridgeAppOptions {
  /**
   * Where the raw error of a 5xx goes (the kit's own log line never carries it).
   */
  readonly reportUnhandled?: (error: unknown) => void;
}

/**
 * Build the application.
 *
 * The app is built once per Worker instance; the per-request work — the
 * composition root — happens in a `beforeAuth` hook, where the request's
 * bindings are known.
 */
export function createBridgeApp(options: BridgeAppOptions = {}): ApiApp<Env, BridgeVariables> {
  return createApiApp<Env, BridgeVariables>({
    logger: (env) => createLogger('api', 'Rexezuge-CloudflareWorkers/Discord-Telegram-Bridge', env),
    // The webhook and interactions endpoints are public, and the admin responses are operator data.
    sensitivePaths: ['/admin/'],
    docs: false,
    hardening: {
      // The upload ceiling applies to the webhook receiver only; every other path gets the small default.
      maxBodyBytes: { default: DEFAULT_MAX_BODY_BYTES, paths: [{ match: '/discord/webhooks/*', maxBytes: WEBHOOK_UPLOAD_MAX_BYTES }] },
      // The admin mutation takes JSON only.
      contentType: { paths: ['/admin/*'] },
    },
    rateLimits: [{ path: '*', keyPrefix: 'bridge', windowMs: 60_000, max: (c) => rateLimitBudget(c.env), key: 'ip' }],
    errors: options.reportUnhandled === undefined ? {} : { reportUnhandled: options.reportUnhandled },
    hooks: {
      beforeAuth: [
        async (c, next) => {
          c.set('scope', createRequestScope(c.env));
          await next();
        },
        { path: '/admin/*', handler: requireAccessConfigured },
        {
          path: '/discord/webhooks/:id/:token',
          handler: async (c, next) => {
            requireWebhookToken(c);
            await next();
          },
        },
      ],
    },
    auth: {
      '/admin/*': accessAuth<Env, BridgeVariables>({
        teamDomain: (env) => accessSettings(env)?.teamDomain,
        policyAud: (env) => accessSettings(env)?.policyAud,
        // The operator's address is the identity: there is no account table behind the admin API.
        resolveUserId: (email) => Promise.resolve(email),
      }),
    },
    routes: (app) => {
      registerContract(app, bridgeContract, {
        health: () => healthGet(),
        discordWebhook: ({ params, body }, c) => webhookPost(params, body, c),
        discordInteraction: (_input, c) => interactionsPost(c),
        listRoutes: (_input, c) => adminRoutesList(c),
        putRoute: ({ params, body }, c) => adminRoutesPut(params.key, body, c),
        deleteRoute: ({ params }, c) => adminRoutesDelete(params.key, c),
      });
    },
  });
}
