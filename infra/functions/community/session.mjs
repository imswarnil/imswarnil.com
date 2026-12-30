/**
 * Who is asking, from the two cookies of the login (login.imswarnil.com, a repo of its own).
 *
 * Those cookies are only ever sent to the login's own host, so the pages ask for comments there and
 * its Worker passes the request on. The token is checked with Cognito itself, and the address has
 * to be proven, because this module sends email to it.
 */
import { GetUserCommand, InitiateAuthCommand } from '@aws-sdk/client-cognito-identity-provider';

/** Cognito's ways of saying "not valid any more". */
const REFUSED = [
  'NotAuthorizedException',
  'UserNotFoundException',
  'UserNotConfirmedException',
  'PasswordResetRequiredException',
];

/** @param {string} token @returns {Record<string, unknown>} */
function claims(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) ?? {};
  } catch {
    return {};
  }
}

/** @param {string | undefined} header @param {string} name */
const cookie = (header, name) =>
  (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1) || undefined;

/**
 * @param {Pick<import('@aws-sdk/client-cognito-identity-provider').CognitoIdentityProviderClient, 'send'>} client
 * @param {{ clientId: string, issuer: string }} pool
 * @returns {import('./core.mjs').Deps['session']}
 */
export function makeSession(client, pool) {
  /** @param {string} refresh @returns {Promise<string | null>} */
  const renew = async (refresh) => {
    try {
      const { AuthenticationResult } = await client.send(
        new InitiateAuthCommand({
          ClientId: pool.clientId,
          AuthFlow: 'REFRESH_TOKEN_AUTH',
          AuthParameters: { REFRESH_TOKEN: refresh },
        }),
      );
      return AuthenticationResult?.AccessToken ?? null;
    } catch (error) {
      if (error instanceof Error && REFUSED.includes(error.name)) return null;
      throw error;
    }
  };

  /** @param {string} access @returns {Promise<import('./core.mjs').Who | null>} */
  const check = async (access) => {
    // Cognito takes tokens of any user pool in the Region, so this pool's own comes first.
    const said = claims(access);
    if (said.iss !== pool.issuer || said.client_id !== pool.clientId || said.token_use !== 'access')
      return null;
    try {
      const user = await client.send(new GetUserCommand({ AccessToken: access }));
      const has = Object.fromEntries((user.UserAttributes ?? []).map((a) => [a.Name, a.Value]));
      if (has.email_verified !== 'true' || !has.email || !has.sub) return null;
      return { id: has.sub, email: has.email };
    } catch (error) {
      if (error instanceof Error && REFUSED.includes(error.name)) return null;
      throw error;
    }
  };

  return {
    async whoIs({ headers }) {
      const access = cookie(headers.cookie, '__Host-access');
      const who = access ? await check(access) : null;
      if (who) return { who, cookies: [] };
      // A session older than an hour is renewed on the way, as the login does it.
      const refresh = cookie(headers.cookie, '__Host-refresh');
      const token = refresh ? await renew(refresh) : null;
      const renewed = token ? await check(token) : null;
      if (!renewed) return null;
      return {
        who: renewed,
        cookies: [`__Host-access=${token}; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax; Secure`],
      };
    },
  };
}
