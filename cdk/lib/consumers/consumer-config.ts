import * as z from 'zod';

// Used in resource names.
const NAME = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/;
const ACCOUNT_ID = /^\d{12}$/;
const EXTERNAL_ID = /^[\w+=,.@:/-]{2,1224}$/;
const VPC_ENDPOINT_ID = /^vpce-[0-9a-f]+$/;
/** No wildcards and no `:root`: only specific principals are trusted. */
const PRINCIPAL_ARN = /^arn:aws:iam::(\d{12}):(?:role|user)\/[\w+=,.@/-]+$/;

export interface Consumer {
  /** The consumer's AWS account. */
  accountId: string;
  /** Required of the consumer when it assumes a role. */
  externalId: string;
  /** The consumer's execute-api interface endpoint, allowed to reach the private API. */
  vpcEndpointId: string;
  principals: Readonly<
    Record<
      string,
      {
        /**
         * The IAM role or user in the consumer's account. It must exist when
         * the stack is deployed: AWS rejects policies naming one that does not.
         */
        arn: string;
        /** Route operationIds it may call. */
        endpoints: readonly string[];
      }
    >
  >;
}

/** Keyed by consumer name. */
export type Consumers = Readonly<Record<string, Consumer>>;

const name = z.string().regex(NAME, 'must be lower-case letters, digits and hyphens');

const consumersSchema = (operationIds: readonly string[]) => {
  const principal = z.strictObject({
    arn: z.string().regex(PRINCIPAL_ARN, 'must be the ARN of a specific IAM role or user'),
    endpoints: z
      .array(
        z
          .string()
          .refine((endpoint) => operationIds.includes(endpoint), 'must be a route operationId'),
      )
      .min(1, 'must list at least one endpoint'),
  });
  const consumer = z
    .strictObject({
      accountId: z.string().regex(ACCOUNT_ID, 'must be a 12-digit AWS account ID'),
      externalId: z.string().regex(EXTERNAL_ID, 'must be a valid STS external ID'),
      vpcEndpointId: z.string().regex(VPC_ENDPOINT_ID, 'must be a VPC endpoint ID (vpce-...)'),
      principals: z
        .record(name, principal)
        .refine((value) => Object.keys(value).length > 0, 'must list at least one principal'),
    })
    .superRefine(({ accountId, principals }, context) => {
      const seen = new Set<string>();
      for (const [principalName, { arn }] of Object.entries(principals)) {
        const path = ['principals', principalName, 'arn'];
        if (PRINCIPAL_ARN.exec(arn)?.[1] !== accountId) {
          context.addIssue({
            code: 'custom',
            path,
            message: 'must be in the account in accountId',
          });
        }
        // It could assume both roles and combine their access.
        if (seen.has(arn)) {
          context.addIssue({ code: 'custom', path, message: 'is already another principal' });
        }
        seen.add(arn);
      }
    });
  return z.record(name, consumer);
};

/**
 * Parses and validates the consumers JSON. `{}` means no consumers. Values stay
 * out of error messages, which end up in CI logs.
 */
export const parseConsumers = (json: string, operationIds: readonly string[]): Consumers => {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    // Not the cause: its message quotes the input.
    throw new Error('Invalid consumers: not valid JSON');
  }
  const result = consumersSchema(operationIds).safeParse(value);
  if (!result.success) {
    const problems = result.error.issues.map(
      ({ path, message }) => `  ${path.join('.') || '(root)'}: ${message}`,
    );
    throw new Error(`Invalid consumers:\n${problems.join('\n')}`);
  }
  return result.data;
};
