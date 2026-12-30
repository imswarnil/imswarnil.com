/**
 * imswarnil-app[-staging]: everything behind the site's /api/ path (docs/adr/0010-app.md).
 *
 *   the table      `newsletter`, the owner's name for it. Meant to outlive everything else here:
 *                  it is kept when the stack goes, and cannot be deleted by accident
 *   the API        one HTTP API, reached only through the site's own address
 *   newsletter-api adds an address, starts its journey, deletes an address. Cannot read or send mail
 *   messages       the emails themselves, clicks, bounces, new videos and posts (constructs/messages.ts)
 *   community      comments and the like, with a table of their own (constructs/community.ts)
 *   push, if on    sends notifications. The owner runs it by hand
 *
 * The accounts are not here: signing in is a project of its own (login.imswarnil.com), whose stack
 * imswarnil-login[-staging] is deployed before this one. This one finds it by two parameters.
 *
 * The stack exists only when the stage's site has an address (lib/config.ts): the emails carry
 * links to it.
 *
 * NOT VALIDATED YET: these policies have not been through IAM Access Analyzer, which is not
 * switched on in the project (docs/aws-project.md 13).
 */
import { Duration, RemovalPolicy, Stack, type StackProps, Validations } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { ProjectConfig, Stage } from '../config';
import { Community } from '../constructs/community';
import { Messages } from '../constructs/messages';
import { SmallFunction } from '../constructs/small-function';
import type { AwsIdentity } from '../identity';
import { names } from '../naming';
import { applyTags, setDataClass } from '../tagging';

export interface AppStackProps extends StackProps {
  readonly identity: AwsIdentity;
  readonly config: ProjectConfig;
  readonly stage: Stage;
  /** Where the site answers, like https://example.com. No slash at the end. */
  readonly siteAddress: string;
}

export class AppStack extends Stack {
  /** Host name of the API, for the site's distribution. */
  public readonly apiHost: string;

  constructor(scope: Construct, id: string, props: AppStackProps) {
    const { identity, config, stage, siteAddress } = props;
    super(scope, id, {
      ...props,
      env: { account: identity.accountId, region: identity.region },
      description: `imswarnil: the newsletter, comments and messages (${stage}).`,
      terminationProtection: true,
    });
    if (!/^https:\/\/[a-z0-9.-]+$/.test(siteAddress)) {
      throw new Error(
        'newsletter.siteAddress must be like https://example.com, with no slash after it.',
      );
    }
    applyTags(this, { stage, component: 'app', dataClass: 'internal' });
    const settings = config.newsletter;

    // ---- the people
    const table = new dynamodb.Table(this, 'People', {
      tableName: settings.tableName,
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      // Pay for what is used, and never more than this much of it.
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      maxReadRequestUnits: 50,
      maxWriteRequestUnits: 20,
      // Any second of the last 35 days can be brought back.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      // Only the daily counters carry this. People stay until they leave.
      timeToLiveAttribute: 'expiresAt',
    });
    setDataClass(table, 'personal');

    // ---- the function behind the API
    const makeFunction = (
      name: string,
      handler: string,
      description: string,
      timeout: Duration,
      environment: Record<string, string>,
    ) =>
      new SmallFunction(this, name, {
        identity,
        stage,
        name,
        handler,
        description,
        timeout,
        environment,
      });

    const pushOn = settings.pushPublicKey !== null;
    const api = makeFunction(
      'newsletter-api',
      'newsletter/api.handler',
      'Adds an address to the newsletter, starts its emails, deletes an address.',
      Duration.seconds(10),
      {
        TABLE_NAME: settings.tableName,
        CONTACT_ADDRESS: settings.contactAddress,
        AUTHOR_NAME: settings.authorName,
        SITE_NAME: config.domain,
        SITE_ADDRESS: siteAddress,
        // The one other place that may add somebody: login.imswarnil.com, or staging's own login.
        LOGIN_ADDRESS: `https://${stage === 'prod' ? 'login' : `login-${stage}`}.${config.domain}`,
        WELCOME_CAP_PER_DAY: String(settings.welcomeCapPerDay),
        PUSH_CAP_PER_DAY: String(settings.pushCapPerDay),
        PUSH_ENABLED: String(pushOn),
      },
    );
    api.role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        // No read of any kind: the public function cannot list the people, even if it is misled.
        sid: 'AddAndDeletePeople',
        actions: ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem'],
        resources: [table.tableArn],
      }),
    );
    // ---- the accounts belong to the login, which has a stack of its own and is deployed first
    const login = (name: string) =>
      ssm.StringParameter.valueForStringParameter(this, names.parameter(stage, 'login', name));
    // ---- the way in: a few requests a second at most
    const httpApi = new apigw.HttpApi(this, 'Api', {
      apiName: names.staged(stage, 'app'),
      description: 'Reached through /api/ on the site.',
      createDefaultStage: false,
    });
    httpApi.addRoutes({
      path: '/api/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration: new HttpLambdaIntegration('Function', api.fn),
    });
    // ---- comments, reactions, feedback, guestbook, contact
    new Community(this, 'Community', {
      identity,
      config,
      stage,
      siteAddress,
      httpApi,
      userPool: {
        clientId: login('client-id'),
        issuer: `https://cognito-idp.${identity.region}.amazonaws.com/${login('pool-id')}`,
      },
    });

    const stageOfApi = httpApi.addStage('Live', {
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 40, burstLimit: 80 },
    });
    this.apiHost = `${httpApi.apiId}.execute-api.${identity.region}.amazonaws.com`;
    Validations.of(httpApi).acknowledge({
      id: 'AwsSolutions-APIG4',
      reason:
        'The newsletter and the contact form are for everybody. What needs a person checks the ' +
        'session itself, on every request, and is tested for it.',
    });
    Validations.of(stageOfApi).acknowledge({
      id: 'AwsSolutions-APIG1',
      reason:
        'The function writes one line for everything that happens, with no address in it. Access ' +
        'logs would add visitors’ IP addresses to keep.',
    });

    let push: SmallFunction | undefined;
    // ---- push notifications: only once there is a key pair
    if (settings.pushPublicKey !== null) {
      // Made by hand as a SecureString, so the private key is never in this repo or a template.
      const parameter = names.parameter(stage, 'newsletter', 'push-private-key');
      push = makeFunction(
        'newsletter-push',
        'newsletter/push.handler',
        'Sends one notification to every browser that said yes. Run by the owner.',
        Duration.minutes(5),
        {
          TABLE_NAME: settings.tableName,
          CONTACT_ADDRESS: settings.contactAddress,
          PUSH_PUBLIC_KEY: settings.pushPublicKey,
          PUSH_KEY_PARAMETER: parameter,
        },
      );
      // Never a second try by itself: people would get the same notification twice.
      push.fn.configureAsyncInvoke({ retryAttempts: 0 });
      push.role.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: 'ReadTheListAndRemoveWhoIsGone',
          actions: ['dynamodb:Scan', 'dynamodb:DeleteItem'],
          resources: [table.tableArn],
        }),
      );
      push.role.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: 'ReadTheSigningKey',
          actions: ['ssm:GetParameter'],
          resources: [`arn:aws:ssm:${identity.region}:${identity.accountId}:parameter${parameter}`],
        }),
      );
    }

    // ---- email journeys, announcements, clicks and bounces
    const messages = new Messages(this, 'Messages', {
      identity,
      config,
      stage,
      siteAddress,
      httpApi,
      peopleTable: table,
      pushFunction: push?.fn,
    });
    // Joining puts one line in the queue. The public function itself cannot send mail.
    messages.allowStart(api);
  }
}
