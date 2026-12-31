/**
 * The messages module (docs/adr/0012-modules.md): email journeys, the announcement of a new video
 * or post, and what became of every message. Nothing here runs by itself but one line a day.
 *
 *   the table        `imswarnil-messages`: journeys, messages, clicks, bounces, settings
 *   the queue        everything the worker does goes through it, two jobs at a time
 *   the timers       one per person per next email, gone after they ran; and the daily one
 *   messages-public  counts a click, hears from YouTube and the blog. Knows no person and cannot send mail
 *   messages-worker  the only one that reads the people and sends these emails
 *   messages-events  writes down what SES reports, and stops the mail to who bounced
 *
 * Why no reserved concurrency: a new project has 10 for all its functions together (read on
 * 2026-12-29), and Lambda keeps 100 unreserved, so reserving any would fail the deploy. The limit
 * on the queue's own side does the same job and has no such rule.
 *
 * NOT VALIDATED YET: like the other policies, these have not been through IAM Access Analyzer.
 */
import { Duration, RemovalPolicy, Stack, Validations } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsDestination } from 'aws-cdk-lib/aws-lambda-destinations';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import type { ProjectConfig, Stage } from '../config';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { setDataClass } from '../tagging';
import { ServiceRole } from './service-role';
import { SmallFunction } from './small-function';

/** How many jobs run side by side. Two is the least the queue's setting takes. */
const WORKERS = 2;
const WORKER_TIMEOUT = Duration.minutes(1);

export interface MessagesProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
  readonly stage: Stage;
  /** Where the site answers, like https://example.com. No slash at the end. */
  readonly siteAddress: string;
  readonly httpApi: apigw.HttpApi;
  /** The newsletter's table. */
  readonly peopleTable: dynamodb.ITable;
  /** The function that sends a notification to every browser. Without it there are only emails. */
  readonly pushFunction?: lambda.IFunction;
}

export class Messages extends Construct {
  public readonly table: dynamodb.Table;
  public readonly queue: sqs.Queue;
  /** Jobs that failed five times, and events that were not recorded. Empty on a good day. */
  public readonly failed: sqs.Queue;
  /** Mail sent with this set reports its bounces and spam reports to this module. */
  public readonly configurationSetName: string;

