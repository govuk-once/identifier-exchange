import { describe, expect, test, vi } from 'vitest';
import { loadConsumers, syncConsumers } from './load-consumers.js';

const consumers = {
  partner: {
    accountId: '210987654321',
    externalId: 'external-id',
    vpcEndpointId: 'vpce-0aaa',
    principals: {
      reader: { arn: 'arn:aws:iam::210987654321:role/reader', endpoints: ['getThing'] },
    },
  },
};
const JSON_VALUE = JSON.stringify(consumers);
const options = { parameterName: '/consumers', operationIds: ['getThing'] };

describe('syncConsumers', () => {
  test('writes the variable to SSM, without its whitespace', () => {
    const write = vi.fn();

    expect(syncConsumers({ ...options, json: JSON.stringify(consumers, null, 2), write })).toBe(
      true,
    );
    expect(write).toHaveBeenCalledExactlyOnceWith('/consumers', JSON_VALUE);
  });

  test.each([undefined, '', ' '])('leaves SSM alone when the variable is %j', (json) => {
    const write = vi.fn();

    expect(syncConsumers({ ...options, json, write })).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  test('{} removes every consumer', () => {
    const write = vi.fn();
    syncConsumers({ ...options, json: '{}', write });

    expect(write).toHaveBeenCalledExactlyOnceWith('/consumers', '{}');
  });

  test('does not write an invalid value', () => {
    const write = vi.fn();

    expect(() => syncConsumers({ ...options, json: '{"partner":{}}', write })).toThrow(
      'Invalid consumers',
    );
    expect(write).not.toHaveBeenCalled();
  });
});

describe('loadConsumers', () => {
  const load = (stored: string | undefined, overrides = {}) => {
    const read = vi.fn(() => stored);
    const result = () =>
      loadConsumers({ ...options, json: undefined, isolated: false, read, ...overrides });
    return { read, result };
  };

  test('reads a shared environment from SSM', () => {
    const { read, result } = load(JSON_VALUE);

    expect(result()).toEqual(consumers);
    expect(read).toHaveBeenCalledExactlyOnceWith('/consumers');
  });

  test('fails if a shared environment has no parameter, rather than removing access', () => {
    expect(load(undefined).result).toThrow('SSM parameter /consumers does not exist');
  });

  test('validates what is stored', () => {
    expect(load('{"partner":{}}').result).toThrow('Invalid consumers');
  });

  test('an isolated deployment has no consumers and does not read SSM', () => {
    const { read, result } = load(JSON_VALUE, { isolated: true });

    expect(result()).toEqual({});
    expect(read).not.toHaveBeenCalled();
  });

  test.each([true, false])('CONSUMERS overrides SSM (isolated: %s)', (isolated) => {
    const { read, result } = load('{}', { json: JSON_VALUE, isolated });

    expect(result()).toEqual(consumers);
    expect(read).not.toHaveBeenCalled();
  });
});
