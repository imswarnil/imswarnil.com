/** The way in from API Gateway to the rules in core.mjs. */
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { makeSeen } from '../community/aws.mjs';
import { toRequest } from '../newsletter/api.mjs';
import { log, setting } from '../newsletter/aws.mjs';
import { makeUsers } from './cognito.mjs';
import { handle } from './core.mjs';

/** @typedef {import('../newsletter/api.mjs').ApiEvent & { cookies?: string[] }} ApiEvent */

/** @type {import('./core.mjs').Users | undefined} */
let users;
/** @type {import('./core.mjs').Deps['seen']} */
let seen;
const base = () => ({
  users: (users ??= makeUsers(new CognitoIdentityProviderClient({}), {
    clientId: setting('USER_POOL_CLIENT_ID'),
    issuer: setting('USER_POOL_ISSUER'),
  })),
  seen: (seen ??= makeSeen(new DynamoDBClient({}), setting('COMMUNITY_TABLE'), log)),
  settings: { secureCookies: true },
  log,
});

/** @param {ApiEvent} event @param {import('./core.mjs').Deps} deps */
async function answer(event, deps) {
  const request = toRequest(event);
  // API Gateway takes the cookies out of the headers and hands them over as a list.
  request.headers = { ...request.headers, cookie: (event.cookies ?? []).join('; ') };
  const { status, ...rest } = await handle(request, deps);
  return { statusCode: status, ...rest };
}

/** @param {ApiEvent} event */
export const handler = (event) => answer(event, base());
