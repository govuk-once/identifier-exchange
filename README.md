# identifier-exchange

Owned by **identity**.

Scaffolded by `dev init`. TypeScript, Vitest, oxlint and oxfmt versions are
owned by the `platform-pkg-dev` package, so they stay consistent across every Connect
package. `dev sync` keeps this package's pins matching it.

## Getting started

Install the Oxc VS Code extension — lint and format as you type, and on save:

```sh
code --install-extension oxc.oxc-vscode
```

VS Code also offers the extension automatically when you open this folder,
because it is listed in `.vscode/extensions.json`. **Open the window on this
package directory**, not the monorepo root — VS Code only reads
`.vscode/settings.json` from the folder you open.

Then set the package up:

```sh
nvm use
pnpm install
pnpm dev hooks install    # installs pre-commit, wires .githooks and pre-builds the hook environments
```

`hooks install` is per-clone: git does not carry `core.hooksPath` in a checkout,
and the hook environments live in `~/.cache/pre-commit`. pre-commit itself is
installed into `node_modules/.bin` automatically — no global install needed.

**Inside a workspace, run `hooks install` at the repository root, not here.**
Git resolves `core.hooksPath` once per repository, so a member package has no
`.githooks/` of its own and inherits the root's — running it here would wire up
hooks that could never fire.

You do **not** need semgrep, checkov or detect-secrets installed — pre-commit
fetches each at a pinned revision into its own isolated environment.

## Commands

| Command                                 | What it does                                  |
| --------------------------------------- | --------------------------------------------- |
| `pnpm dev build`                        | Compile with the pinned TypeScript            |
| `pnpm dev test`                         | Run Vitest once                               |
| `pnpm dev test:watch`                   | Re-run affected tests as you save             |
| `pnpm dev lint`                         | Run oxlint (type-aware) with the shared rules |
| `pnpm dev format`                       | Run oxfmt (`--check` to verify only)          |
| `pnpm dev typecheck`                    | Type-check without emitting                   |
| `pnpm dev sync`                         | Re-pin managed deps, then `pnpm install`      |
| `pnpm dev doctor`                       | Check the pinned tool versions are installed  |
| `pnpm dev pre-commit`                   | Run the commit-stage hooks now                |
| `pnpm dev pre-push`                     | Run the push-stage hooks now                  |
| `pnpm dev assumeRole [role]`            | Assume a GDS role (defaults to package.json)  |
| `pnpm dev codeArtifactAuthorise [role]` | Assume role and authorise CodeArtifact        |
|                                         |

## CDK

The CDK app is scaffolded separately, because `cdk init` needs the CDK CLI
and that is not installed until the first `pnpm install`:

```sh
pnpm dev cdk:init
```

It runs `cdk init`, then lays this package's `bin/app.ts`,
`lib/main.stack.ts` and `cdk/tsconfig.json` over the result. The generated
`cdk.json` is kept as-is: its feature flags have to match the CDK version,
and hand-maintaining that list would rot on every upgrade.
|

## API consumers

The Exchange API is private and accepts only SigV4-signed requests. Each
principal (IAM role or user) of an external consumer gets its own role to assume
in our account, allowed only the endpoints it is granted, and its own secret with
the connection details. The consumer calls the API through its own `execute-api`
VPC endpoint.

### Adding a consumer or principal

1. Add it to the `CONSUMERS` variable of each GitHub environment:

   ```json
   {
     "flex": {
       "accountId": "123456789012",
       "externalId": "example-external-id",
       "vpcEndpointId": "vpce-0123456789abcdef0",
       "principals": {
         "gateway": {
           "arn": "arn:aws:iam::123456789012:role/example-gateway",
           "endpoints": ["exchangeIdentifier", "linkIdentifier"]
         },
         "deletion": {
           "arn": "arn:aws:iam::123456789012:role/example-deletion",
           "endpoints": ["unlinkIdentifier"]
         }
       }
     }
   }
   ```

   `endpoints` are route `operationId`s. `vpcEndpointId` is the consumer's
   `execute-api` interface endpoint, with private DNS enabled. The principals must
   already exist in the consumer's account, or the deployment fails.

