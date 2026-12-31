import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { When } from '@cucumber/cucumber';
import type { ApiWorld } from '../../support/api.steps.js';
import type { LinkWorld } from '../../support/link-world.js';

When(
  'I exchange the {string} identifier for its {string} identifier',
  async function (this: LinkWorld, service: string, linkedService: string) {
    assert.ok(this.linked, 'missing Given: link a new identifier first');
    await this.request('GET', `/exchange/${service}/${this.linked.serviceId}/${linkedService}`);
  },
);

When(
  'I exchange an unknown {string} identifier for its {string} identifier',
  async function (this: ApiWorld, service: string, linkedService: string) {
    await this.request('GET', `/exchange/${service}/${randomUUID()}/${linkedService}`);
  },
);

When(
  'I exchange {string} for its {string} identifier using serviceId {string}',
  async function (this: ApiWorld, service: string, linkedService: string, serviceId: string) {
    await this.request('GET', `/exchange/${service}/${serviceId}/${linkedService}`);
  },
);
