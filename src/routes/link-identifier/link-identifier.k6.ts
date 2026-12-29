import { check } from 'k6';
import http from 'k6/http';
import { json, url } from '../../support/k6.js';

// The shared load and thresholds (src/support/k6.ts).
export { options } from '../../support/k6.js';

/** Each iteration links two new identifiers, as a service would on first contact. */
export default function (): void {
  const link = {
    service: 'app',
    serviceId: crypto.randomUUID(),
    linkedService: 'wallet',
    linkedServiceId: crypto.randomUUID(),
  };
  const response = http.put(url('/link'), JSON.stringify(link), json);
  check(response, { 'link created': (r) => r.status === 201 });
}
