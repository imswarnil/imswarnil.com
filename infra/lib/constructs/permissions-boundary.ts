/**
 * The permissions boundary every role in this project carries (docs/brief.md section 12).
 *
 * A boundary grants nothing. It is a ceiling: whatever a role's own policy says, the role can
 * never do what the boundary denies. This one blocks:
 *   - creating IAM users, access keys or console passwords
 *   - removing or editing the boundary, or creating a role without it
 *   - changing or stopping CloudTrail
 *   - making a bucket public
 *   - working outside the project's Regions
 *
 * NOT VALIDATED YET. IAM Access Analyzer's validate-policy could not be called on 2026-12-29
 * (the project is not activated). Manual review and a passing validation are required before
 * this is attached to anything: that is a Phase 4 gate.
 *
 * Open for Phase 4: CloudFormation has to set Block Public Access when it creates a bucket, so
 * the role CDK deploys with cannot carry the DenyPublicBuckets statement as written.
 */
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';

export interface PermissionsBoundaryProps {
  readonly identity: AwsIdentity;
}

export class PermissionsBoundary extends Construct {
  public static readonly POLICY_NAME = names.shared('boundary');

  /** The boundary's ARN, built from its fixed name so that no stack has to export it. */
  public static arn(accountId: string): string {
    return `arn:aws:iam::${accountId}:policy/${PermissionsBoundary.POLICY_NAME}`;
  }

  public readonly policy: iam.ManagedPolicy;

  constructor(scope: Construct, id: string, props: PermissionsBoundaryProps) {
    super(scope, id);
    const { identity } = props;
    const selfArn = PermissionsBoundary.arn(identity.accountId);

    this.policy = new iam.ManagedPolicy(this, 'Policy', {
      managedPolicyName: PermissionsBoundary.POLICY_NAME,
      description:
        'Ceiling for every role in the imswarnil project. Grants nothing; see the Deny statements.',
      statements: [
        new iam.PolicyStatement({
          // Why "*": a boundary is not a grant. It must allow everything a role might be given,
          // so that only the Deny statements below limit it. The role's own policy still decides.
          sid: 'CeilingNotAGrant',
          effect: iam.Effect.ALLOW,
          actions: ['*'],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          // Why "*": the Region rule covers every service. 'unspecified' is copied from AWS's
          // own Region policy for projects, which treats some global calls that way.
          sid: 'DenyOutsideProjectRegions',
          effect: iam.Effect.DENY,
          actions: ['*'],
          resources: ['*'],
          conditions: {
            StringNotEquals: {
              'aws:RequestedRegion': [...identity.allowedRegions, 'unspecified'],
            },
          },
        }),
        new iam.PolicyStatement({
          // Why "*": no user, key or password may exist anywhere in the project.
          sid: 'DenyUsersAndKeys',
          effect: iam.Effect.DENY,
          actions: [
            'iam:CreateUser',
            'iam:CreateAccessKey',
            'iam:CreateLoginProfile',
            'iam:UpdateLoginProfile',
            'iam:CreateServiceSpecificCredential',
            'iam:UploadSSHPublicKey',
          ],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          // Why "*": the boundary may not be taken off any role or user.
          sid: 'DenyBoundaryRemoval',
          effect: iam.Effect.DENY,
          actions: ['iam:DeleteRolePermissionsBoundary', 'iam:DeleteUserPermissionsBoundary'],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          // Why "*": any role created or re-bounded by a bounded role must carry this boundary.
          sid: 'DenyRolesWithoutBoundary',
          effect: iam.Effect.DENY,
          actions: ['iam:CreateRole', 'iam:PutRolePermissionsBoundary'],
          resources: ['*'],
          conditions: { StringNotEquals: { 'iam:PermissionsBoundary': selfArn } },
        }),
        new iam.PolicyStatement({
          sid: 'DenyBoundaryEdits',
          effect: iam.Effect.DENY,
          actions: [
            'iam:CreatePolicyVersion',
            'iam:DeletePolicy',
            'iam:DeletePolicyVersion',
            'iam:SetDefaultPolicyVersion',
          ],
          resources: [selfArn],
        }),
        new iam.PolicyStatement({
          // Why "*": every trail, now and later.
          sid: 'DenyCloudTrailChanges',
          effect: iam.Effect.DENY,
          actions: [
            'cloudtrail:DeleteTrail',
            'cloudtrail:StopLogging',
            'cloudtrail:UpdateTrail',
            'cloudtrail:PutEventSelectors',
            'cloudtrail:PutInsightSelectors',
          ],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          // Why "*": every bucket, now and later.
          sid: 'DenyPublicBuckets',
          effect: iam.Effect.DENY,
          actions: [
            's3:PutAccountPublicAccessBlock',
            's3:PutBucketPublicAccessBlock',
            's3:PutBucketAcl',
            's3:PutObjectAcl',
            's3:PutObjectVersionAcl',
          ],
          resources: ['*'],
        }),
      ],
    });
  }
}
