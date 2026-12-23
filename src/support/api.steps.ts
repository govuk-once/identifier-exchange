import assert from 'node:assert/strict';
import { setWorldConstructor, Then, World } from '@cucumber/cucumber';

/**
 * Shared by every feature: requests to the API under test, and the last response.
 * `dev cucumber` (`pnpm cucumber:local`) sets BASE_URL - the local API from
 * `pnpm sam:build` unless you point it elsewhere.
 *
 * A route's own steps sit beside it, e.g.
 * routes/link-identifier/link-identifier.steps.ts, and keep their step text
 * specific to the route: every *.steps.ts is loaded for every feature.
 */
export class ApiWorld extends World {
  status = 0;
  body: unknown;

  async request(method: string, path: string, body?: unknown): Promise<void> {
    const response = await fetch(
      new URL(path, process.env['BASE_URL'] ?? 'http://127.0.0.1:3000'),
      {
        method,
        ...(body !== undefined && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      },
    );
    this.status = response.status;
    const text = await response.text();
    this.body = text === '' ? undefined : (JSON.parse(text) as unknown);
  }
}

setWorldConstructor(ApiWorld);

Then('the response status is {int}', function (this: ApiWorld, status: number) {
  assert.equal(this.status, status, `response: ${JSON.stringify(this.body)}`);
});
