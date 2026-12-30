/**
 * imswarnil-site[-staging]: where the site lives and how it is reached. Six resources, all free at this
 * size (docs/adr/0009-site-hosting.md, docs/costs.md):
 *
 *   the bucket        private, named by the owner (imswarnil-com). Only CloudFront reads it.
 *   its policy        TLS only, and read access for this one distribution of this one account
 *   origin access     how CloudFront signs its requests to the bucket
 *   a function        turns a page's address into a file name, at the edge, before the cache
 *   a headers policy  the security headers on every response, and "noindex" until the cutover
 *   the distribution  HTTPS, HTTP/2 and HTTP/3, on the address CloudFront gives it
 *
 * Left out on purpose, each with its reason where it is acknowledged below: a web ACL, request
 * logs, a custom domain and its certificate. Nothing here is in us-east-1, and nothing needs a
 * custom resource.
 *
 * When a GitHub repo is configured (lib/config.ts), the stack also holds the one role the site's
 * deploy workflow uses: it can put files in this bucket and clear this distribution's cache, and
 * nothing else.
 *
 * NOT VALIDATED YET: the two policies here have not been through IAM Access Analyzer, which is
 * not switched on in the project. That is a gate before the first deploy (docs/aws-project.md 13).
 */
import * as path from 'node:path';
import { CfnOutput, Duration, Stack, type StackProps, Validations } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import type { ProjectConfig, Stage } from '../config';
import { SecureBucket } from '../constructs/secure-bucket';
import { ServiceRole } from '../constructs/service-role';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { applyTags } from '../tagging';
import { GITHUB_OIDC_ISSUER, githubOidcProviderArn } from './github-stack';

/** The GitHub environment whose runs may deploy a stage. The owner can require approval on it. */
export const DEPLOY_ENVIRONMENT = { prod: 'production', staging: 'staging' } as const;

/** Browser features the site never uses, switched off for the page and anything it embeds. */
export const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'camera=()',
  'geolocation=()',
  'gyroscope=()',
  'magnetometer=()',
  'microphone=()',
  'payment=()',
  'usb=()',
  'browsing-topics=()',
].join(', ');

export interface SiteStackProps extends StackProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
  readonly stage: Stage;
  /** Host name of the sign-up API. Without one the site has no /api/ path. */
  readonly apiHost?: string;
}

