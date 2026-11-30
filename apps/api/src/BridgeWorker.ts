import { AbstractEntrypointWorker } from '@rexezuge/runtime';
import { createBridgeApp } from './routes';

/**
 * The message a 5xx is reported under.
 */
const UNHANDLED_MESSAGE = 'Unhandled error while serving a bridge request:';

/**
 * The Worker's entrypoint.
 *
 * The app answers its own errors through the kit's boundary; the base class is
 * the backstop for what escapes it, which is a genuine defect rather than a
 * rejected request. The base `reportUnhandled` redacts the error before it is
 * logged: a message from an upstream service can carry a token.
 */
class BridgeWorker extends AbstractEntrypointWorker {
  private readonly app = createBridgeApp({ reportUnhandled: (error) => this.reportUnhandled(UNHANDLED_MESSAGE, error) });

  protected onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return Promise.resolve(this.app.fetch(request, env, ctx));
  }

  protected onScheduled(): Promise<void> {
    // This worker declares no cron triggers; the platform never dispatches here.
    return Promise.resolve();
  }
}

export { BridgeWorker };
