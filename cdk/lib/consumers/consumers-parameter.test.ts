import { describe, expect, test, vi } from 'vitest';
import {
  type AwsCli,
  readConsumersParameter,
  writeConsumersParameter,
} from './consumers-parameter.js';

const fails =
  (message: string): AwsCli =>
  () => {
    throw new Error(message);
  };

describe('consumers parameter', () => {
  test('reads the value', () => {
    const aws = () => JSON.stringify({ Parameter: { Value: '{"a":1}' } });

    expect(readConsumersParameter('/consumers', aws)).toBe('{"a":1}');
  });

  test('is undefined if it does not exist', () => {
    const aws = fails('An error occurred (ParameterNotFound) when calling GetParameter');

    expect(readConsumersParameter('/consumers', aws)).toBeUndefined();
  });

  test('other read failures are not mistaken for a missing parameter', () => {
    const aws = fails('An error occurred (AccessDeniedException) when calling GetParameter');

    expect(() => readConsumersParameter('/consumers', aws)).toThrow('AccessDeniedException');
  });

  test('overwrites the value', () => {
    const aws = vi.fn<AwsCli>(() => '');
    writeConsumersParameter('/consumers', '{}', aws);

    const args = aws.mock.calls[0]![0];
    expect(args.slice(0, 2)).toEqual(['ssm', 'put-parameter']);
    expect(args).toEqual(
      expect.arrayContaining(['--name', '/consumers', '--value', '{}', '--overwrite']),
    );
  });
});
