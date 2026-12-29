/** The way in from API Gateway to what a visitor may do (handle in core.mjs). */
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SESv2Client } from '@aws-sdk/client-sesv2';
import { toRequest } from '../newsletter/api.mjs';
import { log, setting } from '../newsletter/aws.mjs';
import { makeMail, makeStore } from './aws.mjs';
import { handle } from './core.mjs';
import { makeSession } from './session.mjs';

/** What both functions of this module are given. */
export const common = () => ({
  store: makeStore(new DynamoDBClient({}), setting('TABLE_NAME')),
  mail: makeMail(new SESv2Client({}), {
    from: setting('MAIL_FROM'),
    replyTo: setting('CONTACT_ADDRESS'),
  }),
  settings: {
    siteName: setting('SITE_NAME'),
    siteAddress: setting('SITE_ADDRESS'),
    contactAddress: setting('CONTACT_ADDRESS'),
    authorName: setting('AUTHOR_NAME'),
    consoleAddress: setting('CONSOLE_ADDRESS'),
  },
  now: () => new Date(),
  log,
});

/** @type {import('./core.mjs').Deps | undefined} */
let deps;
const ready = () =>
  (deps ??= {
    ...common(),
    session: makeSession(new CognitoIdentityProviderClient({}), {
      clientId: setting('USER_POOL_CLIENT_ID'),
      issuer: setting('USER_POOL_ISSUER'),
    }),
  });

/** @param {import('../newsletter/api.mjs').ApiEvent & { cookies?: string[] }} event */
export async function handler(event) {
  const request = toRequest(event);
  // API Gateway takes the cookies out of the headers and hands them over as a list.
  request.headers = { ...request.headers, cookie: (event.cookies ?? []).join('; ') };
  const { status, ...rest } = await handle(request, ready());
  return { statusCode: status, ...rest };
}
