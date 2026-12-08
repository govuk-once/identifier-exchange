import * as z from 'zod';

// Used in resource names.
const NAME = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/;
const ACCOUNT_ID = /^\d{12}$/;
const EXTERNAL_ID = /^[\w+=,.@:/-]{2,1224}$/;
const VPC_ENDPOINT_ID = /^vpce-[0-9a-f]+$/;
/** No wildcards and no `:root`: only specific principals are trusted. */
const PRINCIPAL_ARN = /^arn:aws:iam::(\d{12}):(?:role|user)\/[\w+=,.@/-]+$/;
/**
 * The whole account: any of its principals that its own IAM allows to assume
 * the role, still with the external ID. Only where allowAccountPrincipals.
 */
const ACCOUNT_ROOT_ARN = /^arn:aws:iam::(\d{12}):root$/;

export interface ParseConsumersOptions {
  /**
   * Accept `arn:aws:iam::<accountId>:root` as a principal. For development
   * only, where a consumer's pull requests each deploy their own roles, which
   * could never all be listed.
   */
  allowAccountPrincipals?: boolean;
}

const principalAccount = (arn: string, allowAccountPrincipals: boolean): string | undefined =>
  PRINCIPAL_ARN.exec(arn)?.[1] ??
  (allowAccountPrincipals ? ACCOUNT_ROOT_ARN.exec(arn)?.[1] : undefined);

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
         * In development it may be the account root (see ParseConsumersOptions).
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

const consumersSchema = (operationIds: readonly string[], allowAccountPrincipals: boolean) => {
  const principal = z.strictObject({
    arn: z
      .string()
      .refine(
        (arn) => principalAccount(arn, allowAccountPrincipals) !== undefined,
        allowAccountPrincipals
          ? 'must be the ARN of a specific IAM role or user, or an account root'
          : 'must be the ARN of a specific IAM role or user',
      ),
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
        if (principalAccount(arn, allowAccountPrincipals) !== accountId) {
          context.addIssue({
            code: 'custom',
            path,
            message: 'must be in the account in accountId',
          });
        }
        // It could assume both roles and combine their access. An account root
        // already can, and every principal of the consumer may name it.
        if (seen.has(arn) && !ACCOUNT_ROOT_ARN.test(arn)) {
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
export const parseConsumers = (
  json: string,
  operationIds: readonly string[],
  { allowAccountPrincipals = false }: ParseConsumersOptions = {},
): Consumers => {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    // Not the cause: its message quotes the input.
    throw new Error('Invalid consumers: not valid JSON');
  }
  const result = consumersSchema(operationIds, allowAccountPrincipals).safeParse(value);
  if (!result.success) {
    const problems = result.error.issues.map(
      ({ path, message }) => `  ${path.join('.') || '(root)'}: ${message}`,
    );
    throw new Error(`Invalid consumers:\n${problems.join('\n')}`);
  }
  return result.data;
};
