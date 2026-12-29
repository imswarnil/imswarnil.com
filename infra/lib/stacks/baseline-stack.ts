/**
 * imswarnil-base: the Phase 4 baseline. Shared by both stages.
 *
 *   imswarnil-limit   permissions boundary for every role
 *   imswarnil-claude-read      read-only role for day-to-day work (CLI profile imswarnil-agent)
 *   imswarnil-logs       private bucket for CloudTrail logs, kept 90 days
 *   imswarnil-trail      who did what, with log file validation
 *   imswarnil-monthly    cost budget with email alerts
 *
 * Synth only until all 13 services in scripts/check-activation.sh pass and the owner says go.
 */
import { Annotations, CfnOutput, Duration, Stack, Validations, type StackProps } from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as cloudtrail from 'aws-cdk-lib/aws-cloudtrail';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import type { ProjectConfig } from '../config';
import { PermissionsBoundary } from '../constructs/permissions-boundary';
import { acknowledgeReadOnlyFindings, grantReadOnly } from '../constructs/read-only-access';
import { SecureBucket } from '../constructs/secure-bucket';
import { ServiceRole } from '../constructs/service-role';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { applyTags } from '../tagging';

export interface BaselineStackProps extends StackProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
}

export class BaselineStack extends Stack {
  public readonly boundary: PermissionsBoundary;
  public readonly agentRole: iam.Role;

