/**
 * A role for a program (a function, a workflow, the agent). Never for a person: AWS manages
 * human access in this project type.
 *
 * It always carries the project's permissions boundary and the five tags, so a role cannot be
 * added later without them (docs/brief.md section 12).
 */
import { Duration } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { applyTags, type TagSet } from '../tagging';
import { PermissionsBoundary } from './permissions-boundary';

export interface ServiceRoleProps {
  readonly roleName: string;
  readonly description: string;
  readonly assumedBy: iam.IPrincipal;
  /** The project's account, used to find the boundary by its fixed name. */
  readonly accountId: string;
  readonly tags: TagSet;
  /** Pass the policy object when the role sits in the same stack as the boundary. */
  readonly boundary?: iam.IManagedPolicy;
  readonly maxSessionDuration?: Duration;
}

export class ServiceRole extends Construct {
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: ServiceRoleProps) {
    super(scope, id);
    const boundary =
      props.boundary ??
      iam.ManagedPolicy.fromManagedPolicyArn(
        this,
        'Boundary',
        PermissionsBoundary.arn(props.accountId),
      );
    this.role = new iam.Role(this, 'Role', {
      roleName: props.roleName,
      description: props.description,
      assumedBy: props.assumedBy,
      permissionsBoundary: boundary,
      maxSessionDuration: props.maxSessionDuration ?? Duration.hours(1),
    });
    applyTags(this, props.tags);
  }
}
