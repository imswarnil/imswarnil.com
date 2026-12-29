import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { App, Stack, Validations } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { AwsSolutionsChecks } from 'cdk-nag';
import { SecureBucket } from '../lib/constructs/secure-bucket';
import { asArray, build, identity, onlyResource, statements } from './helpers';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'isw-check-'));

test('the real app passes every security check', () => {
  const { app, github } = build();
  assert.doesNotThrow(() => app.synth());
  assert.equal(github, undefined, 'the GitHub stack stays off until a repo is configured');
});

test('the security checks have teeth: a weak bucket fails the synth', () => {
  const app = new App({ outdir: tmp() });
  const stack = new Stack(app, 'canary');
  new s3.Bucket(stack, 'Weak');
  Validations.of(app).addPlugins(new AwsSolutionsChecks(app));
  assert.throws(() => app.synth(), /Validation failed/);
});

test('a versioned SecureBucket removes old versions after 30 days', () => {
  const app = new App({ outdir: tmp() });
  const stack = new Stack(app, 's');
  new SecureBucket(stack, 'Site', {
    namePrefix: 'isw-dev-site',
    dataClass: 'public',
    versioned: true,
  });
  const bucket = onlyResource(Template.fromStack(stack), 'AWS::S3::Bucket');
  assert.equal(bucket.Properties.VersioningConfiguration.Status, 'Enabled');
  const rules = bucket.Properties.LifecycleConfiguration.Rules as any[];
  assert.ok(rules.some((r) => r.NoncurrentVersionExpiration?.NoncurrentDays === 30));
  assert.ok(rules.some((r) => r.AbortIncompleteMultipartUpload?.DaysAfterInitiation === 7));
  assert.ok(!rules.some((r) => r.ExpirationInDays !== undefined));
  assert.equal(bucket.DeletionPolicy, 'Retain');
});

test('the GitHub stack, once a repo is set, trusts exactly that repo and only pull requests', () => {
  const { app, github } = build({ github: { owner: 'example-owner', repo: 'example-repo' } });
  assert.ok(github);
  assert.doesNotThrow(() => app.synth());

  const template = Template.fromStack(github);
  const provider = onlyResource(template, 'AWS::IAM::OIDCProvider');
  assert.equal(provider.Properties.Url, 'https://token.actions.githubusercontent.com');
  assert.deepEqual(provider.Properties.ClientIdList, ['sts.amazonaws.com']);

  const role = onlyResource(template, 'AWS::IAM::Role');
  assert.equal(role.Properties.RoleName, 'isw-gha-plan');
  const trust = statements(role.Properties.AssumeRolePolicyDocument);
  assert.equal(trust.length, 1);
  assert.equal(trust[0].Action, 'sts:AssumeRoleWithWebIdentity');
  assert.deepEqual(trust[0].Condition.StringEquals, {
    'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
    'token.actions.githubusercontent.com:sub': 'repo:example-owner/example-repo:pull_request',
  });
  assert.equal(
    JSON.stringify(role.Properties.PermissionsBoundary).includes(
      `arn:aws:iam::${identity.accountId}:policy/isw-boundary`,
    ),
    true,
  );

  const policy = onlyResource(template, 'AWS::IAM::Policy');
  const allowed = statements(policy.Properties.PolicyDocument)
    .filter((s) => s.Effect === 'Allow')
    .flatMap((s) => asArray<string>(s.Action));
  for (const action of allowed) {
    assert.match(action, /^[a-z0-9-]+:(Describe|Get|List|Validate|Check)[A-Za-z]*$/);
  }
});
