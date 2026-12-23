import { baseUrl, devK6Options } from '@govuk-connect/dev/k6';

/**
 * Shared by every *.k6.ts load test (not one itself: `dev k6` runs only files
 * named *.k6.ts). `pnpm k6:local` runs them against BASE_URL - the local API from
 * `pnpm sam:build` unless you point it elsewhere.
 *
 * The dev package's thresholds - errors under 1%, p95 under 500ms - plus this
 * package's default load. A script re-exports `options`, or extends it:
 *   export const options = devK6Options({ ...loadOptions, vus: 20 });
 */
export const loadOptions = { vus: 5, duration: '10s' };
export const options = devK6Options(loadOptions);

/** A URL on the API under test. */
export const url = (path: string): string => `${baseUrl()}${path}`;

/** Params for a JSON request body. */
export const json = { headers: { 'content-type': 'application/json' } };
