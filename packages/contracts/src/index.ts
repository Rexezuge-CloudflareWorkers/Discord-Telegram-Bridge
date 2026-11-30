import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

/**
 * The bridge's HTTP surface, as one contract the worker registers.
 *
 * Four surfaces, each with its own credential: a liveness probe (none), a
 * Discord-compatible webhook receiver (the token in its path), the Discord
 * interactions endpoint (an Ed25519 signature over the raw body) and the admin
 * API for the route table (Cloudflare Access).
 *
 * The webhook and interactions endpoints declare no `body`: the signature is
 * computed over the raw bytes and the webhook accepts either JSON or Discord's
 * multipart form, so the handler reads the request itself rather than receiving
 * a parsed body.
 *
 * TODO(sdk): 1.20's `body: { kind: 'multipart' }` needs a fixed set of named file parts and has no JSON alternative; Discord's
 * webhook takes JSON or `payload_json` plus `files[n]` parts with indexed names. A multipart-or-JSON body with a part-name
 * pattern (`files: { match: /^files\[\d+\]$/ }`) would let this endpoint declare its body and drop the hand-written parser.
 */

/**
 * A route key is `channel:<id>` or `webhook:<id>`, the same shape
 * `parseRouteKey` in `bridge-core` accepts.
 */
const ROUTE_KEY_PATTERN = /^(?:channel|webhook):.+$/;

const ROUTE_KEY_MESSAGE = 'A route key is "channel:<id>" or "webhook:<id>".';

const routeKeyParams = z.object({ key: z.string().regex(ROUTE_KEY_PATTERN, ROUTE_KEY_MESSAGE) });

/**
 * A route as an operator writes it. Absent `enabled` means in force.
 */
const routeInput = z.object({
  chatId: z.string({ error: 'A route needs a "chatId".' }).trim().min(1, 'A route needs a "chatId".'),
  threadId: z.number({ error: 'A route\'s "threadId" must be an integer.' }).int('A route\'s "threadId" must be an integer.').optional(),
  enabled: z.boolean({ error: 'A route\'s "enabled" must be a boolean.' }).optional(),
  label: z.string({ error: 'A route\'s "label" must be a string.' }).optional(),
});

const routeOutput = z.object({
  chatId: z.string(),
  threadId: z.number().optional(),
  enabled: z.boolean(),
  label: z.string().optional(),
});

const interactionResponse = z.object({
  type: z.number(),
  data: z.object({ content: z.string() }).optional(),
});

export const bridgeContract = defineContract({
  health: defineEndpoint({
    method: 'GET',
    path: '/health',
    summary: 'Liveness probe',
    tags: ['health'],
    auth: 'public',
    response: z.object({ status: z.literal('ok') }),
  }),
  discordWebhook: defineEndpoint({
    method: 'POST',
    path: '/discord/webhooks/:id/:token',
    summary: 'Receive a Discord-compatible webhook post',
    description:
      "Mirrors Discord's Execute Webhook URL. The body is Discord's: JSON, or the multipart form Discord uses for files. The path token is the credential.",
    tags: ['discord'],
    auth: 'public',
    params: z.object({ id: z.string().min(1), token: z.string().min(1) }),
    response: null,
    errors: { 400: 'The body is not a webhook payload', 401: 'The webhook token is not valid' },
  }),
  discordInteraction: defineEndpoint({
    method: 'POST',
    path: '/discord/interactions',
    summary: 'Discord Interactions Endpoint',
    description: 'Answers a PING or forwards a command to Telegram. Every request must carry a valid Discord signature.',
    tags: ['discord'],
    auth: 'public',
    response: interactionResponse,
    errors: { 400: 'The body is not an interaction', 401: 'The request signature is missing or not valid' },
  }),
  listRoutes: defineEndpoint({
    method: 'GET',
    path: '/admin/routes',
    summary: 'List the route table',
    tags: ['admin'],
    auth: 'access',
    response: z.object({ routes: z.array(z.object({ key: z.string(), route: routeOutput })) }),
    errors: { 404: 'The admin API is not configured' },
  }),
  putRoute: defineEndpoint({
    method: 'PUT',
    path: '/admin/routes/:key',
    summary: 'Create or replace one route',
    tags: ['admin'],
    auth: 'access',
    params: routeKeyParams,
    body: routeInput,
    response: z.object({ key: z.string(), route: routeOutput }),
    errors: { 404: 'The admin API is not configured' },
  }),
  deleteRoute: defineEndpoint({
    method: 'DELETE',
    path: '/admin/routes/:key',
    summary: 'Delete one route',
    tags: ['admin'],
    auth: 'access',
    params: routeKeyParams,
    response: z.object({ key: z.string(), deleted: z.boolean() }),
    errors: { 404: 'The admin API is not configured' },
  }),
});
