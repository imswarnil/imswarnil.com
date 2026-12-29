/**
 * Who is asking, from the two cookies the accounts module sets (accounts/core.mjs).
 *
 * It asks Cognito itself instead of using accounts' own check, because it needs two more things:
 * the person's fixed id (`sub`), and proof that the address is theirs. A signed-in person can
 * change their address in Cognito without proving the new one, and this module sends email to it.
 */
import { GetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { makeUsers } from '../accounts/cognito.mjs';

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

/** The person's id in a token that Cognito has ALREADY accepted. Never call it on any other. @param {string} token */
export const personIn = (token) => {
  const { sub } = claims(token);
  return typeof sub === 'string' && /^[0-9a-f-]{36}$/.test(sub) ? sub : null;
};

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
  const users = makeUsers(client, pool);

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
      // A session older than an hour is renewed on the way, as accounts/core.mjs does it.
      const refresh = cookie(headers.cookie, '__Host-refresh');
      const tokens = refresh ? await users.renew(refresh) : null;
      const renewed = tokens ? await check(tokens.access) : null;
      if (!tokens || !renewed) return null;
      return {
        who: renewed,
        cookies: [
          `__Host-access=${tokens.access}; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax; Secure`,
        ],
      };
    },
  };
}
