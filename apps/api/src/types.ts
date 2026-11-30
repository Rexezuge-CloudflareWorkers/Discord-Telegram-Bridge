import type { Container } from '@rexezuge/runtime';
import type { FamilyContext } from '@rexezuge/http/hono';

/**
 * What the bridge adds to the kit's request context.
 *
 * `scope` is the per-request composition root, so a route resolves its services
 * from the scope rather than constructing them.
 */
export interface BridgeVariables {
  scope: Container;
}

/**
 * The context every route handler receives: the platform's `Env` as bindings,
 * and the kit's variables plus the scope.
 */
export type BridgeContext = FamilyContext<Env, BridgeVariables>;
