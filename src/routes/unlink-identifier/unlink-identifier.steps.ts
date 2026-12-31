import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { When, Then, After, AfterAll } from '@cucumber/cucumber';
import type { LinkWorld } from '../../support/link-world.js';
import { testDb, closeTestDb } from '../../support/db.js';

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
  'I unlink the {string} identifier from the {string} service',
  async function (this: LinkWorld, service: string, linkedService: string) {
    assert.ok(this.linked, 'missing Given: link a new identifier first');
    await this.request('DELETE', `/unlink/${service}/${this.linked.serviceId}/${linkedService}`);
  },
);

When(
  'I unlink an unknown {string} identifier from the {string} service',
  async function (this: LinkWorld, service: string, linkedService: string) {
    await this.request('DELETE', `/unlink/${service}/${randomUUID()}/${linkedService}`);
  },
);

When(
  'I unlink an {string} identifier from the {string} service',
  async function (this: LinkWorld, service: string, linkedService: string) {
    const serviceId = this.linked?.serviceId ?? randomUUID();
    await this.request('DELETE', `/unlink/${service}/${serviceId}/${linkedService}`);
  },
);

When(
  'I unlink {string} identifier from the {string} service using serviceId {string}',
  async function (this: LinkWorld, service: string, linkedService: string, serviceId: string) {
    await this.request('DELETE', `/unlink/${service}/${serviceId}/${linkedService}`);
  },
);

Then('the link no longer exists in the database', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to check');
  const result = await testDb.query(
    'SELECT id FROM linked_identifiers WHERE service_id = $1 AND linked_service_id = $2',
    [this.linked.serviceId, this.linked.linkedServiceId],
  );
  assert.equal(result.rowCount, 0, `expected no rows but found ${String(result.rowCount)}`);
});

Then('the link still exists in the database', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to check');
  const result = await testDb.query(
    'SELECT id FROM linked_identifiers WHERE service_id = $1 AND linked_service_id = $2',
    [this.linked.serviceId, this.linked.linkedServiceId],
  );
  assert.ok(
    result.rowCount && result.rowCount > 0,
    'expected a link row to still be in the database',
  );
});
