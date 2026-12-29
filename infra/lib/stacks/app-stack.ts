/**
 * isw-{stage}-app: everything behind the site's /api/ path (docs/adr/0010-app.md).
 *
 *   the table      `newsletter`, the owner's name for it. Meant to outlive everything else here:
 *                  it is kept when the stack goes, and cannot be deleted by accident
 *   the accounts   a Cognito user pool. It checks and keeps the passwords, this code never does
 *   the API        one HTTP API, reached only through the site's own address
 *   newsletter-api adds an address, sends the welcome email, deletes an address. Cannot read
 *   accounts       sign up, log in, log out. Has no permission on the table at all
 *   admin          the admin panel's data. The only public one that reads the list, and only for
 *                  a person in the "admin" group with an authenticator app switched on
 *   push, if on    sends notifications. The owner runs it by hand
 *
 * The stack exists only when the stage's site has an address (lib/config.ts): the emails carry
 * links to it.
 *
 * NOT VALIDATED YET: these policies have not been through IAM Access Analyzer, which is not
 * switched on in the project (docs/aws-project.md 13).
 */
import * as path from 'node:path';
import { Duration, RemovalPolicy, Stack, type StackProps, Validations } from 'aws-cdk-lib';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import type { ProjectConfig, Stage } from '../config';
import { ServiceRole } from '../constructs/service-role';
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
      description: `imswarnil: the newsletter, the accounts and the admin panel (${stage}).`,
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
    const code = lambda.Code.fromAsset(path.join(__dirname, '..', '..', 'functions'));
    const makeFunction = (
      name: string,
      handler: string,
      description: string,
      timeout: Duration,
      environment: Record<string, string>,
    ): { fn: lambda.Function; role: iam.Role } => {
      const functionName = names.staged(stage, name);
      const logGroup = new logs.LogGroup(this, `${name}-log`, {
        logGroupName: `/aws/lambda/${functionName}`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      const { role } = new ServiceRole(this, `${name}-role`, {
        roleName: functionName,
        description,
        assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
        accountId: identity.accountId,
        tags: { stage, component: 'app', dataClass: 'internal' },
      });
      const fn = new lambda.Function(this, name, {
        functionName,
        description,
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,
        handler,
        code,
        role,
        logGroup,
        timeout,
        memorySize: 256,
        environment: {
          ...environment,
        },
      });
      role.addToPrincipalPolicy(
        new iam.PolicyStatement({
          sid: 'WriteItsOwnLog',
          actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
          resources: [logGroup.logGroupArn],
        }),
      );
      // Why the "*": the streams inside the function's own log group are named by Lambda.
      const logId = this.getLogicalId(logGroup.node.defaultChild as logs.CfnLogGroup);
      Validations.of(this).acknowledge({
        id: `AwsSolutions-IAM5[Resource::<${logId}.Arn>]`,
        reason: 'Only the streams inside the function’s own log group, which Lambda names.',
      });
      Validations.of(fn).acknowledge({
        id: 'AwsSolutions-L1',
        reason: 'Node.js 24 is the long-term support release, and the one the tests run on.',
      });
      return { fn, role };
    };

    const pushOn = settings.pushPublicKey !== null;
    const api = makeFunction(
      'newsletter-api',
      'newsletter/api.handler',
      'Adds an address to the newsletter, sends the welcome email, deletes an address.',
      Duration.seconds(10),
      {
        TABLE_NAME: settings.tableName,
        CONTACT_ADDRESS: settings.contactAddress,
        AUTHOR_NAME: settings.authorName,
        SITE_NAME: config.domain,
        SITE_ADDRESS: siteAddress,
        MAIL_FROM: `${settings.authorName} <${settings.from}>`,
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
    api.role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        sid: 'SendAsNoReplyOnly',
        actions: ['ses:SendEmail'],
        resources: [
          `arn:aws:ses:${identity.region}:${identity.accountId}:identity/${config.domain}`,
        ],
        conditions: { StringEquals: { 'ses:FromAddress': settings.from } },
      }),
    );

    // ---- the accounts
    const pool = new cognito.UserPool(this, 'Accounts', {
      userPoolName: names.staged(stage, 'accounts'),
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      // Length is what makes a password strong. Rules about symbols make people write it down.
      passwordPolicy: {
        minLength: 12,
        requireLowercase: false,
        requireUppercase: false,
        requireDigits: false,
        requireSymbols: false,
      },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      userVerification: {
        emailStyle: cognito.VerificationEmailStyle.CODE,
        emailSubject: `Your code for ${config.domain}`,
        emailBody: `Your code is {####}. Type it on ${config.domain} to go on. If you did not ask for it, do nothing.`,
      },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });
    setDataClass(pool, 'personal');
    new cognito.CfnUserPoolGroup(this, 'Admins', {
      userPoolId: pool.userPoolId,
      groupName: 'admin',
      description: 'May open the admin panel. People are added by hand, in AWS only.',
    });
    const client = pool.addClient('Site', {
      userPoolClientName: names.staged(stage, 'site'),
      authFlows: { userPassword: true },
      disableOAuth: true,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
    });
    Validations.of(pool).acknowledge(
      {
        id: 'AwsSolutions-COG1',
        reason: 'At least 12 characters, any characters: the current NIST advice (SP 800-63B).',
      },
      {
        id: 'AwsSolutions-COG2',
        reason:
          'The second step is a choice for readers. The admin panel refuses anyone without it.',
      },
      {
        id: 'AwsSolutions-COG3',
        reason: 'Threat protection needs the Plus plan, which is paid per user from the first one.',
      },
      {
        id: 'AwsSolutions-COG8',
        reason: 'The Plus plan is paid per user from the first one.',
      },
    );
    const poolSettings = {
      USER_POOL_CLIENT_ID: client.userPoolClientId,
      USER_POOL_ISSUER: `https://cognito-idp.${identity.region}.amazonaws.com/${pool.userPoolId}`,
    };
    const accounts = makeFunction(
      'accounts',
      'accounts/api.handler',
      'Sign up, log in, log out. Passwords go straight to Cognito.',
      Duration.seconds(10),
      poolSettings,
    );
    const admin = makeFunction(
      'admin',
      'accounts/api.adminHandler',
      'The data of the admin panel, for admins with a second step only.',
      Duration.seconds(10),
      { ...poolSettings, TABLE_NAME: settings.tableName },
    );
    admin.role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        sid: 'ReadAndRemovePeople',
        actions: ['dynamodb:Scan', 'dynamodb:DeleteItem'],
        resources: [table.tableArn],
      }),
    );

    // ---- the way in: three routes, a few requests a second at most
    const httpApi = new apigw.HttpApi(this, 'Api', {
      apiName: names.staged(stage, 'app'),
      description: 'Reached through /api/ on the site.',
      createDefaultStage: false,
    });
    httpApi.addRoutes({
      path: '/api/v1/auth/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration: new HttpLambdaIntegration('AccountsFunction', accounts.fn),
    });
    httpApi.addRoutes({
      path: '/api/v1/admin/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration: new HttpLambdaIntegration('AdminFunction', admin.fn),
    });
    httpApi.addRoutes({
      path: '/api/{proxy+}',
      methods: [apigw.HttpMethod.ANY],
      integration: new HttpLambdaIntegration('Function', api.fn),
    });
    const stageOfApi = httpApi.addStage('Live', {
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 10, burstLimit: 20 },
    });
    this.apiHost = `${httpApi.apiId}.execute-api.${identity.region}.amazonaws.com`;
    Validations.of(httpApi).acknowledge({
      id: 'AwsSolutions-APIG4',
      reason:
        'Signing up and logging in are for people without a session. The admin routes check the ' +
        'session, the group and the second step themselves, on every request, and are tested for it.',
    });
    Validations.of(stageOfApi).acknowledge({
      id: 'AwsSolutions-APIG1',
      reason:
        'The function writes one line for everything that happens, with no address in it. Access ' +
        'logs would add visitors’ IP addresses to keep.',
    });

    // ---- push notifications: only once there is a key pair
    if (settings.pushPublicKey !== null) {
      // Made by hand as a SecureString, so the private key is never in this repo or a template.
      const parameter = names.parameter(stage, 'newsletter', 'push-private-key');
      const push = makeFunction(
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
  }
}