2. Run the Release workflow. Changing the variable deploys nothing by itself.
3. Share the principal's `ConfigSecretArn` and `RoleArn` stack outputs, and
   `ConsumerConfigKeyArn`, with the consumer.

Anyone who can edit the variable can grant access to the API, without a review.

### How it gets deployed

The `sync-consumers` job in `release.yml` runs `pnpm cdk:predeploy`, which validates
`CONSUMERS` and writes it to the SSM parameter `/<environment>-identifier-exchange/consumers`.
`cdk deploy` then reads the parameter while synthesizing, because the consumers
decide which resources exist.

| `CONSUMERS` | Effect                                                       |
| ----------- | ------------------------------------------------------------ |
| Valid       | Replaces the parameter; anything no longer in it is removed  |
| Invalid     | The release fails and the parameter is unchanged             |
| Unset       | The parameter is unchanged; the release fails if none exists |
| `{}`        | Removes every consumer                                       |

A new environment needs its own `sync-consumers` job. An isolated (`DEVELOPER_ID`)
deployment has no consumers unless `CONSUMERS` is set when it is synthesized. To
synthesize a shared environment without AWS, run `CONSUMERS='{}' pnpm synth:main`.

### Calling the API

The principal needs, in its own account, permission for
`secretsmanager:GetSecretValue` on the secret, `kms:Decrypt` on our key, and
`sts:AssumeRole` on the role. Then:

1. Read the secret, by its full ARN. It contains `region`, `apiAccountId`,
   `apiUrl`, `consumerRoleArn` and `externalId`.
2. Assume `consumerRoleArn` with `externalId`.
3. Sign each request with SigV4 for service `execute-api` in `region`, using the
   assumed role's credentials.

`apiUrl` ends with the stage (`.../v1/`), so append paths to it without a leading
slash. `new URL('/link', apiUrl)` would drop the stage.

## Git hooks

`.githooks/` is committed and hands off to
[pre-commit](https://pre-commit.com), which installs every hook into its own
isolated environment at a pinned revision. Both live at the repository root —
in a workspace that is the root package, not this one.

| Stage  | Runs                                                                      |
| ------ | ------------------------------------------------------------------------- |
| commit | file hygiene, `detect-secrets`, `dev format`, `dev lint`, `dev typecheck` |
| push   | `semgrep`, `checkov`, `dev test`                                          |

Both stages run `dev sync --check` first, before pre-commit starts — pre-commit
reads its config up front, so a stale config has to be caught beforehand.

semgrep and checkov are on push rather than commit because a full ruleset scan
is too slow to sit in front of every commit. `detect-secrets` stays on commit:
it is fast, and a leaked credential should never reach a commit at all.

## Editor

With the Oxc extension installed, oxlint fixes and oxfmt formatting apply on
save, matching what the git hooks enforce. Without it the settings are inert and
those checks only happen in the hooks.

Lint rules come from `platform-pkg-dev/oxlint.base.json`; formatting from the generated
`.oxfmtrc.json`.

## Package-specific additions

Everything platform-pkg-dev generates is overwritten by `dev sync`, so put local
changes in these instead. Each ships as a `.example` — rename to activate.

| File                             | For                                                            |
| -------------------------------- | -------------------------------------------------------------- |
| `.oxlintrc.json`                 | Lint overrides. Extends the shared rules, so edit it directly. |
| `pre-commit.extend.yaml`         | Extra pre-commit _hooks_, merged into the generated config.    |
| `.githooks/pre-commit.extend.sh` | Shell checks run after the commit chain passes.                |
| `.githooks/pre-push.extend.sh`   | Shell checks run after the push chain passes.                  |

A non-zero exit from either `.extend.sh` blocks the commit or push.

These sit alongside the files they extend, so in a workspace they belong to the
root package. A member has none of them: pre-commit reads one config per
repository and oxlint walks up for its own, so copies here could never be read.