export class SiteStack extends Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly deployRole?: iam.Role;

  constructor(scope: Construct, id: string, props: SiteStackProps) {
    const { identity, config, stage, apiHost } = props;
    super(scope, id, {
      ...props,
      env: { account: identity.accountId, region: identity.region },
      description: `imswarnil: the site (${stage}). Its bucket and its CloudFront distribution.`,
      terminationProtection: true,
    });
    applyTags(this, { stage, component: 'site', dataClass: 'public' });

    // ---- the files
    const files = new SecureBucket(this, 'Files', {
      exactName: config.site.bucketName,
      dataClass: 'public',
      // A deploy that goes wrong can be undone for 30 days (docs/runbooks/roll-back.md).
      versioned: true,
    });
    const bucket = files.bucket;

    // ---- the address of a page, turned into the name of a file
    const pageAddress = new cloudfront.Function(this, 'PageAddress', {
      functionName: names.staged(stage, 'page-address'),
      comment: 'Reads /page/ from /page/index.html and sends /page to /page/.',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromFile({
        filePath: path.join(__dirname, '..', 'edge', 'page-address.js'),
      }),
    });

    // ---- the headers on every response
    const headers = new cloudfront.ResponseHeadersPolicy(this, 'Headers', {
      responseHeadersPolicyName: names.staged(stage, 'site'),
      comment: 'Security headers for every response from the site.',
      securityHeadersBehavior: {
        // One year, this host only. Subdomains and the preload list are a decision for the day
        // imswarnil.com itself points here: they cannot be taken back quickly.
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: false,
          preload: false,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          // The page that stops the emails says no-referrer itself: its address holds a key.
          override: false,
        },
        // Each page carries its full policy in a <meta> tag, with a hash for its styles. This
        // adds the one rule a <meta> tag cannot carry.
        contentSecurityPolicy: {
          contentSecurityPolicy: "frame-ancestors 'none'",
          override: false,
        },
      },
      customHeadersBehavior: {
        customHeaders: [
          { header: 'Permissions-Policy', value: PERMISSIONS_POLICY, override: true },
          { header: 'Cross-Origin-Opener-Policy', value: 'same-origin', override: true },
          // On CloudFront's own address the site must never be indexed beside the real one.
          ...(config.site.indexable
            ? []
            : [{ header: 'X-Robots-Tag', value: 'noindex', override: true }]),
        ],
      },
    });

    // ---- the way in
    const originAccess = new cloudfront.S3OriginAccessControl(this, 'OriginAccess', {
      originAccessControlName: names.staged(stage, 'site'),
      description: 'CloudFront signs every request to the site bucket.',
      signing: cloudfront.Signing.SIGV4_ALWAYS,
    });

    // A missing file comes back from a private bucket as 403. Both answers become the site's
    // own "not found" page, with status 404.
    const notFound = (httpStatus: number): cloudfront.ErrorResponse => ({
      httpStatus,
      responseHttpStatus: 404,
      responsePagePath: '/404.html',
      ttl: Duration.minutes(1),
    });

    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `${config.domain}: the site (${stage})`,
      defaultRootObject: 'index.html',
      ...(config.site.domain && {
        domainNames: [config.site.domain.name],
        certificate: acm.Certificate.fromCertificateArn(
          this,
          'Certificate',
          config.site.domain.certificateArn,
        ),
        minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      }),
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      enableIpv6: true,
      // Every edge location. The always-free allowance is the same for all price classes.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_ALL,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withBucketDefaults(bucket, {
          originAccessControlId: originAccess.originAccessControlId,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        // AWS's own policy: the cache key is the path alone, and each file's Cache-Control
        // header (set by the deploy workflow) says how long it is kept.
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: headers,
        compress: true,
        functionAssociations: [
          { function: pageAddress, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      // The sign-up API, on the site's own address so that the form stays on one origin.
      additionalBehaviors: apiHost
        ? {
            '/api/*': {
              origin: new origins.HttpOrigin(apiHost, {
                protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
              }),
              viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
              allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
              cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
              originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
              responseHeadersPolicy: headers,
            },
          }
        : undefined,
      errorResponses: [notFound(403), notFound(404)],
    });

    // Only this distribution, in this account, may read the files. Written by hand so that both
    // conditions are there: the distribution's ARN and the account.
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudFrontReadsTheSite',
        effect: iam.Effect.ALLOW,
        principals: [new iam.ServicePrincipal('cloudfront.amazonaws.com')],
        actions: ['s3:GetObject'],
        resources: [bucket.arnForObjects('*')],
        conditions: {
          StringEquals: {
            'AWS:SourceArn': this.distribution.distributionArn,
            'AWS:SourceAccount': identity.accountId,
          },
        },
      }),
    );

    // ---- the one role that puts the site there
    if (config.github) {
      const deploy = new ServiceRole(this, 'Deploy', {
        roleName: names.shared(`github-${stage === 'prod' ? 'live' : stage}`),
        description: `GitHub Actions, ${DEPLOY_ENVIRONMENT[stage]} environment only: put the built site in its bucket and clear the cache.`,
        // Exactly this repo, and only a job that runs in the "production" environment.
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
      // The bucket's name is fixed, so its ARN is written out: the policy then reads as it is.
      const siteBucketArn = `arn:aws:s3:::${config.site.bucketName}`;
      this.deployRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: 'ListTheSiteBucket',
          effect: iam.Effect.ALLOW,
          actions: ['s3:ListBucket'],
          resources: [siteBucketArn],
        }),
      );
      this.deployRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          // Why "/*": the site's files are whatever the build produced.
          sid: 'WriteAndRemoveSiteFiles',
          effect: iam.Effect.ALLOW,
          actions: ['s3:PutObject', 's3:DeleteObject'],
          resources: [`${siteBucketArn}/*`],
        }),
      );
      this.deployRole.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: 'ClearTheCache',
          effect: iam.Effect.ALLOW,
          actions: ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
          resources: [this.distribution.distributionArn],
        }),
      );
      Validations.of(deploy).acknowledge({
        id: `AwsSolutions-IAM5[Resource::${siteBucketArn}/*]`,
        reason:
          "The site's files are whatever the build produced, so the role may write and remove " +
          'any object in this one bucket. It cannot read them back, change the bucket, or reach ' +
          'another bucket.',
      });
      new CfnOutput(this, 'DeployRoleArn', {
        value: this.deployRole.roleArn,
        description: 'The role the site workflow signs in as.',
      });
    }

    // ---- cdk-nag: each exception by its exact ID, with its reason ---------------------------
    Validations.of(files).acknowledge({
      id: 'AwsSolutions-S1',
      reason:
        'Only CloudFront reads this bucket and only the deploy role writes to it. Changes to ' +
        'the bucket itself are in the trail, and every deploy is a run in GitHub. Server access ' +
        'logs would add a stream of visitor addresses to keep, for nothing they would answer.',
    });
    Validations.of(this.distribution).acknowledge(
      {
        id: 'AwsSolutions-CFR1',
        reason: 'A personal site, meant to be read from every country.',
      },
      {
        id: 'AwsSolutions-CFR2',
        reason:
          'No web ACL on the Free Plan: a standalone one costs about USD 7 a month, and the ' +
          'CloudFront plan that includes one is listed under "After upgrade" ' +
          '(docs/aws-project.md 12). The origin is static files in a private bucket.',
      },
      {
        id: 'AwsSolutions-CFR3',
        reason:
          'CloudFront writes its logs through delivery resources in us-east-1, which this ' +
          'project type cannot create with CloudFormation, and the older way needs bucket ACLs, ' +
          'which every bucket here refuses. Changes to the distribution are in the trail. ' +
          'Request logs are an open point for the day there is traffic worth reading.',
      },
      {
        id: 'AwsSolutions-CFR4',
        reason:
          "On CloudFront's own address the certificate is CloudFront's and its minimum is " +
          'fixed at TLS 1.0. The day a custom domain and its certificate are attached, the ' +
          'minimum is set to TLS 1.2 and this exception goes.',
      },
    );

    new CfnOutput(this, 'SiteBucketName', {
      value: bucket.bucketName,
      description: 'Where the built site is put.',
    });
    new CfnOutput(this, 'DistributionId', {
      value: this.distribution.distributionId,
      description: 'The CloudFront distribution in front of the bucket.',
    });
    new CfnOutput(this, 'SiteAddress', {
      value: `https://${this.distribution.distributionDomainName}/`,
      description: 'The address CloudFront gives the site.',
    });
  }
}
