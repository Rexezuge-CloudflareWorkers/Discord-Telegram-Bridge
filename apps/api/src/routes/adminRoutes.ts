import { NotFoundError } from '@rexezuge/errors';
import type { FamilyMiddleware } from '@rexezuge/http/hono';
import type { BridgeRoute } from '@discord-telegram-bridge/bridge-core';
import { readOptionalBinding } from '../bindings';
import type { RouteEntry } from '../clients/RouteStore';
import { Tokens } from '../composition';
import type { BridgeContext, BridgeVariables } from '../types';

/** A route as the contract validated it. */
export interface RouteInput {
  readonly chatId: string;
  readonly threadId?: number | undefined;
  readonly enabled?: boolean | undefined;
  readonly label?: string | undefined;
}

/**
 * The route table's management API.
 *
 * Which Telegram chat a Discord channel reaches is a mapping an operator
 * changes, not a value a deploy carries, so it is editable at runtime. The
 * surface is behind Cloudflare Access: the alternative — a bearer secret of
 * our own — is one more credential to store, rotate and leak, and the family
 * already has the mechanism.
 *
 * When Access is not configured the routes answer 404 rather than opening up.
 * An endpoint that exists and cannot be authenticated is an endpoint that
 * looks configured and is not.
 */

/**
 * Handle `GET /admin/routes`.
 */
export async function adminRoutesList(c: BridgeContext): Promise<{ routes: RouteEntry[] }> {
  const store = c.get('scope').get(Tokens.RouteStore);
  return { routes: await store.list() };
}

/**
 * Handle `PUT /admin/routes/:key`.
 *
 * The contract has already validated the key and the body.
 */
export async function adminRoutesPut(key: string, input: RouteInput, c: BridgeContext): Promise<{ key: string; route: BridgeRoute }> {
  const route: BridgeRoute = {
    chatId: input.chatId,
    ...(input.threadId !== undefined && { threadId: input.threadId }),
    ...(input.label !== undefined && input.label.length > 0 && { label: input.label }),
    enabled: input.enabled ?? true,
  };
  await c.get('scope').get(Tokens.RouteStore).put(key, route);
  return { key, route };
}

/**
 * Handle `DELETE /admin/routes/:key`.
 */
export async function adminRoutesDelete(key: string, c: BridgeContext): Promise<{ key: string; deleted: boolean }> {
  const deleted = await c.get('scope').get(Tokens.RouteStore).delete(key);
  return { key, deleted };
}

/**
 * Refuse the admin API outright when Cloudflare Access is not configured.
 *
 * Runs before `accessAuth`, which would otherwise answer 401 for a surface
 * that cannot be authenticated at all.
 *
 * @throws NotFoundError when Access is not configured.
 */
export const requireAccessConfigured: FamilyMiddleware<Env, BridgeVariables> = async (c, next) => {
  if (accessSettings(c.env) === null) {
    throw new NotFoundError('The admin API is not configured.');
  }
  await next();
};

/**
 * The Access settings from the bindings, or `null` when either is unset.
 */
export function accessSettings(env: Env): { teamDomain: string; policyAud: string } | null {
  const teamDomain = readOptionalBinding(env, 'CF_ACCESS_TEAM_DOMAIN');
  const policyAud = readOptionalBinding(env, 'CF_ACCESS_AUD');
  return teamDomain === undefined || policyAud === undefined ? null : { teamDomain, policyAud };
}
