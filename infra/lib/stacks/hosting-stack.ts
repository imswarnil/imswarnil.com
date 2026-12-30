/**
 * imswarnil-hosting[-staging]: the site on AWS Amplify Hosting.
 *
 * AWS does not let this account make a CloudFront distribution of its own yet, so SiteStack cannot
 * be deployed. Amplify brings its own delivery network and certificate, and needs neither. The
 * files are sent up as one zip by scripts/deploy-site.sh; Amplify builds nothing and sees no repo.
 *
 * It does what SiteStack does: /api/ on the site's own address, the same security headers, the
 * site's own "not found" page, and noindex until the day imswarnil.com points here.
 *
 * Cost: USD 0.15 per GB served and 0.023 per GB kept, a few cents a month at this size. There is no
 * cap on it: the project's budget alerts are what says that something is wrong.
 */
import { CfnOutput, Duration, Fn, Stack, type StackProps, Validations } from 'aws-cdk-lib';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import type { ProjectConfig, Stage } from '../config';
import { ServiceRole } from '../constructs/service-role';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { applyTags } from '../tagging';
import { GITHUB_OIDC_ISSUER, githubOidcProviderArn } from './github-stack';
import { DEPLOY_ENVIRONMENT, PERMISSIONS_POLICY } from './site-stack';

/** Amplify keeps deployments under a branch, also when there is no repo behind it. */
export const HOSTING_BRANCH = { prod: 'live', staging: 'staging' } as const;

export interface HostingStackProps extends StackProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
  readonly stage: Stage;
  /** Host name of the API. Without one the site has no /api/ path. */
  readonly apiHost?: string;
}

/** The headers, in the YAML that Amplify reads. JSON is YAML, so nothing has to be escaped by hand. */
export function customHeaders(indexable: boolean): string {
  const every: Record<string, string> = {
    // One year, this host only, like SiteStack.
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    // Each page carries its full policy in a <meta> tag. This is the one rule a tag cannot carry.
    'Content-Security-Policy': "frame-ancestors 'none'",
    'Permissions-Policy': PERMISSIONS_POLICY,
    'Cross-Origin-Opener-Policy': 'same-origin',
    ...(indexable ? {} : { 'X-Robots-Tag': 'noindex' }),
  };
  const list = (headers: Record<string, string>) =>
    Object.entries(headers).map(([key, value]) => ({ key, value }));
  return JSON.stringify({
    customHeaders: [
      { pattern: '**', headers: list(every) },
      // Files with a hash in their name never change.
      {
        pattern: '/_astro/**',
        headers: list({ 'Cache-Control': 'public, max-age=31536000, immutable' }),
      },
      {
        pattern: '**/*.md',
        headers: list({ 'Content-Type': 'text/markdown; charset=utf-8' }),
      },
    ],
  });
}

export class HostingStack extends Stack {
  public readonly deployRole?: iam.Role;

  constructor(scope: Construct, id: string, props: HostingStackProps) {
    const { identity, config, stage, apiHost } = props;
    super(scope, id, {
      ...props,
      env: { account: identity.accountId, region: identity.region },
      description: `imswarnil: the site on Amplify Hosting (${stage}).`,
      terminationProtection: true,
    });
    applyTags(this, { stage, component: 'site', dataClass: 'public' });

    const site = new amplify.CfnApp(this, 'Site', {
      name: names.staged(stage, 'web'),
      description: `${config.domain}: the site (${stage})`,
      platform: 'WEB',
      customHeaders: customHeaders(config.site.indexable),
      // Read from the top; the first that fits is used.
      customRules: [
        // The API, on the site's own address so that forms and cookies stay on one origin.
        ...(apiHost
          ? [
              {
                source: '/api/<*>',
                target: Fn.join('', ['https://', apiHost, '/api/<*>']),
                status: '200',
              },
            ]
          : []),
        // A missing page shows the site's own 404.html, with the status 404. Tried on 2026-12-30:
        // "404" sends the visitor on with a 302, no rule at all answers with an empty page, and
        // "404-200", whatever its name says, does it right.
        { source: '/<*>', target: '/404.html', status: '404-200' },
      ],
    });
    const branch = new amplify.CfnBranch(this, 'Branch', {
      appId: site.attrAppId,
      branchName: HOSTING_BRANCH[stage],
      stage: stage === 'prod' ? 'PRODUCTION' : 'BETA',
      enableAutoBuild: false,
    });

    // ---- the one role that puts the site there
    if (config.github) {
      const deploy = new ServiceRole(this, 'Deploy', {
        roleName: names.shared(`github-web-${stage === 'prod' ? 'live' : stage}`),
        description: `GitHub Actions, ${DEPLOY_ENVIRONMENT[stage]} environment only: send the built site to Amplify.`,
        assumedBy: new iam.WebIdentityPrincipal(githubOidcProviderArn(identity.accountId), {
          StringEquals: {
            [`${GITHUB_OIDC_ISSUER}:aud`]: 'sts.amazonaws.com',
            [`${GITHUB_OIDC_ISSUER}:sub`]: `repo:${config.github.owner}/${config.github.repo}:environment:${DEPLOY_ENVIRONMENT[stage]}`,
          },
        }),
        accountId: identity.accountId,
        maxSessionDuration: Duration.hours(1),
        tags: { stage, component: 'site', dataClass: 'internal' },
      });
      this.deployRole = deploy.role;
      this.deployRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          // Why "/*": each deployment and its job get a number of their own.
          sid: 'SendTheSite',
          effect: iam.Effect.ALLOW,
          actions: ['amplify:CreateDeployment', 'amplify:StartDeployment', 'amplify:GetJob'],
          resources: [`${branch.attrArn}/*`],
        }),
      );
      Validations.of(deploy).acknowledge({
        id: 'AwsSolutions-IAM5[Resource::<Branch.Arn>/*]',
        reason:
          'Each deployment of this one branch gets a number of its own. The role cannot change ' +
          'the app, its rules or its domain, and cannot reach another app.',
      });
      new CfnOutput(this, 'DeployRoleArn', {
        value: this.deployRole.roleArn,
        description: 'The role the site workflow signs in as.',
      });
    }

    new CfnOutput(this, 'AppId', {
      value: site.attrAppId,
      description: 'What scripts/deploy-site.sh is given.',
    });
    new CfnOutput(this, 'SiteAddress', {
      value: Fn.join('', ['https://', branch.attrBranchName, '.', site.attrDefaultDomain]),
      description: 'The address Amplify gives the site.',
    });
  }
}
