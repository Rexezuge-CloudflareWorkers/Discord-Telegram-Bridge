import { BadRequestError, UnauthorizedError } from '@rexezuge/errors';
import { timingSafeEqualStrings } from '@rexezuge/shared';
import { parseWebhookPayload, routeKey } from '@discord-telegram-bridge/bridge-core';
import type { DiscordMessageModel, DiscordWebhookPayload } from '@discord-telegram-bridge/bridge-core';
import { Tokens } from '../composition';
import type { BridgeContext } from '../types';

/**
 * The Discord-compatible webhook receiver.
 *
 * The route mirrors Discord's own Execute Webhook URL — `/api/webhooks/{id}/{token}`
 * — so a tool that knows how to post to a Discord webhook can post to this
 * bridge by swapping the host. The body is Discord's: `content`, `username`,
 * `embeds`, and either JSON or the multipart form Discord uses for files, both
 * parsed by the kit from the contract's `json-or-multipart` body.
 *
 * The path token is the credential. It is compared in constant time, because
 * the caller is remote and a comparison that returns early is an oracle.
 */

/**
 * Refuse a webhook whose path token is wrong, before the kit reads its body.
 *
 * The contract's body is parsed (and buffered, up to 25 MiB) before the handler runs, so the credential check is a
 * `beforeAuth` hook on the path: an unauthenticated caller never gets a multipart form parsed.
 */
export function requireWebhookToken(c: BridgeContext): void {
  const env = c.get('scope').get(Tokens.Env);
  if (!timingSafeEqualStrings(c.req.param('token') ?? '', env.DISCORD_WEBHOOK_TOKEN)) {
    throw new UnauthorizedError('The webhook token is not valid.');
  }
}

/**
 * Handle `POST /discord/webhooks/:id/:token`.
 *
 * The token was already checked by `requireWebhookToken`; it is checked again here so the handler stays safe if it is
 * ever registered without the hook.
 */
export async function webhookPost(
  params: { id: string; token: string },
  body: { json: unknown; files: { attachments: File[] | undefined } },
  c: BridgeContext,
): Promise<null> {
  const scope = c.get('scope');
  const env = scope.get(Tokens.Env);

  const { id, token } = params;
  if (!timingSafeEqualStrings(token, env.DISCORD_WEBHOOK_TOKEN)) {
    throw new UnauthorizedError('The webhook token is not valid.');
  }

  // The kit has already enforced the media types, counts and sizes; `files[n]` arrive in index order, which is the
  // order Discord's `attachments` array refers to.
  const payload = parseWebhookPayload(body.json);
  const files = body.files.attachments ?? [];
  // The kit's validator reads a JSON body it cannot parse as `{}`, which would answer 204 for garbage. Discord itself
  // answers 400 to a message with nothing in it, so an empty one is a 400 here too (and that covers the garbage case).
  if (isEmptyMessage(payload, files)) {
    throw new BadRequestError('The webhook body has nothing to send: it needs content, embeds, attachments or a file.');
  }
  const model: DiscordMessageModel = {
    ...(payload.username !== undefined && { author: payload.username }),
    ...(payload.content !== undefined && { content: payload.content }),
    ...(payload.embeds !== undefined && { embeds: payload.embeds }),
    ...(payload.attachments !== undefined && { attachments: payload.attachments }),
  };

  const bridge = scope.get(Tokens.BridgeService);
  await bridge.forward(model, [routeKey('webhook', id), routeKey('channel', id)], files);

  // Discord answers a webhook with 204 and no body, and a caller that expects
  // that gets it: the contract's `response: null`.
  return null;
}

/**
 * Whether a message carries nothing to relay: no text, no embed, no attachment metadata and no file.
 */
function isEmptyMessage(payload: DiscordWebhookPayload, files: readonly File[]): boolean {
  return (
    files.length === 0 &&
    (payload.content === undefined || payload.content.length === 0) &&
    (payload.embeds === undefined || payload.embeds.length === 0) &&
    (payload.attachments === undefined || payload.attachments.length === 0)
  );
}
