/**
 * imswarnil-github: lets GitHub Actions sign in to the project with OIDC. No AWS keys are stored
 * anywhere (docs/brief.md section 9).
 *
 * SWITCHED OFF. It is only created when `github` is set in lib/config.ts, and no GitHub repo
 * exists yet. Today it holds the provider and the pull-request role:
 *
 *   imswarnil-github-check   pull requests: read configuration, validate policies, cdk diff. No changes.
 *
 * The deploy roles arrive with what they deploy: imswarnil-github-{live|staging} lives in the site stack
 * (stacks/site-stack.ts), beside the bucket and the distribution it may touch. There is no role
 * that changes infrastructure from GitHub: the owner deploys stacks, from their own sign-in.
 *
 * To check before first use:
 *   - AWS's resource policy for projects restricts sts for principals outside the owner's
 *     organization. Whether a GitHub OIDC sign-in passes it is unproven (docs/aws-project.md).
 *   - The brief asks for the repo's ID in the trust as well as its name. That needs the repo's
 *     OIDC subject template changed on GitHub, so it waits for the repo.
 */
import { Duration, Stack, type StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import type { GithubRepo } from '../config';
import { acknowledgeReadOnlyFindings, grantReadOnly } from '../constructs/read-only-access';
import { ServiceRole } from '../constructs/service-role';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { applyTags } from '../tagging';

/** GitHub's OIDC issuer. A role that trusts it names the repo, and what kind of run, in `sub`. */
export const GITHUB_OIDC_ISSUER = 'token.actions.githubusercontent.com';
const ISSUER = GITHUB_OIDC_ISSUER;

/** The ARN of the provider this stack creates, for a role that lives in another stack. */
export function githubOidcProviderArn(accountId: string): string {
  return `arn:aws:iam::${accountId}:oidc-provider/${GITHUB_OIDC_ISSUER}`;
}

export interface GithubOidcStackProps extends StackProps {
  readonly identity: AwsIdentity;
  readonly github: GithubRepo;
}

export class GithubOidcStack extends Stack {
  public readonly planRole: iam.Role;

  constructor(scope: Construct, id: string, props: GithubOidcStackProps) {
    const { identity, github } = props;
    super(scope, id, {
      ...props,
      env: { account: identity.accountId, region: identity.region },
      description: 'imswarnil: GitHub Actions sign-in by OIDC, and the pull-request role.',
    });
    applyTags(this, { stage: 'shared', component: 'ci', dataClass: 'internal' });

    const provider = new iam.OidcProviderNative(this, 'Github', {
      url: `https://${ISSUER}`,
      clientIds: ['sts.amazonaws.com'],
    });

    // Exactly this repo, and only its pull_request runs. GitHub gives no OIDC token to pull
    // requests from forks, so a fork can never reach this role.
    const plan = new ServiceRole(this, 'Plan', {
      roleName: names.shared('github-check'),
      description: 'Pull requests: read configuration, validate policies, cdk diff. No changes.',
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${ISSUER}:aud`]: 'sts.amazonaws.com',
          [`${ISSUER}:sub`]: `repo:${github.owner}/${github.repo}:pull_request`,
        },
      }),
      accountId: identity.accountId,
      maxSessionDuration: Duration.hours(1),
      tags: { stage: 'shared', component: 'ci', dataClass: 'internal' },
    });
    this.planRole = plan.role;
    grantReadOnly(this.planRole, identity);
    this.planRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        // Why "*": policy validation takes a document, not a resource.
        sid: 'ValidatePolicies',
        effect: iam.Effect.ALLOW,
        actions: [
          'access-analyzer:ValidatePolicy',
          'access-analyzer:CheckNoNewAccess',
          'access-analyzer:CheckAccessNotGranted',
          'access-analyzer:CheckNoPublicAccess',
        ],
        resources: ['*'],
      }),
    );

    acknowledgeReadOnlyFindings(plan, identity);
  }
}
