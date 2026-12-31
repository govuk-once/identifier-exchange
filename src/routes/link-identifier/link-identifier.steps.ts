import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Given, When, Then, After, AfterAll } from '@cucumber/cucumber';
import type { LinkWorld } from '../../support/link-world.js';
import { testDb, closeTestDb } from '../../support/db.js';

/** Fresh identifiers each time, so a scenario can run again against the same database. */
async function linkNew(world: LinkWorld, service: string, linkedService: string): Promise<void> {
  world.linked = { service, serviceId: randomUUID(), linkedService, linkedServiceId: randomUUID() };
  await world.request('PUT', '/link', world.linked);
}

After(async function (this: LinkWorld) {
  if (this.linked) {
    await testDb
      .query('DELETE FROM linked_identifiers WHERE service_id = $1 OR linked_service_id = $1', [
        this.linked.serviceId,
      ])
      .catch(() => undefined);
  }
});

AfterAll(async () => {
  await closeTestDb();
});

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

When('I attempt to link with an empty serviceId', async function (this: LinkWorld) {
  this.linked = {
    service: 'app',
    serviceId: '',
    linkedService: 'wallet',
    linkedServiceId: randomUUID(),
  };
  await this.request('PUT', '/link', this.linked);
});

When(
  'I attempt to link to the reserved {string} service',
  async function (this: LinkWorld, reserved: string) {
    this.linked = {
      service: 'app',
      serviceId: randomUUID(),
      linkedService: reserved,
      linkedServiceId: randomUUID(),
    };
    await this.request('PUT', '/link', this.linked);
  },
);

When('I attempt to link with a TTL in the past', async function (this: LinkWorld) {
  this.linked = {
    service: 'app',
    serviceId: randomUUID(),
    linkedService: 'wallet',
    linkedServiceId: randomUUID(),
  };
  await this.request('PUT', '/link', { ...this.linked, ttl: '2020-01-01T00:00:00.000Z' });
});

Then('the link exists in the database', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to check');
  const result = await testDb.query(
    'SELECT id FROM linked_identifiers WHERE service_id = $1 AND linked_service_id = $2',
    [this.linked.serviceId, this.linked.linkedServiceId],
  );
  assert.ok(result.rowCount && result.rowCount > 0, 'expected a link row in the database');
});

Then('no link was written to the database for the last attempt', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to check');
  const result = await testDb.query('SELECT id FROM linked_identifiers WHERE service_id = $1', [
    this.linked.serviceId,
  ]);
  assert.equal(result.rowCount, 0, `expected no rows but found ${String(result.rowCount)}`);
});

Then('exactly one link row exists in the database for that pair', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to check');
  const result = await testDb.query(
    `SELECT id FROM linked_identifiers
     WHERE service_id = $1 AND linked_service_id = $2
        OR service_id = $2 AND linked_service_id = $1`,
    [this.linked.serviceId, this.linked.linkedServiceId],
  );
  assert.equal(result.rowCount, 1, `expected exactly 1 row but found ${String(result.rowCount)}`);
});