  constructor(scope: Construct, id: string, props: MessagesProps) {
    super(scope, id);
    const { identity, config, stage, siteAddress, httpApi, peopleTable, pushFunction } = props;
    const stack = Stack.of(this);
    const arn = (service: string, resource: string) =>
      `arn:aws:${service}:${identity.region}:${identity.accountId}:${resource}`;

    // ---- the table
    this.table = new dynamodb.Table(this, 'Table', {
      tableName: names.staged(stage, 'messages'),
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      maxReadRequestUnits: 50,
      maxWriteRequestUnits: 50,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      timeToLiveAttribute: 'expiresAt',
    });
    // For the console: what went out on a day. Only messages carry a day.
    this.table.addGlobalSecondaryIndex({
      indexName: 'byDay',
      partitionKey: { name: 'day', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'at', type: dynamodb.AttributeType.STRING },
      maxReadRequestUnits: 50,
      maxWriteRequestUnits: 50,
    });
    setDataClass(this.table, 'personal');

    // ---- the queue, and where a job goes that failed too often
    const queueSettings = { encryption: sqs.QueueEncryption.SQS_MANAGED, enforceSSL: true };
    this.failed = new sqs.Queue(this, 'Failed', {
      ...queueSettings,
      queueName: names.staged(stage, 'messages-failed'),
      retentionPeriod: Duration.days(14),
    });
    this.queue = new sqs.Queue(this, 'Queue', {
      ...queueSettings,
      queueName: names.staged(stage, 'messages'),
      // AWS advises six times the function's own limit.
      visibilityTimeout: Duration.seconds(WORKER_TIMEOUT.toSeconds() * 6),
      retentionPeriod: Duration.days(4),
      deadLetterQueue: { queue: this.failed, maxReceiveCount: 5 },
    });
    setDataClass(this.failed, 'personal');

    // ---- what SES reports: delivered, bounced, spam, refused. Not opens, which are not true
    const configurationSet = new ses.ConfigurationSet(this, 'Mail', {
      configurationSetName: names.staged(stage, 'messages'),
      suppressionReasons: ses.SuppressionReasons.BOUNCES_AND_COMPLAINTS,
    });
    this.configurationSetName = names.staged(stage, 'messages');
    configurationSet.addEventDestination('Events', {
      // SES can only write to the default bus.
      destination: ses.EventDestination.eventBus(
        events.EventBus.fromEventBusName(this, 'DefaultBus', 'default'),
      ),
      events: [
        ses.EmailSendingEvent.DELIVERY,
        ses.EmailSendingEvent.BOUNCE,
        ses.EmailSendingEvent.COMPLAINT,
        ses.EmailSendingEvent.REJECT,
      ],
    });

    // ---- the timers. The one role they have can put a job in the queue, and nothing else
    const groupName = names.staged(stage, 'messages');
    const group = new scheduler.CfnScheduleGroup(this, 'Timers', { name: groupName });
    const timerRole = new ServiceRole(this, 'TimerRole', {
      roleName: names.staged(stage, 'messages-timers'),
      description: 'Lets the timers of the messages module put a job in its queue.',
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: {
          StringEquals: {
            'aws:SourceAccount': identity.accountId,
            'aws:SourceArn': arn('scheduler', `schedule-group/${groupName}`),
          },
        },
      }),
      accountId: identity.accountId,
      tags: { stage, component: 'app', dataClass: 'internal' },
    }).role;
    timerRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        sid: 'PutAJobInTheQueue',
        actions: ['sqs:SendMessage'],
        resources: [this.queue.queueArn],
      }),
    );
    const daily = new scheduler.CfnSchedule(this, 'Daily', {
      // Named after its stage: CloudFormation takes one name for one, whatever group it is in.
      name: stage === 'staging' ? 'daily' : `daily-${stage}`,
      groupName,
      description: 'Once a day: keep YouTube calling, and look at the feed.',
      scheduleExpression: 'cron(0 9 * * ? *)',
      scheduleExpressionTimezone: 'Europe/Budapest',
      flexibleTimeWindow: { mode: 'OFF' },
      target: {
        arn: this.queue.queueArn,
        roleArn: timerRole.roleArn,
        input: JSON.stringify({ kind: 'daily' }),
      },
    });
    daily.addResourceDependency(group);
    // AWS tries the role when a timer is made, so its rights have to be there first.
    daily.node.addDependency(timerRole);

    // ---- the functions
    const keyParameter = names.parameter(stage, 'messages', 'signing-key');
    // Made by hand as a SecureString. Until it is there, the blog is not listened to.
    const blogSecret = names.parameter(stage, 'ghost', 'webhook-secret');
    const makeFunction = (
      name: string,
      file: string,
      description: string,
      timeout: Duration,
      environment: Record<string, string>,
    ) =>
      new SmallFunction(this, name, {
        identity,
        stage,
        name: `messages-${name}`,
        handler: `messages/${file}.handler`,
        description,
        timeout,
        environment: { MESSAGES_TABLE: this.table.tableName, ...environment },
      });
    /** A right on some of a table's items only, by what their key starts with. */
    const onKeys = (...keys: string[]) => ({
      'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': keys },
    });

    const publicFunction = makeFunction(
      'public',
      'api',
      'Counts a click and sends the reader on. Hears that a video or a post is out.',
      Duration.seconds(10),
      {
        QUEUE_URL: this.queue.queueUrl,
        KEY_PARAMETER: keyParameter,
        BLOG_ADDRESS: config.blogAddress,
        BLOG_SECRET_PARAMETER: blogSecret,
      },
    );
    const worker = makeFunction(
      'worker',
      'worker',
      'Sends the emails of the journeys and the announcements, one job at a time.',
      WORKER_TIMEOUT,
      {
        PEOPLE_TABLE: peopleTable.tableName,
        QUEUE_URL: this.queue.queueUrl,
        QUEUE_ARN: this.queue.queueArn,
        TIMER_GROUP: groupName,
        TIMER_ROLE_ARN: timerRole.roleArn,
        KEY_PARAMETER: keyParameter,
        CONFIGURATION_SET: this.configurationSetName,
        MAIL_FROM: `${config.newsletter.authorName} <${config.newsletter.from}>`,
        CONTACT_ADDRESS: config.newsletter.contactAddress,
        AUTHOR_NAME: config.newsletter.authorName,
        SITE_NAME: config.domain,
        SITE_ADDRESS: siteAddress,
        BLOG_ADDRESS: config.blogAddress,
        WORKERS: String(WORKERS),
        ...(pushFunction ? { PUSH_FUNCTION: pushFunction.functionName } : {}),
      },
    );
    const eventsFunction = makeFunction(
      'events',
      'events',
      'Writes down what SES reports, and stops the mail to an address that bounced.',
      Duration.seconds(10),
      {},
    );

    // ---- the rights
    const allow = (to: SmallFunction, statement: iam.PolicyStatementProps) =>
      to.role.addToPrincipalPolicy(new iam.PolicyStatement(statement));

    allow(publicFunction, {
      // Messages only: the settings, the journeys and who is in them are out of its reach.
      sid: 'FindALinkAndCountAClick',
      actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
      resources: [this.table.tableArn],
      conditions: onKeys('MSG#*'),
    });
    allow(publicFunction, {
      sid: 'TellTheWorkerWhatIsNew',
      actions: ['sqs:SendMessage'],
      resources: [this.queue.queueArn],
    });
    allow(publicFunction, {
      sid: 'ReadTheSigningKey',
      actions: ['ssm:GetParameter'],
      resources: [arn('ssm', `parameter${keyParameter}`)],
    });
    allow(publicFunction, {
      sid: 'ReadTheSecretOfTheBlog',
      actions: ['ssm:GetParameter'],
      resources: [arn('ssm', `parameter${blogSecret}`)],
    });

    allow(eventsFunction, {
      // It writes without reading: an update makes what is not there yet.
      sid: 'WriteDownWhatHappened',
      actions: ['dynamodb:UpdateItem'],
      resources: [this.table.tableArn],
      conditions: onKeys('MSG#*', 'PERSON#*'),
    });

    allow(worker, {
      sid: 'KeepTheMessages',
      actions: ['dynamodb:GetItem', 'dynamodb:Query', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
      resources: [this.table.tableArn],
    });
    allow(worker, {
      sid: 'ReadOnePerson',
      actions: ['dynamodb:GetItem'],
      resources: [peopleTable.tableArn],
      conditions: onKeys('sub#*'),
    });
    allow(worker, {
      // An announcement goes to everybody, so the list is walked, but only its keys can be asked for.
      sid: 'ListTheKeysOfThePeople',
      actions: ['dynamodb:Scan'],
      resources: [peopleTable.tableArn],
      conditions: {
        'ForAllValues:StringEquals': { 'dynamodb:Attributes': ['pk'] },
        StringEquals: { 'dynamodb:Select': 'SPECIFIC_ATTRIBUTES' },
      },
    });
    allow(worker, {
      sid: 'PutMoreJobsInTheQueue',
      actions: ['sqs:SendMessage'],
      resources: [this.queue.queueArn],
    });
    allow(worker, {
      sid: 'SetTimers',
      actions: ['scheduler:CreateSchedule'],
      resources: [arn('scheduler', `schedule/${groupName}/*`)],
    });
    allow(worker, {
      sid: 'GiveTimersTheirRole',
      actions: ['iam:PassRole'],
      resources: [timerRole.roleArn],
      conditions: { StringEquals: { 'iam:PassedToService': 'scheduler.amazonaws.com' } },
    });
    allow(worker, {
      sid: 'SendAsNoReplyOnly',
      actions: ['ses:SendEmail'],
      resources: [
        arn('ses', `identity/${config.domain}`),
        arn('ses', `configuration-set/${this.configurationSetName}`),
      ],
      conditions: { StringEquals: { 'ses:FromAddress': config.newsletter.from } },
    });
    allow(worker, {
      sid: 'ReadTheSigningKey',
      actions: ['ssm:GetParameter'],
      resources: [arn('ssm', `parameter${keyParameter}`)],
    });
    allow(worker, {
      // Made once, by the first run, and never replaced: links in sent emails depend on it.
      sid: 'MakeTheSigningKeyOnce',
      actions: ['ssm:PutParameter'],
      resources: [arn('ssm', `parameter${keyParameter}`)],
      conditions: { StringEquals: { 'ssm:Overwrite': 'false' } },
    });
    if (pushFunction) {
      allow(worker, {
        sid: 'AskForANotification',
        actions: ['lambda:InvokeFunction'],
        resources: [pushFunction.functionArn],
      });
    }
    Validations.of(stack).acknowledge({
      id: `AwsSolutions-IAM5[Resource::${arn('scheduler', `schedule/${groupName}/*`)}]`,
      reason: 'Only the timers in this module’s own group. Each has a name made for one person.',
    });

    // ---- what starts them
    worker.fn.addEventSource(
      new SqsEventSource(this.queue, { batchSize: 1, maxConcurrency: WORKERS }),
    );
    eventsFunction.fn.configureAsyncInvoke({
      retryAttempts: 2,
      onFailure: new SqsDestination(this.failed),
    });
    new events.Rule(this, 'MailEvents', {
      ruleName: names.staged(stage, 'messages-mail-events'),
      description: 'What SES reports about mail sent with this stage’s configuration set.',
      eventPattern: {
        source: ['aws.ses'],
        detailType: [
          'Email Delivered',
          'Email Bounced',
          'Email Complaint Received',
          'Email Rejected',
        ],
        detail: { mail: { tags: { 'ses:configuration-set': [this.configurationSetName] } } },
      },
      targets: [new targets.LambdaFunction(eventsFunction.fn, { deadLetterQueue: this.failed })],
    });
    httpApi.addRoutes({
      path: '/api/v1/go/{proxy+}',
      methods: [apigw.HttpMethod.GET, apigw.HttpMethod.HEAD],
      integration: new HttpLambdaIntegration('MessagesGo', publicFunction.fn),
    });
    httpApi.addRoutes({
      path: '/api/v1/youtube/{proxy+}',
      methods: [apigw.HttpMethod.GET, apigw.HttpMethod.POST],
      integration: new HttpLambdaIntegration('MessagesYoutube', publicFunction.fn),
    });
    httpApi.addRoutes({
      path: '/api/v1/ghost/{proxy+}',
      methods: [apigw.HttpMethod.POST],
      integration: new HttpLambdaIntegration('MessagesGhost', publicFunction.fn),
    });
  }

  /** Lets the newsletter start the welcome journey: functions/messages/start.mjs. */
  public allowStart(from: SmallFunction): void {
    from.fn.addEnvironment('JOURNEY_QUEUE_URL', this.queue.queueUrl);
    from.role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        sid: 'StartTheWelcomeJourney',
        actions: ['sqs:SendMessage'],
        resources: [this.queue.queueArn],
      }),
    );
  }
}
