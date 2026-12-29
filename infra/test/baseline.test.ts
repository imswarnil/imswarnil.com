import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { REQUIRED_TAGS } from '../lib/tagging';
import {
  asArray,
  baselineTemplate,
  build,
  identity,
  onlyResource,
  resourcesOfType,
  statements,
} from './helpers';

const TRAIL_ARN = `arn:aws:cloudtrail:${identity.region}:${identity.accountId}:trail/isw-trail`;
const OWNER_ROLE_ARN = `arn:aws:iam::${identity.accountId}:role/managed/AccountFullAccessRole`;

test('the stack is pinned to the project account and Region, whatever the environment says', () => {
  const { baseline } = build();
  assert.equal(baseline.account, identity.accountId);
  assert.equal(baseline.region, identity.region);
  assert.equal(baseline.stackName, 'isw-baseline');
  assert.equal(baseline.terminationProtection, true);
});

test('the baseline holds exactly these resources: no users, no keys, no extras', () => {
  const template = baselineTemplate();
  const types = Object.values(template.toJSON().Resources as Record<string, { Type: string }>)
    .map((r) => r.Type)
    .sort();
  assert.deepEqual(types, [
    'AWS::Budgets::Budget',
    'AWS::CloudTrail::Trail',
    'AWS::IAM::ManagedPolicy',
    'AWS::IAM::Policy',
    'AWS::IAM::Role',
    'AWS::S3::Bucket',
    'AWS::S3::BucketPolicy',
  ]);
});

test('nothing is exported to other stacks', () => {
  const outputs = baselineTemplate().toJSON().Outputs as Record<string, { Export?: unknown }>;
  for (const [name, output] of Object.entries(outputs)) {
    assert.equal(output.Export, undefined, `${name} must not be an export`);
  }
});

test('the logs bucket is private, encrypted, short-lived and kept on stack deletion', () => {
  const bucket = onlyResource(baselineTemplate(), 'AWS::S3::Bucket');
  const p = bucket.Properties;
  assert.equal(p.BucketNamePrefix, 'isw-logs');
  assert.equal(p.BucketNamespace, 'account-regional');
  assert.equal(p.BucketName, undefined);
  assert.deepEqual(p.PublicAccessBlockConfiguration, {
    BlockPublicAcls: true,
    BlockPublicPolicy: true,
    IgnorePublicAcls: true,
    RestrictPublicBuckets: true,
  });
  assert.equal(p.OwnershipControls.Rules[0].ObjectOwnership, 'BucketOwnerEnforced');
  assert.equal(
    p.BucketEncryption.ServerSideEncryptionConfiguration[0].ServerSideEncryptionByDefault
      .SSEAlgorithm,
    'AES256',
  );
  const rules = p.LifecycleConfiguration.Rules as any[];
  assert.ok(rules.some((r) => r.AbortIncompleteMultipartUpload?.DaysAfterInitiation === 7));
  assert.ok(rules.some((r) => r.ExpirationInDays === 90));
  assert.equal(bucket.DeletionPolicy, 'Retain');
  assert.equal(bucket.UpdateReplacePolicy, 'Retain');
});

test('the bucket refuses plain HTTP, and only this one trail may write to it', () => {
  const policy = onlyResource(baselineTemplate(), 'AWS::S3::BucketPolicy');
  const all = statements(policy.Properties.PolicyDocument);

  const tlsOnly = all.find((s) => s.Effect === 'Deny' && s.Condition?.Bool);
  assert.equal(tlsOnly.Condition.Bool['aws:SecureTransport'], 'false');

  const allows = all.filter((s) => s.Effect === 'Allow');
  assert.equal(allows.length, 2);
  for (const s of allows) {
    assert.deepEqual(s.Principal, { Service: 'cloudtrail.amazonaws.com' });
    assert.equal(s.Condition.StringEquals['aws:SourceArn'], TRAIL_ARN);
  }
  const write = allows.find((s) => s.Action === 's3:PutObject');
  assert.equal(write.Condition.StringEquals['s3:x-amz-acl'], 'bucket-owner-full-control');
  assert.match(JSON.stringify(write.Resource), new RegExp(`AWSLogs/${identity.accountId}/\\*`));
});

