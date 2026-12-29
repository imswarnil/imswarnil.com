/**
 * Two entry points on one set of rules (core.mjs): `handler` for people's accounts, and
 * `adminHandler` for the admin panel. They run as two functions with two roles, so the one that
 * anybody can call has no way to read the list of people.
 */
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { toRequest } from '../newsletter/api.mjs';
import { log, setting } from '../newsletter/aws.mjs';
import { makePeople, makeUsers } from './cognito.mjs';
import { handle } from './core.mjs';

/** @typedef {import('../newsletter/api.mjs').ApiEvent & { cookies?: string[] }} ApiEvent */

/** @type {import('./core.mjs').Users | undefined} */
let users;
const base = () => ({
  users: (users ??= makeUsers(new CognitoIdentityProviderClient({}), {
    clientId: setting('USER_POOL_CLIENT_ID'),
    issuer: setting('USER_POOL_ISSUER'),
  })),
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

/** @type {import('./core.mjs').People | undefined} */
let people;
/** @param {ApiEvent} event */
export const adminHandler = (event) => {
  people ??= makePeople(new DynamoDBClient({}), setting('TABLE_NAME'));
  return answer(event, { ...base(), people });
};