  constructor(scope: Construct, id: string, props: BaselineStackProps) {
    const { identity, config } = props;
    super(scope, id, {
      ...props,
      // Pinned. Never taken from the environment or the signed-in credentials.
      env: { account: identity.accountId, region: identity.region },
      description: 'imswarnil baseline: boundary, read-only agent role, CloudTrail, budget.',
      // It holds the audit trail. Deleting it takes a deliberate extra step.
      terminationProtection: true,
    });
    applyTags(this, { stage: 'shared', component: 'baseline', dataClass: 'internal' });

    // ---- permissions boundary --------------------------------------------------------------
    this.boundary = new PermissionsBoundary(this, 'Boundary', { identity });

    // ---- read-only agent role --------------------------------------------------------------
    // Only the owner's own sign-in may step into it. The account is the principal and the
    // condition names the role, so the trust survives AWS re-creating that role.
    const ownerRoleArn = `arn:aws:iam::${identity.accountId}:role/${config.ownerRolePath}`;
    const agent = new ServiceRole(this, 'Agent', {
      roleName: names.shared('claude-read'),
      description:
        'Read-only: list and describe, run cdk diff. No changes, no secret values, no stored data.',
      assumedBy: new iam.AccountPrincipal(identity.accountId).withConditions({
        ArnEquals: { 'aws:PrincipalArn': ownerRoleArn },
      }),
      accountId: identity.accountId,
      boundary: this.boundary.policy,
      // One hour is also the most AWS allows when one role steps into another.
      maxSessionDuration: Duration.hours(1),
      tags: { stage: 'shared', component: 'agent', dataClass: 'internal' },
    });
    this.agentRole = agent.role;
    grantReadOnly(this.agentRole, identity);

    // ---- audit trail -----------------------------------------------------------------------
    const logs = new SecureBucket(this, 'Logs', {
      // The owner's name for it, whole: no account number at the end.
      exactName: names.shared('logs'),
      dataClass: 'sensitive', // who signed in, from which address, and what they did
      expireAfterDays: config.trail.logRetentionDays,
    });

    // CloudTrail may write here, and only this one trail: aws:SourceArn names it. CDK's
    // ready-made Trail construct leaves that condition out, so the policy and the trail are
    // written by hand. The ARN is built from the fixed name; referring to the trail itself
    // would make the trail and the policy each wait for the other.
    const trailName = names.shared('trail');
    const trailArn = `arn:aws:cloudtrail:${identity.region}:${identity.accountId}:trail/${trailName}`;
    const cloudTrailService = new iam.ServicePrincipal('cloudtrail.amazonaws.com');
    logs.bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudTrailChecksTheBucket',
        effect: iam.Effect.ALLOW,
        principals: [cloudTrailService],
        actions: ['s3:GetBucketAcl'],
        resources: [logs.bucket.bucketArn],
        conditions: { StringEquals: { 'aws:SourceArn': trailArn } },
      }),
    );
    logs.bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudTrailWritesLogs',
        effect: iam.Effect.ALLOW,
        principals: [cloudTrailService],
        actions: ['s3:PutObject'],
        resources: [logs.bucket.arnForObjects(`AWSLogs/${identity.accountId}/*`)],
        conditions: {
          StringEquals: {
            'aws:SourceArn': trailArn,
            's3:x-amz-acl': 'bucket-owner-full-control',
          },
        },
      }),
    );

    const trail = new cloudtrail.CfnTrail(this, 'Trail', {
      trailName,
      s3BucketName: logs.bucket.bucketName,
      isLogging: true,
      isMultiRegionTrail: config.trail.multiRegion,
      includeGlobalServiceEvents: true,
      enableLogFileValidation: true,
      // Management events only: who created, changed, deleted or signed in. The first copy
      // delivered to S3 is free. No data events and no CloudWatch Logs copy: both cost money.
      eventSelectors: [{ includeManagementEvents: true, readWriteType: 'All' }],
    });
    // The bucket must already accept CloudTrail's writes when the trail is created.
    if (logs.bucket.policy) {
      trail.node.addDependency(logs.bucket.policy);
    }

    // ---- budget ----------------------------------------------------------------------------
    const subscribers = config.alertEmail
      ? [{ subscriptionType: 'EMAIL', address: config.alertEmail }]
      : [];
    if (subscribers.length === 0) {
      Annotations.of(this).addWarningV2(
        'imswarnil:budget-without-alerts',
        'alertEmail is not set ("alert_email" in aws-identity.json), so the budget has no alerts. ' +
          'Set it before Phase 4.',
      );
    }
    new budgets.CfnBudget(this, 'MonthlyBudget', {
      budget: {
        budgetName: names.shared('monthly'),
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: config.budget.monthlyUsd, unit: 'USD' },
        // Count usage before credits. On the Free Plan credits pay for everything, so a
        // budget that subtracts them would read 0 until the day the credits run out.
        costTypes: { includeCredit: false, includeRefund: false },
      },
      notificationsWithSubscribers: subscribers.length
        ? config.budget.alertAtPercent.map((percent) => ({
            notification: {
              notificationType: 'ACTUAL',
              comparisonOperator: 'GREATER_THAN',
              threshold: percent,
              thresholdType: 'PERCENTAGE',
            },
            subscribers,
          }))
        : undefined,
    });

    // ---- outputs (plain values, nothing exported to other stacks) -----------------------------
    new CfnOutput(this, 'AgentRoleArn', { value: this.agentRole.roleArn });
    new CfnOutput(this, 'LogsBucketName', { value: logs.bucket.bucketName });
    new CfnOutput(this, 'TrailArn', { value: trail.attrArn });

    // ---- cdk-nag: each exception by its exact ID, with its reason ---------------------------
    Validations.of(this.boundary).acknowledge(
      {
        id: 'AwsSolutions-IAM5[Action::*]',
        reason:
          'A permissions boundary is a ceiling, not a grant: it must allow every action so ' +
          'that only its Deny statements limit a role.',
      },
      {
        id: 'AwsSolutions-IAM5[Resource::*]',
        reason: 'Same ceiling: it applies to every resource. The Deny statements do the work.',
      },
    );
    acknowledgeReadOnlyFindings(agent, identity);
    Validations.of(logs).acknowledge({
      id: 'AwsSolutions-S1',
      reason:
        'This is the log bucket. Access logs for it would need a second bucket and would ' +
        'mostly record CloudTrail writing to it. Management events on the bucket are in the ' +
        'trail itself.',
    });
  }
}