test('the trail records management events with file validation, to S3 only', () => {
  const template = baselineTemplate();
  const trail = onlyResource(template, 'AWS::CloudTrail::Trail');
  const p = trail.Properties;
  assert.equal(p.TrailName, 'isw-trail');
  assert.equal(p.IsLogging, true);
  assert.equal(p.EnableLogFileValidation, true);
  assert.equal(p.IncludeGlobalServiceEvents, true);
  assert.equal(p.IsMultiRegionTrail, true);
  assert.deepEqual(p.EventSelectors, [{ IncludeManagementEvents: true, ReadWriteType: 'All' }]);
  // The paid extras stay off.
  assert.equal(p.CloudWatchLogsLogGroupArn, undefined);
  assert.equal(p.KMSKeyId, undefined);
  assert.equal(p.InsightSelectors, undefined);
  // The bucket policy must exist before the trail.
  const policyId = Object.keys(template.findResources('AWS::S3::BucketPolicy'))[0];
  assert.ok(asArray<string>(trail.DependsOn).includes(policyId));
});

test('the single-Region fallback is one setting', () => {
  const trail = onlyResource(
    baselineTemplate({ trail: { multiRegion: false, logRetentionDays: 90 } }),
    'AWS::CloudTrail::Trail',
  );
  assert.equal(trail.Properties.IsMultiRegionTrail, false);
});

test('only the owner sign-in may step into the agent role, for one hour, under the boundary', () => {
  const template = baselineTemplate();
  const role = onlyResource(template, 'AWS::IAM::Role');
  const p = role.Properties;
  assert.equal(p.RoleName, 'isw-agent');
  assert.equal(p.MaxSessionDuration, 3600);

  const trust = statements(p.AssumeRolePolicyDocument);
  assert.equal(trust.length, 1);
  assert.equal(trust[0].Action, 'sts:AssumeRole');
  assert.equal(trust[0].Condition.ArnEquals['aws:PrincipalArn'], OWNER_ROLE_ARN);
  assert.match(JSON.stringify(trust[0].Principal), new RegExp(`${identity.accountId}:root`));

  const boundaryId = Object.keys(template.findResources('AWS::IAM::ManagedPolicy'))[0];
  assert.deepEqual(p.PermissionsBoundary, { Ref: boundaryId });
  assert.match(JSON.stringify(p.ManagedPolicyArns), /job-function\/ViewOnlyAccess/);
  assert.equal(p.ManagedPolicyArns.length, 1);
});

test('the agent role can read and nothing else', () => {
  const policy = onlyResource(baselineTemplate(), 'AWS::IAM::Policy');
  const all = statements(policy.Properties.PolicyDocument);
  const readVerb = /^[a-z0-9-]+:(Describe|Get|List)[A-Za-z]*$/;

  for (const s of all.filter((x) => x.Effect === 'Allow')) {
    for (const action of asArray<string>(s.Action)) {
      assert.match(action, readVerb, `'${action}' is not a read action`);
    }
  }
  const denied = all.filter((s) => s.Effect === 'Deny').flatMap((s) => asArray<string>(s.Action));
  for (const mustDeny of [
    'kms:Decrypt',
    'secretsmanager:GetSecretValue',
    's3:GetObject',
    'dynamodb:Scan',
    'sts:AssumeRole',
    'iam:PassRole',
  ]) {
    assert.ok(denied.includes(mustDeny), `${mustDeny} must be denied`);
  }
});

