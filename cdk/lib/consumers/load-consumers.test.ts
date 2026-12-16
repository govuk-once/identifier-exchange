import * as cdk from 'aws-cdk-lib';
import { GDSEnv } from '@govuk-connect/dev';
import { describe, expect, test, vi } from 'vitest';
import { type AppContext, ContextHelper } from '../utils/context-helper.js';
import { allowsAccountPrincipals, loadConsumers, syncConsumers } from './load-consumers.js';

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
const withRoot = {
  partner: {
    ...consumers.partner,
    principals: { reader: { arn: 'arn:aws:iam::210987654321:root', endpoints: ['getThing'] } },
  },
};

describe('allowsAccountPrincipals', () => {
  test.each([
    [GDSEnv.DEVELOPMENT, true],
    [GDSEnv.PRODUCTION, false],
    ['staging', false],
    ['testing', false],
  ])('%s: %s', (environment, expected) => {
    expect(allowsAccountPrincipals(environment)).toBe(expected);
  });
});
const OPERATION_IDS = ['getThing'];

describe('syncConsumers', () => {
  const sync = (json: string) => {
    const write = vi.fn();
    const run = () =>
      syncConsumers({ json, parameterName: '/consumers', operationIds: OPERATION_IDS, write });
    return { write, run };
  };

  test('writes the variable to SSM, without its whitespace', () => {
    const { write, run } = sync(JSON.stringify(consumers, null, 2));
    run();

    expect(write).toHaveBeenCalledExactlyOnceWith('/consumers', JSON_VALUE);
  });

  test('{} removes every consumer', () => {
    const { write, run } = sync('{}');
    run();

    expect(write).toHaveBeenCalledExactlyOnceWith('/consumers', '{}');
  });

  test('allows account principals only when told to', () => {
    const json = JSON.stringify(withRoot);

    expect(sync(json).run).toThrow('must be the ARN of a specific IAM role or user');
    const write = vi.fn();
    syncConsumers({
      json,
      parameterName: '/consumers',
      operationIds: OPERATION_IDS,
      allowAccountPrincipals: true,
      write,
    });
    expect(write).toHaveBeenCalledExactlyOnceWith('/consumers', json);
  });

  test.each(['{"partner":{}}', ' '])('does not write an invalid value: %j', (json) => {
    const { write, run } = sync(json);

    expect(run).toThrow('Invalid consumers');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('loadConsumers', () => {
  const load = (stored: string | undefined, context: Partial<AppContext> = {}) => {
    const app = new cdk.App();
    ContextHelper.setAll(app, {
      environment: GDSEnv.DEVELOPMENT,
      appName: 'identifier-exchange',
      ...context,
    });
    const read = vi.fn(() => stored);
    return { read, result: () => loadConsumers(app, OPERATION_IDS, read) };
  };

  test('reads a shared environment from SSM', () => {
    const { read, result } = load(JSON_VALUE);

    expect(result()).toEqual(consumers);
    expect(read).toHaveBeenCalledExactlyOnceWith('/development-identifier-exchange/consumers');
  });

  test('fails if a shared environment has no parameter, rather than removing access', () => {
    expect(load(undefined).result).toThrow(
      'SSM parameter /development-identifier-exchange/consumers does not exist',
    );
  });

  test('validates what is stored', () => {
    expect(load('{"partner":{}}').result).toThrow('Invalid consumers');
  });

  test('an isolated deployment has no consumers and does not read SSM', () => {
    const { read, result } = load(JSON_VALUE, { developerId: 'pr-123' });

    expect(result()).toEqual({});
    expect(read).not.toHaveBeenCalled();
  });

  test.each([undefined, 'pr-123'])('context overrides SSM (developerId: %s)', (developerId) => {
    const { read, result } = load('{}', { consumers: JSON_VALUE, developerId });

    expect(result()).toEqual(consumers);
    expect(read).not.toHaveBeenCalled();
  });

  test('development accepts an account root principal', () => {
    expect(load(JSON.stringify(withRoot)).result()).toEqual(withRoot);
  });

  test('production rejects an account root principal, even if SSM holds one', () => {
    const { result } = load(JSON.stringify(withRoot), { environment: GDSEnv.PRODUCTION });

    expect(result).toThrow('must be the ARN of a specific IAM role or user');
  });

  test('validates context, including an empty value', () => {
    expect(load(JSON_VALUE, { consumers: '' }).result).toThrow('Invalid consumers');
  });
});
