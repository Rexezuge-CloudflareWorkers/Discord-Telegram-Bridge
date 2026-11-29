import { EnvParser } from '@rexezuge/runtime';

/**
 * The rate limit's budget.
 *
 * The limiter itself is `createApiApp`'s `rateLimits` rule (keyed on the
 * address, before any other work); what stays here is the one fact it cannot
 * derive: how many requests one address may make, and where that is configured.
 */

/**
 * How many requests one address may make per minute, unless configured
 * otherwise.
 *
 * A bridged channel can be busy, and a webhook post is one request per
 * message — so the ceiling is generous by design. It exists to stop a
 * runaway client, not to police normal use.
 */
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 120;

/**
 * The rate limit budget for one request.
 */
export function rateLimitBudget(env: unknown): number {
  return EnvParser.nonNegativeInt(env, 'RATE_LIMIT_PER_MINUTE', String(DEFAULT_RATE_LIMIT_PER_MINUTE));
}