test('the boundary denies what the brief says it must', () => {
  const boundary = onlyResource(baselineTemplate(), 'AWS::IAM::ManagedPolicy');
  assert.equal(boundary.Properties.ManagedPolicyName, 'isw-boundary');
  const all = statements(boundary.Properties.PolicyDocument);
  const deny = (sid: string) => {
    const s = all.find((x) => x.Sid === sid);
    assert.ok(s, `missing statement ${sid}`);
    assert.equal(s.Effect, 'Deny');
    return s;
  };

  assert.ok(asArray<string>(deny('DenyUsersAndKeys').Action).includes('iam:CreateAccessKey'));
  assert.ok(asArray<string>(deny('DenyUsersAndKeys').Action).includes('iam:CreateUser'));
  assert.ok(
    asArray<string>(deny('DenyBoundaryRemoval').Action).includes(
      'iam:DeleteRolePermissionsBoundary',
    ),
  );
  assert.ok(
    asArray<string>(deny('DenyCloudTrailChanges').Action).includes('cloudtrail:StopLogging'),
  );
  assert.ok(
    asArray<string>(deny('DenyPublicBuckets').Action).includes('s3:PutBucketPublicAccessBlock'),
  );

  const regions = deny('DenyOutsideProjectRegions').Condition.StringNotEquals[
    'aws:RequestedRegion'
  ] as string[];
  for (const region of identity.allowedRegions) assert.ok(regions.includes(region));
  assert.ok(!regions.some((r) => /^(eu|sa|ca|af|me)-/.test(r)));

  const selfArn = `arn:aws:iam::${identity.accountId}:policy/isw-boundary`;
  assert.equal(
    deny('DenyRolesWithoutBoundary').Condition.StringNotEquals['iam:PermissionsBoundary'],
    selfArn,
  );
  assert.deepEqual(asArray(deny('DenyBoundaryEdits').Resource), [selfArn]);
});

test('the budget counts usage before credits', () => {
  const budget = onlyResource(baselineTemplate(), 'AWS::Budgets::Budget').Properties.Budget;
  assert.equal(budget.BudgetName, 'isw-monthly');
  assert.equal(budget.BudgetType, 'COST');
  assert.equal(budget.TimeUnit, 'MONTHLY');
  assert.deepEqual(budget.BudgetLimit, { Amount: 10, Unit: 'USD' });
  assert.equal(budget.CostTypes.IncludeCredit, false);
});

test('without an alert address the budget has no alerts, and synth says so', () => {
  const { baseline } = build({ alertEmail: null });
  const budget = onlyResource(Template.fromStack(baseline), 'AWS::Budgets::Budget');
  assert.equal(budget.Properties.NotificationsWithSubscribers, undefined);
  const warnings = Annotations.fromStack(baseline).findWarning(
    '*',
    Match.stringLikeRegexp('alertEmail is not set'),
  );
  assert.equal(warnings.length, 1);
});

test('with an alert address the budget alerts at 50, 80 and 100 percent, by email only', () => {
  const { baseline } = build({ alertEmail: 'alerts@example.com' });
  const budget = onlyResource(Template.fromStack(baseline), 'AWS::Budgets::Budget');
  const alerts = budget.Properties.NotificationsWithSubscribers as any[];
  assert.deepEqual(
    alerts.map((a) => a.Notification.Threshold),
    [50, 80, 100],
  );
  for (const a of alerts) {
    assert.equal(a.Notification.NotificationType, 'ACTUAL');
    assert.equal(a.Notification.ThresholdType, 'PERCENTAGE');
    assert.deepEqual(a.Subscribers, [{ SubscriptionType: 'EMAIL', Address: 'alerts@example.com' }]);
  }
  assert.equal(
    Annotations.fromStack(baseline).findWarning('*', Match.stringLikeRegexp('alertEmail')).length,
    0,
  );
});

test('everything that can carry tags carries all five', () => {
  const template = baselineTemplate();
  const tagged: Array<[string, any[]]> = [
    ['role', onlyResource(template, 'AWS::IAM::Role').Properties.Tags],
    ['bucket', onlyResource(template, 'AWS::S3::Bucket').Properties.Tags],
    ['trail', onlyResource(template, 'AWS::CloudTrail::Trail').Properties.Tags],
    ['budget', onlyResource(template, 'AWS::Budgets::Budget').Properties.ResourceTags],
  ];
  for (const [what, tags] of tagged) {
    const byKey = Object.fromEntries(tags.map((t) => [t.Key, t.Value]));
    for (const key of REQUIRED_TAGS) assert.ok(byKey[key], `${what} is missing the ${key} tag`);
    assert.equal(byKey.Project, 'imswarnil');
    assert.equal(byKey.ManagedBy, 'cdk');
    assert.equal(byKey.Stage, 'shared');
  }
  const bucketTags = onlyResource(template, 'AWS::S3::Bucket').Properties.Tags as any[];
  assert.equal(bucketTags.find((t) => t.Key === 'DataClass').Value, 'sensitive');
  assert.equal(resourcesOfType(template, 'AWS::IAM::User').length, 0);
  assert.equal(resourcesOfType(template, 'AWS::IAM::AccessKey').length, 0);
});
