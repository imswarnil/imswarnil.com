/**
 * What "read-only" means for a role in this project (docs/brief.md section 12, role imswarnil-claude-read):
 * read configuration and run `cdk diff`. No changes, no secret values, no private data, and no
 * stepping into a stronger role.
 *
 * NOT VALIDATED YET with IAM Access Analyzer (the project is not activated). Manual review and a
 * passing validation are required before these are attached: a Phase 4 gate.
 */
import { Validations } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { IConstruct } from 'constructs';
import type { AwsIdentity } from '../identity';

export function grantReadOnly(role: iam.Role, identity: AwsIdentity): void {
  const { accountId, region } = identity;

  // AWS's own list-and-describe policy. It names resources and settings but not their contents.
  role.addManagedPolicy(iam.ManagedPolicy.fromAwsManagedPolicyName('job-function/ViewOnlyAccess'));

  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      sid: 'ReadStacksForCdkDiff',
      effect: iam.Effect.ALLOW,
      actions: [
        'cloudformation:DescribeStacks',
        'cloudformation:DescribeStackEvents',
        'cloudformation:DescribeStackResources',
        'cloudformation:DescribeChangeSet',
        'cloudformation:GetTemplate',
        'cloudformation:GetTemplateSummary',
        'cloudformation:ListChangeSets',
        'cloudformation:ListStackResources',
      ],
      resources: [`arn:aws:cloudformation:${region}:${accountId}:stack/*/*`],
    }),
  );
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      // Why "*": ListStacks has no resource to name.
      sid: 'ListStacks',
      effect: iam.Effect.ALLOW,
      actions: ['cloudformation:ListStacks'],
      resources: ['*'],
    }),
  );
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      // The CDK bootstrap version number. Plain text, not a secret.
      sid: 'ReadCdkBootstrapVersion',
      effect: iam.Effect.ALLOW,
      actions: ['ssm:GetParameter'],
      resources: [`arn:aws:ssm:${region}:${accountId}:parameter/cdk-bootstrap/*`],
    }),
  );

  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      // Why "*": no secret value and no stored data, wherever it lives. Denying kms:Decrypt also
      // stops SecureString parameters from being read in the clear.
      sid: 'NoSecretValuesNoStoredData',
      effect: iam.Effect.DENY,
      actions: [
        'kms:Decrypt',
        'kms:GenerateDataKey*',
        'kms:ReEncrypt*',
        'secretsmanager:GetSecretValue',
        'secretsmanager:BatchGetSecretValue',
        's3:GetObject',
        's3:GetObjectVersion',
        'dynamodb:GetItem',
        'dynamodb:BatchGetItem',
        'dynamodb:Query',
        'dynamodb:Scan',
        'sqs:ReceiveMessage',
      ],
      resources: ['*'],
    }),
  );
  role.addToPrincipalPolicy(
    new iam.PolicyStatement({
      // Why "*": a read-only role must not be a step to any other role.
      sid: 'NoSteppingIntoOtherRoles',
      effect: iam.Effect.DENY,
      actions: ['sts:AssumeRole', 'sts:AssumeRoleWithWebIdentity', 'iam:PassRole'],
      resources: ['*'],
    }),
  );
}

/**
 * The cdk-nag findings that grantReadOnly causes on purpose, each acknowledged by its exact ID
 * so that any new wildcard still fails the synth.
 */
export function acknowledgeReadOnlyFindings(scope: IConstruct, identity: AwsIdentity): void {
  const { accountId, region } = identity;
  Validations.of(scope).acknowledge(
    {
      id: 'AwsSolutions-IAM4[Policy::arn:<AWS::Partition>:iam::aws:policy/job-function/ViewOnlyAccess]',
      reason:
        'ViewOnlyAccess is the AWS-maintained list-and-describe policy. It follows new services ' +
        'without us widening anything by hand; explicit Deny statements remove secret values ' +
        'and stored data.',
    },
    {
      id: `AwsSolutions-IAM5[Resource::arn:aws:cloudformation:${region}:${accountId}:stack/*/*]`,
      reason: 'cdk diff reads every stack, in this one account and Region only. Read-only.',
    },
    {
      id: `AwsSolutions-IAM5[Resource::arn:aws:ssm:${region}:${accountId}:parameter/cdk-bootstrap/*]`,
      reason: 'The CDK bootstrap version parameters. Plain text, read-only.',
    },
    {
      id: 'AwsSolutions-IAM5[Resource::*]',
      reason:
        'Only for calls that take no resource (cloudformation:ListStacks, and policy ' +
        'validation on the pull-request role) and for Deny statements, which must cover everything.',
    },
  );
}
