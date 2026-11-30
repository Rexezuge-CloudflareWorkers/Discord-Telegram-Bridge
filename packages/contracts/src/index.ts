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
 * The interactions endpoint declares no `body`: the signature is computed over the
 * raw bytes, so its handler reads the request itself rather than receiving a
 * parsed body. The webhook is authenticated by the token in its path, not by a
 * signature over the body, so it declares Discord's JSON-or-multipart body and the
 * kit parses it.
 */

/**
 * Discord's ceiling for an upload, and the body cap the worker applies to the webhook path. It is also the ceiling of one
 * file and of all the files together, so the contract is never looser than the body cap.
 */
export const WEBHOOK_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

/**
 * Discord's Execute Webhook takes at most ten attachments (`files[0]` to `files[9]`).
 */
export const WEBHOOK_MAX_FILES = 10;

/**
 * What a webhook file may be. Discord takes any type; the kit needs a list, so this is the families a chat relay really
 * carries plus the common document and archive types. A wildcard never admits active content (SVG, HTML, `+xml`).
 */
export const WEBHOOK_FILE_MEDIA_TYPES = [
  'image/*',
  'video/*',
  'audio/*',
  'text/*',
  'application/pdf',
  'application/json',
  'application/zip',
  'application/gzip',
  'application/octet-stream',
];

/**
 * The webhook's JSON document, which Discord also sends as the `payload_json` part of a multipart form. Only "an object"
 * is checked here: `parseWebhookPayload` (bridge-core) owns the field-by-field normalisation (`null` as absent,
 * malformed embeds dropped), which is deliberately more forgiving than a strict schema.
 */
const webhookPayload = z.record(z.string(), z.unknown());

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
      "Mirrors Discord's Execute Webhook URL. The body is Discord's: JSON, or the multipart form Discord uses for files (`payload_json` plus up to ten `files[n]` parts). The path token is the credential.",
    tags: ['discord'],
    auth: 'public',
    params: z.object({ id: z.string().min(1), token: z.string().min(1) }),
    body: {
      kind: 'json-or-multipart',
      json: webhookPayload,
      multipart: {
        jsonField: 'payload_json',
        files: {
          attachments: {
            pattern: 'files[n]',
            maxCount: WEBHOOK_MAX_FILES,
            maxBytes: WEBHOOK_UPLOAD_MAX_BYTES,
            maxTotalBytes: WEBHOOK_UPLOAD_MAX_BYTES,
            mediaTypes: [...WEBHOOK_FILE_MEDIA_TYPES],
            optional: true,
          },
        },
      },
    },
    response: null,
    errors: {
      400: 'The body is not a webhook payload',
      401: 'The webhook token is not valid',
      413: 'A file or the files together are over 25 MiB',
      415: 'A file is not an accepted media type',
    },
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
