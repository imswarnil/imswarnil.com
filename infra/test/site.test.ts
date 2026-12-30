import assert from 'node:assert/strict';
import { test } from 'node:test';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { SecureBucket } from '../lib/constructs/secure-bucket';
import {
  asArray,
  build,
  identity,
  noAddress,
  onlyResource,
  resourcesOfType,
  statements,
} from './helpers';

const REPO = { owner: 'example-owner', repo: 'example-repo' };

function siteTemplate(overrides: Parameters<typeof build>[0] = {}): Template {
  return Template.fromStack(build({ ...noAddress, ...overrides }).site);
}

test('the site stack is exactly six resources, and none of them is in another Region', () => {
  const { site } = build({ github: null });
  assert.equal(site.stackName, 'imswarnil-site');
  assert.equal(site.account, identity.accountId);
  assert.equal(site.region, identity.region);
  assert.equal(site.terminationProtection, true);

  const types = Object.values(Template.fromStack(site).toJSON().Resources as Record<string, any>)
    .map((r) => r.Type as string)
    .sort();
  assert.deepEqual(types, [
    'AWS::CloudFront::Distribution',
    'AWS::CloudFront::Function',
    'AWS::CloudFront::OriginAccessControl',
    'AWS::CloudFront::ResponseHeadersPolicy',
    'AWS::S3::Bucket',
    'AWS::S3::BucketPolicy',
  ]);
});

test('the bucket has the name the owner chose, and is private, versioned and kept', () => {
  const bucket = onlyResource(siteTemplate(), 'AWS::S3::Bucket');
  assert.equal(bucket.Properties.BucketName, 'imswarnil-com');
  assert.equal(bucket.Properties.BucketNamePrefix, undefined);
  assert.equal(bucket.Properties.BucketNamespace, undefined);
  assert.deepEqual(bucket.Properties.PublicAccessBlockConfiguration, {
    BlockPublicAcls: true,
    BlockPublicPolicy: true,
    IgnorePublicAcls: true,
    RestrictPublicBuckets: true,
  });
  assert.equal(bucket.Properties.OwnershipControls.Rules[0].ObjectOwnership, 'BucketOwnerEnforced');
  assert.equal(bucket.Properties.VersioningConfiguration.Status, 'Enabled');
  assert.equal(bucket.Properties.WebsiteConfiguration, undefined, 'never a website endpoint');
  assert.equal(bucket.DeletionPolicy, 'Retain');
});

test('only this distribution, in this account, may read the bucket', () => {
  const template = siteTemplate();
  const policy = onlyResource(template, 'AWS::S3::BucketPolicy');
  const all = statements(policy.Properties.PolicyDocument);
  const allows = all.filter((s) => s.Effect === 'Allow');
  assert.equal(allows.length, 1, 'one Allow, and it is CloudFront reading');

  const read = allows[0];
  assert.deepEqual(read.Principal, { Service: 'cloudfront.amazonaws.com' });
  assert.deepEqual(asArray(read.Action), ['s3:GetObject']);
  assert.equal(read.Condition.StringEquals['AWS:SourceAccount'], identity.accountId);
  const sourceArn = JSON.stringify(read.Condition.StringEquals['AWS:SourceArn']);
  assert.match(sourceArn, new RegExp(`arn:aws:cloudfront::${identity.accountId}:distribution/`));
  const [distributionId] = Object.keys(template.findResources('AWS::CloudFront::Distribution'));
  assert.ok(sourceArn.includes(distributionId), 'the ARN names this distribution');

  assert.ok(
    all.some((s) => s.Effect === 'Deny' && s.Condition?.Bool?.['aws:SecureTransport'] === 'false'),
    'plain HTTP to the bucket is refused',
  );
});

test('the distribution is HTTPS only, reads the bucket through origin access control, and has no extras', () => {
  const template = siteTemplate();
  const config = onlyResource(template, 'AWS::CloudFront::Distribution').Properties
    .DistributionConfig;

  assert.equal(config.Enabled, true);
  assert.equal(config.DefaultRootObject, 'index.html');
  assert.equal(config.HttpVersion, 'http2and3');
  assert.equal(config.Aliases, undefined, 'no custom domain: DNS is untouched');
  assert.equal(config.ViewerCertificate, undefined, 'no certificate: nothing in us-east-1');
  assert.equal(config.WebACLId, undefined, 'no web ACL on the Free Plan');
  assert.equal(config.Logging, undefined);

  assert.equal(config.Origins.length, 1);
  const origin = config.Origins[0];
  assert.ok(origin.OriginAccessControlId, 'requests to the bucket are signed');
  assert.equal(origin.S3OriginConfig.OriginAccessIdentity, '', 'not the old access identity');
  assert.match(JSON.stringify(origin.DomainName), /RegionalDomainName/);

  const behavior = config.DefaultCacheBehavior;
  assert.equal(behavior.ViewerProtocolPolicy, 'redirect-to-https');
  assert.deepEqual(behavior.AllowedMethods, ['GET', 'HEAD']);
  assert.equal(behavior.Compress, true);
  assert.equal(config.CacheBehaviors, undefined, 'one behavior: the site');
  assert.equal(behavior.FunctionAssociations.length, 1);
  assert.equal(behavior.FunctionAssociations[0].EventType, 'viewer-request');
  assert.equal(behavior.LambdaFunctionAssociations, undefined, 'never Lambda@Edge');

  // A missing file is the site's own page, with the right status.
  for (const code of [403, 404]) {
    const response = (config.CustomErrorResponses as any[]).find((r) => r.ErrorCode === code);
    assert.equal(response.ResponseCode, 404);
    assert.equal(response.ResponsePagePath, '/404.html');
  }

  const fn = onlyResource(template, 'AWS::CloudFront::Function');
  assert.equal(fn.Properties.Name, 'imswarnil-page-address');
  assert.equal(fn.Properties.FunctionConfig.Runtime, 'cloudfront-js-2.0');
  assert.equal(fn.Properties.AutoPublish, true);
});

