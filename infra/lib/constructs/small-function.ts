/**
 * The only way a Lambda function is made in this project: small, on ARM, with a role of its own
 * that can write its own log and nothing else. Whoever makes one adds the few rights it needs.
 * It runs only when something calls it, and costs nothing in between.
 */
import * as path from 'node:path';
import { Duration, RemovalPolicy, Stack, Validations } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import type { Stage } from '../config';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { ServiceRole } from './service-role';

export interface SmallFunctionProps {
  readonly identity: AwsIdentity;
  readonly stage: Stage;
  /** Short name: the function and its role are both called imswarnil-{name}[-staging]. */
  readonly name: string;
  /** Like newsletter/api.handler, from infra/functions. */
  readonly handler: string;
  readonly description: string;
  readonly timeout: Duration;
  readonly environment: Record<string, string>;
}

export class SmallFunction extends Construct {
  public readonly fn: lambda.Function;
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: SmallFunctionProps) {
    super(scope, id);
    const { identity, stage, name, description } = props;
    const functionName = names.staged(stage, name);
    const logGroup = new logs.LogGroup(this, 'Log', {
      logGroupName: `/aws/lambda/${functionName}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.role = new ServiceRole(this, 'Role', {
      roleName: functionName,
      description,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      accountId: identity.accountId,
      tags: { stage, component: 'app', dataClass: 'internal' },
    }).role;
    this.fn = new lambda.Function(this, 'Function', {
      functionName,
      description,
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      handler: props.handler,
      code: lambda.Code.fromAsset(path.join(__dirname, '..', '..', 'functions')),
      role: this.role,
      logGroup,
      timeout: props.timeout,
      memorySize: 256,
      environment: props.environment,
    });
    this.role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        sid: 'WriteItsOwnLog',
        actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
        resources: [logGroup.logGroupArn],
      }),
    );
    // Why the "*": the streams inside the function's own log group are named by Lambda.
    const stack = Stack.of(this);
    const logId = stack.getLogicalId(logGroup.node.defaultChild as logs.CfnLogGroup);
    Validations.of(stack).acknowledge({
      id: `AwsSolutions-IAM5[Resource::<${logId}.Arn>]`,
      reason: 'Only the streams inside the function’s own log group, which Lambda names.',
    });
    Validations.of(this.fn).acknowledge({
      id: 'AwsSolutions-L1',
      reason: 'Node.js 24 is the long-term support release, and the one the tests run on.',
    });
  }
}
