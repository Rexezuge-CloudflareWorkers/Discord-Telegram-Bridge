import { defineUnitVitestConfig } from '@rexezuge/tooling/vitest';

/**
 * The unit suite: resolver and coverage floors.
 *
 * The alias table, the `cloudflare:*` mocks and the inlining that keeps
 * `@rexezuge/*` inside Vite's pipeline all come from the kit factory, derived
 * from the manifest's layers (`bridge-core`, `contracts`, `api`). The coverage
 * floor is the manifest's `quality.coverage`: a first measurement to be
 * ratcheted up, where the response to a drop is a test, not a lowered number.
 */
export default defineUnitVitestConfig({
  scope: '@discord-telegram-bridge',
  root: new URL('.', import.meta.url).href,
  coverageInclude: ['apps/api/src/**/*.ts', 'packages/**/src/**/*.ts'],
});