test('every response carries the security headers, and "noindex" until the site is the real one', () => {
  const headersOf = (indexable: boolean) =>
    onlyResource(
      siteTemplate({ site: { bucketName: 'imswarnil-com', indexable, domain: null } }),
      'AWS::CloudFront::ResponseHeadersPolicy',
    ).Properties.ResponseHeadersPolicyConfig;

  const config = headersOf(false);
  const security = config.SecurityHeadersConfig;
  assert.equal(security.StrictTransportSecurity.AccessControlMaxAgeSec, 31536000);
  assert.equal(security.StrictTransportSecurity.Override, true);
  assert.equal(security.StrictTransportSecurity.Preload, false);
  assert.equal(security.ContentTypeOptions.Override, true);
  assert.equal(security.FrameOptions.FrameOption, 'DENY');
  assert.equal(security.ReferrerPolicy.ReferrerPolicy, 'strict-origin-when-cross-origin');
  assert.equal(security.ContentSecurityPolicy.ContentSecurityPolicy, "frame-ancestors 'none'");

  const custom = (c: any): Record<string, string> =>
    Object.fromEntries((c.CustomHeadersConfig.Items as any[]).map((h) => [h.Header, h.Value]));
  assert.equal(custom(config)['X-Robots-Tag'], 'noindex');
  assert.match(custom(config)['Permissions-Policy'], /camera=\(\)/);
  assert.equal(custom(headersOf(true))['X-Robots-Tag'], undefined);
});

test('without a GitHub repo there is no deploy role at all', () => {
  const { site } = build({ github: null });
  const template = Template.fromStack(site);
  assert.equal(resourcesOfType(template, 'AWS::IAM::Role').length, 0);
  assert.equal(resourcesOfType(template, 'AWS::IAM::Policy').length, 0);
  assert.equal(site.deployRole, undefined);
});

test('the deploy role trusts one repo and one environment, and can only put files and clear the cache', () => {
  const { app, site } = build({ github: REPO });
  assert.doesNotThrow(() => app.synth(), 'the security checks pass with the role in place');
  const template = Template.fromStack(site);

  const role = onlyResource(template, 'AWS::IAM::Role');
  assert.equal(role.Properties.RoleName, 'imswarnil-github-live');
  assert.equal(role.Properties.MaxSessionDuration, 3600);
  assert.equal(
    role.Properties.PermissionsBoundary,
    `arn:aws:iam::${identity.accountId}:policy/imswarnil-limit`,
  );
  assert.equal(role.Properties.ManagedPolicyArns, undefined);

  const trust = statements(role.Properties.AssumeRolePolicyDocument);
  assert.equal(trust.length, 1);
  assert.equal(trust[0].Action, 'sts:AssumeRoleWithWebIdentity');
  assert.equal(
    trust[0].Principal.Federated,
    `arn:aws:iam::${identity.accountId}:oidc-provider/token.actions.githubusercontent.com`,
  );
  assert.deepEqual(trust[0].Condition, {
    StringEquals: {
      'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
      'token.actions.githubusercontent.com:sub':
        'repo:example-owner/example-repo:environment:production',
    },
  });
  assert.equal(trust[0].Condition.StringLike, undefined, 'no wildcard in the trust');

  const policy = onlyResource(template, 'AWS::IAM::Policy');
  const allowed = statements(policy.Properties.PolicyDocument);
  assert.ok(allowed.every((s) => s.Effect === 'Allow'));
  const actions = allowed.flatMap((s) => asArray<string>(s.Action)).sort();
  assert.deepEqual(actions, [
    'cloudfront:CreateInvalidation',
    'cloudfront:GetInvalidation',
    's3:DeleteObject',
    's3:ListBucket',
    's3:PutObject',
  ]);
  for (const statement of allowed) {
    const resources = JSON.stringify(statement.Resource);
    assert.ok(
      resources.includes('arn:aws:s3:::imswarnil-com') ||
        resources.includes(`arn:aws:cloudfront::${identity.accountId}:distribution/`),
      `every statement names the site bucket or the site distribution: ${resources}`,
    );
    assert.notEqual(statement.Resource, '*');
  }
});

test('a bucket is named one way or the other, never both, and never with a bad name', () => {
  const stack = () => new Stack(new App(), 's');
  assert.throws(
    () => new SecureBucket(stack(), 'B', { dataClass: 'public' }),
    /namePrefix or exactName/,
  );
  assert.throws(
    () =>
      new SecureBucket(stack(), 'B', {
        namePrefix: 'imswarnil-x',
        exactName: 'x-y',
        dataClass: 'public',
      }),
    /namePrefix or exactName/,
  );
  for (const bad of ['imswarnil.com', 'Imswarnil-com', 'ab', '-imswarnil', 'imswarnil-']) {
    assert.throws(
      () => new SecureBucket(stack(), 'B', { exactName: bad, dataClass: 'public' }),
      /is not a bucket name/,
      bad,
    );
  }
});
