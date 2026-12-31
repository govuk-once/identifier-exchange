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

When('I purge the {string} domain identifier', async function (this: LinkWorld, domain: string) {
  assert.ok(this.linked, 'missing Given: link a new identifier first');
  await this.request('DELETE', `/purge/${domain}/${this.linked.serviceId}`);
});

When(
  'I purge an unknown {string} domain identifier',
  async function (this: LinkWorld, domain: string) {
    await this.request('DELETE', `/purge/${domain}/${randomUUID()}`);
  },
);

When(
  'I purge the {string} domain with domainId {string}',
  async function (this: LinkWorld, domain: string, domainId: string) {
    await this.request('DELETE', `/purge/${domain}/${domainId}`);
  },
);

Then('the group no longer exists in the database', async function (this: LinkWorld) {
  assert.ok(this.linked, 'no link to check');
  const result = await testDb.query(
    'SELECT id FROM linked_identifiers WHERE service_id = $1 OR linked_service_id = $1',
    [this.linked.serviceId],
  );
  assert.equal(result.rowCount, 0, `expected no rows but found ${String(result.rowCount)}`);
});
