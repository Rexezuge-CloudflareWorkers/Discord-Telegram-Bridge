/**
 * The repo lint config, assembled from the kit factory.
 *
 * `defineRepoLintConfig` (from `@rexezuge/tooling`) owns the plugin set, the
 * family's layered boundary table and the dynamic-`import()` guard generated
 * from that table. The layers (`bridge-core` and `contracts` are zero-dependency
 * bases; the worker app may import both) come from `.rexezuge.jsonc`, so there
 * is no delta.
 */
import { defineRepoLintConfig } from '@rexezuge/tooling/eslint';

export default defineRepoLintConfig({
  scope: '@discord-telegram-bridge',
  tsconfigRootDir: import.meta.dirname,
});
