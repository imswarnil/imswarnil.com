/**
 * Comments, reactions, feedback, guestbook and contact messages (docs/adr/0012-modules.md).
 *
 *   the table        imswarnil-community[-staging]. Kept when the stack goes
 *   community        the public function, on /api/v1/community/. It can write feedback and contact
 *                    messages, and has no right to read one back
 *   community-desk   what the owner decides: approve, hide, tick off, delete a person. No address:
 *                    the console calls it by name
 *
 * Both run only when called. Nothing watches the table and there is no timer.
 */
import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import type { ProjectConfig, Stage } from '../config';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { setDataClass } from '../tagging';
import { SmallFunction } from './small-function';

export interface CommunityProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
  readonly stage: Stage;
  /** Where the site answers, like https://example.com. No slash at the end. */
  readonly siteAddress: string;
  readonly httpApi: apigw.HttpApi;
  /** The readers' user pool, as the accounts function is told about it. */
  readonly userPool: { readonly clientId: string; readonly issuer: string };
}

/** The kinds of partition in the table: functions/community/aws.mjs. */
type Kind = 'PAGE' | 'PERSON' | 'FEEDBACK' | 'CONTACT' | 'MAIL' | 'COUNT';

export class Community extends Construct {
  public readonly table: dynamodb.Table;
  /** The public one. */
  public readonly api: SmallFunction;
  /** The owner's one. */
  public readonly desk: SmallFunction;

  constructor(scope: Construct, id: string, props: CommunityProps) {
    super(scope, id);
    const { identity, config, stage, siteAddress, httpApi, userPool } = props;
    const { authorName, contactAddress, from } = config.newsletter;
    const tableName = names.staged(stage, 'community');

    this.table = new dynamodb.Table(this, 'Table', {
      tableName,
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      // Pay for what is used, and never more than this much of it.
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      maxReadRequestUnits: 100,
      maxWriteRequestUnits: 40,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      // On the daily counters, and on contact messages after a year.
      timeToLiveAttribute: 'expiresAt',
    });
    // What waits for the owner, across all pages. Only items with both keys are in it.
    this.table.addGlobalSecondaryIndex({
      indexName: 'byState',
      partitionKey: { name: 'state', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'at', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
      maxReadRequestUnits: 50,
      maxWriteRequestUnits: 40,
    });
    setDataClass(this.table, 'personal');

    const environment = {
      TABLE_NAME: tableName,
      SITE_NAME: config.domain,
      SITE_ADDRESS: siteAddress,
      CONTACT_ADDRESS: contactAddress,
      AUTHOR_NAME: authorName,
      MAIL_FROM: `${authorName} <${from}>`,
      CONSOLE_ADDRESS: `https://admin.${config.domain}/`,
    };
    this.api = new SmallFunction(this, 'Api', {
      identity,
      stage,
      name: 'community',
      handler: 'community/api.handler',
      description: 'Comments, reactions, feedback, guestbook and contact, for visitors.',
      timeout: Duration.seconds(10),
      environment: {
        ...environment,
        USER_POOL_CLIENT_ID: userPool.clientId,
        USER_POOL_ISSUER: userPool.issuer,
      },
    });
    this.desk = new SmallFunction(this, 'Desk', {
      identity,
      stage,
      name: 'community-desk',
      handler: 'community/desk.handler',
      description: 'What the owner decides about comments and messages. Called by the console.',
      // Deleting everything one person wrote takes the longest.
      timeout: Duration.minutes(1),
      environment,
    });

    // ---- the table: each right only on the kinds of item it is used for
    const { role: visitor } = this.api;
    this.allow(visitor, 'ReadCommentsAndPeople', ['GetItem', 'Query'], ['PAGE', 'PERSON']);
    this.allow(
      visitor,
      'ReadOwnCommentsAndCheckParent',
      ['BatchGetItem', 'ConditionCheckItem'],
      ['PAGE'],
    );
    // Feedback and contact messages can be added here and never read, changed or removed.
    this.allow(
      visitor,
      'AddWhatIsWritten',
      ['PutItem'],
      ['PAGE', 'PERSON', 'FEEDBACK', 'CONTACT', 'MAIL'],
    );
    this.allow(visitor, 'CountAndRemember', ['UpdateItem'], ['PAGE', 'PERSON', 'COUNT']);
    this.allow(visitor, 'DeleteOwn', ['DeleteItem'], ['PAGE', 'PERSON']);

    const { role: owner } = this.desk;
    this.allow(owner, 'FindTheWriter', ['GetItem'], ['PAGE', 'PERSON']);
    this.allow(owner, 'FindWhatOnePersonWrote', ['Query'], ['PERSON', 'MAIL']);
    this.allow(owner, 'Decide', ['UpdateItem'], ['PAGE', 'FEEDBACK', 'CONTACT', 'COUNT']);
    this.allow(owner, 'ForgetAPerson', ['DeleteItem'], ['PAGE', 'PERSON', 'CONTACT', 'MAIL']);

    for (const role of [visitor, owner]) {
      role.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: 'SendAsNoReplyOnly',
          actions: ['ses:SendEmail'],
          resources: [
            `arn:aws:ses:${identity.region}:${identity.accountId}:identity/${config.domain}`,
          ],
          conditions: { StringEquals: { 'ses:FromAddress': from } },
        }),
      );
    }

    httpApi.addRoutes({
      path: '/api/v1/community/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration: new HttpLambdaIntegration('CommunityFunction', this.api.fn),
    });
  }

  /**
   * Let the accounts function write one thing here: the day somebody was last active. It can
   * touch no other attribute, and reads nothing back.
   */
  public letNoteLastActive(role: iam.Role): void {
    this.allow(role, 'NoteLastActive', ['UpdateItem'], ['PERSON'], {
      'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['pk', 'sk', 'lastActive'] },
      StringEqualsIfExists: { 'dynamodb:ReturnValues': 'NONE' },
    });
  }

  /** The table only, never the index: that one is for the console. */
  private allow(
    role: iam.Role,
    sid: string,
    actions: string[],
    kinds: Kind[],
    more: Record<string, Record<string, string | string[]>> = {},
  ): void {
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        sid,
        actions: actions.map((action) => `dynamodb:${action}`),
        resources: [this.table.tableArn],
        conditions: {
          'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': kinds.map((kind) => `${kind}#*`) },
          // "For all values" is also true when there are none, so there have to be some.
          Null: { 'dynamodb:LeadingKeys': 'false' },
          ...more,
        },
      }),
    );
  }
}
