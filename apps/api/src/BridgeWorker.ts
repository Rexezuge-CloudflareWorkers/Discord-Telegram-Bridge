import { ErrorSanitizationUtil } from '@rexezuge/shared';
import { AbstractEntrypointWorker, createLogger } from '@rexezuge/runtime';
import { createBridgeApp } from './routes';

/**
 * The repository the logger names.
 */
const REPOSITORY = 'Rexezuge-CloudflareWorkers/Discord-Telegram-Bridge';

/**
 * The message a 5xx is reported under.
 */
const UNHANDLED_MESSAGE = 'Unhandled error while serving a bridge request:';

/**
 * The Worker's entrypoint.
 *
 * The app answers its own errors through the kit's boundary; the base class is
 * the backstop for what escapes it, which is a genuine defect rather than a
 * rejected request.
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

  /**
   * Log an escaped error.
   *
   * The message is a fixed string and the error goes through the kit's
   * redactor: a message from an upstream service can carry a token, and a
   * log line is a place a token ends up forever.
   */
  protected reportUnhandled(message: string, error: unknown): void {
    // TODO(sdk): the base `reportUnhandled` logs the raw error (`console.error(message, error)`); it should redact by default.
    createLogger('api', REPOSITORY).error(message, ErrorSanitizationUtil.sanitizeErrorForLogging(error));
  }
}

export { BridgeWorker };
