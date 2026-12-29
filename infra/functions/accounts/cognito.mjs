/**
 * Accounts in Amazon Cognito, and the list of people for the admin panel.
 * Every Cognito call here is one a signed-out or signed-in person may make: none needs a
 * permission, so the function's role has none for Cognito.
 */
import {
  AssociateSoftwareTokenCommand,
  ConfirmForgotPasswordCommand,
  ConfirmSignUpCommand,
  ForgotPasswordCommand,
  GetUserCommand,
  InitiateAuthCommand,
  ResendConfirmationCodeCommand,
  RespondToAuthChallengeCommand,
  RevokeTokenCommand,
  SetUserMFAPreferenceCommand,
  SignUpCommand,
  VerifySoftwareTokenCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DeleteItemCommand, ScanCommand } from '@aws-sdk/client-dynamodb';
import { AccountError } from './core.mjs';

/** @type {Record<string, string>} */
const REASON_OF = {
  NotAuthorizedException: 'wrong',
  UserNotFoundException: 'wrong',
  UserNotConfirmedException: 'unconfirmed',
  CodeMismatchException: 'code',
  ExpiredCodeException: 'code',
  EnableSoftwareTokenMFAException: 'code',
  InvalidPasswordException: 'password',
  InvalidParameterException: 'wrong',
  TooManyRequestsException: 'slow',
  LimitExceededException: 'slow',
  TooManyFailedAttemptsException: 'slow',
};

