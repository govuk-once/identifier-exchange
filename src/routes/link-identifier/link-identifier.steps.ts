import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Given, When } from '@cucumber/cucumber';
import type { ApiWorld } from '../../support/api.steps.js';

/** PUT /link's body: one service's identifier linked to another's. */
interface Link {
  service: string;
  serviceId: string;
  linkedService: string;
  linkedServiceId: string;
}

// Not `link`: Cucumber's World already has a link() for report attachments.
type LinkWorld = ApiWorld & { linked?: Link };

/** Fresh identifiers each time, so a scenario can run again against the same database. */
async function linkNew(world: LinkWorld, service: string, linkedService: string): Promise<void> {
  world.linked = { service, serviceId: randomUUID(), linkedService, linkedServiceId: randomUUID() };
  await world.request('PUT', '/link', world.linked);
}

When(
  'I link a new {string} identifier to a new {string} identifier',
  async function (this: LinkWorld, service: string, linkedService: string) {
    await linkNew(this, service, linkedService);
  },
);

Given(
  'I have linked a new {string} identifier to a new {string} identifier',
  async function (this: LinkWorld, service: string, linkedService: string) {
    await linkNew(this, service, linkedService);
    assert.equal(this.status, 201, `response: ${JSON.stringify(this.body)}`);
  },
);

When('I link them again', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to repeat');
  await this.request('PUT', '/link', this.linked);
});
