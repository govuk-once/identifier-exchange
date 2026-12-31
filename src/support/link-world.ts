import type { ApiWorld } from './api.steps.js';

/** Link body shared across route step files that set up or consume a link. */
export interface Link {
  service: string;
  serviceId: string;
  linkedService: string;
  linkedServiceId: string;
}

/** World extended with the most-recently created link. */
export type LinkWorld = ApiWorld & { linked?: Link };