/** What a token says about itself. Read only after Cognito has accepted the token. @param {string} token */
function claims(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

/**
 * @param {Pick<import('@aws-sdk/client-cognito-identity-provider').CognitoIdentityProviderClient, 'send'>} client
 * @param {{ clientId: string, issuer: string }} pool
 * @returns {import('./core.mjs').Users}
 */
export function makeUsers(client, { clientId, issuer }) {
  /** @template T @param {Promise<T>} call @returns {Promise<T>} */
  const ask = async (call) => {
    try {
      return await call;
    } catch (error) {
      const reason = error instanceof Error ? REASON_OF[error.name] : undefined;
      if (reason) throw new AccountError(reason);
      throw error;
    }
  };
  /** @param {import('@aws-sdk/client-cognito-identity-provider').AuthenticationResultType | undefined} result */
  const tokens = (result) => {
    if (!result?.AccessToken) throw new AccountError('failed');
    return { access: result.AccessToken, refresh: result.RefreshToken };
  };

  return {
    async signUp(email, password) {
      try {
        await client.send(
          new SignUpCommand({
            ClientId: clientId,
            Username: email,
            Password: password,
            UserAttributes: [{ Name: 'email', Value: email }],
          }),
        );
      } catch (error) {
        // The same answer as for a new address, so nobody can look up who has an account.
        if (error instanceof Error && error.name === 'UsernameExistsException') return;
        await ask(Promise.reject(error));
      }
    },
    async confirm(email, code) {
      await ask(
        client.send(
          new ConfirmSignUpCommand({ ClientId: clientId, Username: email, ConfirmationCode: code }),
        ),
      );
    },
    async resend(email) {
      await ask(
        client.send(new ResendConfirmationCodeCommand({ ClientId: clientId, Username: email })),
      );
    },
    async logIn(email, password) {
      const answer = await ask(
        client.send(
          new InitiateAuthCommand({
            ClientId: clientId,
            AuthFlow: 'USER_PASSWORD_AUTH',
            AuthParameters: { USERNAME: email, PASSWORD: password },
          }),
        ),
      );
      if (answer.ChallengeName === 'SOFTWARE_TOKEN_MFA' && answer.Session)
        return { session: answer.Session };
      return tokens(answer.AuthenticationResult);
    },
    async logInCode(email, session, code) {
      const answer = await ask(
        client.send(
          new RespondToAuthChallengeCommand({
            ClientId: clientId,
            ChallengeName: 'SOFTWARE_TOKEN_MFA',
            Session: session,
            ChallengeResponses: { USERNAME: email, SOFTWARE_TOKEN_MFA_CODE: code },
          }),
        ),
      );
      return tokens(answer.AuthenticationResult);
    },
    async renew(refresh) {
      try {
        const answer = await client.send(
          new InitiateAuthCommand({
            ClientId: clientId,
            AuthFlow: 'REFRESH_TOKEN_AUTH',
            AuthParameters: { REFRESH_TOKEN: refresh },
          }),
        );
        return tokens(answer.AuthenticationResult);
      } catch (error) {
        if (error instanceof Error && REASON_OF[error.name] === 'wrong') return null;
        throw error;
      }
    },
    async check(access) {
      // Cognito takes tokens of any user pool in the Region, so this pool's own comes first.
      const said = claims(access);
      if (said.iss !== issuer || said.client_id !== clientId || said.token_use !== 'access')
        return null;
      try {
        const user = await client.send(new GetUserCommand({ AccessToken: access }));
        const email = user.UserAttributes?.find(({ Name }) => Name === 'email')?.Value ?? '';
        // Cognito has just accepted this very token, so its signature holds for the groups too.
        const groups = Array.isArray(said['cognito:groups']) ? said['cognito:groups'] : [];
        const secondStep = user.UserMFASettingList?.includes('SOFTWARE_TOKEN_MFA') ?? false;
        return { email, groups, secondStep };
      } catch (error) {
        if (error instanceof Error && REASON_OF[error.name] === 'wrong') return null;
        throw error;
      }
    },
    async logOut(refresh) {
      await client.send(new RevokeTokenCommand({ ClientId: clientId, Token: refresh }));
    },
    async forgot(email) {
      await ask(client.send(new ForgotPasswordCommand({ ClientId: clientId, Username: email })));
    },
    async reset(email, code, password) {
      await ask(
        client.send(
          new ConfirmForgotPasswordCommand({
            ClientId: clientId,
            Username: email,
            ConfirmationCode: code,
            Password: password,
          }),
        ),
      );
    },
    async startSecondStep(access) {
      const answer = await ask(
        client.send(new AssociateSoftwareTokenCommand({ AccessToken: access })),
      );
      return answer.SecretCode ?? '';
    },
    async finishSecondStep(access, code) {
      const answer = await ask(
        client.send(new VerifySoftwareTokenCommand({ AccessToken: access, UserCode: code })),
      );
      if (answer.Status !== 'SUCCESS') throw new AccountError('code');
      await ask(
        client.send(
          new SetUserMFAPreferenceCommand({
            AccessToken: access,
            SoftwareTokenMfaSettings: { Enabled: true, PreferredMfa: true },
          }),
        ),
      );
    },
  };
}

/**
 * @param {Pick<import('@aws-sdk/client-dynamodb').DynamoDBClient, 'send'>} client
 * @param {string} table
 * @returns {import('./core.mjs').People}
 */
export function makePeople(client, table) {
  return {
    async list(cursor) {
      const page = await client.send(
        new ScanCommand({
          TableName: table,
          Limit: 500,
          FilterExpression: 'begins_with(pk, :sub)',
          // Never the token that deletes a person: the panel has no use for it.
          ProjectionExpression: 'pk, email, createdAt, welcomedAt',
          ExpressionAttributeValues: { ':sub': { S: 'sub#' } },
          ExclusiveStartKey: cursor ? { pk: { S: `sub#${cursor}` } } : undefined,
        }),
      );
      const last = page.LastEvaluatedKey?.pk?.S;
      return {
        people: (page.Items ?? []).map((item) => ({
          id: (item.pk?.S ?? '').slice('sub#'.length),
          email: item.email?.S ?? '',
          createdAt: item.createdAt?.S ?? '',
          welcomed: item.welcomedAt !== undefined,
        })),
        next: last?.startsWith('sub#') ? last.slice('sub#'.length) : undefined,
      };
    },
    async remove(id) {
      await client.send(
        new DeleteItemCommand({ TableName: table, Key: { pk: { S: `sub#${id}` } } }),
      );
    },
  };
}
