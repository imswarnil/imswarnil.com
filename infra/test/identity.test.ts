import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { assertCredentialsMatch, loadIdentity } from '../lib/identity';
import { names } from '../lib/naming';
import { identity } from './helpers';

function identityFile(content: Record<string, unknown>): string {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'imswarnil-id-')),
    'aws-identity.json',
  );
  fs.writeFileSync(file, JSON.stringify(content));
  return file;
}

test('the identity file names one 12-digit account and one Region', () => {
  assert.match(identity.accountId, /^\d{12}$/);
  assert.equal(identity.region, 'ap-southeast-2');
  assert.deepEqual([...identity.allowedRegions].sort(), ['ap-southeast-2', 'us-east-1']);
  assert.ok(identity.allowedProfiles.includes('imswarnil'));
  assert.ok(!identity.forbiddenAccountIds.includes(identity.accountId));
});

test('the alert address is optional, and must be an address', () => {
  const good = { project_account_id: '123456789012', region: 'ap-southeast-2' };
  assert.equal(loadIdentity(identityFile(good)).alertEmail, null);
  const named = identityFile({ ...good, alert_email: 'alerts@example.com' });
  assert.equal(loadIdentity(named).alertEmail, 'alerts@example.com');
  assert.throws(
    () => loadIdentity(identityFile({ ...good, alert_email: 'nobody' })),
    /alert_email/,
  );
});

test('a missing or malformed account ID stops everything', () => {
  assert.throws(() => loadIdentity(identityFile({ region: 'ap-southeast-2' })), /12 digits/);
  assert.throws(
    () => loadIdentity(identityFile({ project_account_id: 'FILL_ME', region: 'ap-southeast-2' })),
    /12 digits/,
  );
  assert.throws(() => loadIdentity(identityFile({ project_account_id: '123456789012' })), /region/);
});

test('the app refuses to run when the CDK CLI is signed in to another account', () => {
  assert.throws(
    () => assertCredentialsMatch(identity, { CDK_DEFAULT_ACCOUNT: '111111111111' }),
    /Wrong AWS sign-in/,
  );
  for (const other of identity.forbiddenAccountIds) {
    assert.throws(() => assertCredentialsMatch(identity, { CDK_DEFAULT_ACCOUNT: other }));
  }
});

test('the app refuses a profile that is not one of the project profiles', () => {
  assert.throws(() => assertCredentialsMatch(identity, { AWS_PROFILE: 'default' }), /not one of/);
  assert.throws(() => assertCredentialsMatch(identity, { AWS_DEFAULT_PROFILE: 'someoneelse' }));
});

test('the right account, a project profile, or no credentials at all pass', () => {
  assert.doesNotThrow(() => assertCredentialsMatch(identity, {}));
  assert.doesNotThrow(() =>
    assertCredentialsMatch(identity, {
      CDK_DEFAULT_ACCOUNT: identity.accountId,
      AWS_PROFILE: 'imswarnil',
    }),
  );
  assert.doesNotThrow(() => assertCredentialsMatch(identity, { AWS_PROFILE: 'imswarnil-agent' }));
});

test('names follow the patterns in the brief', () => {
  assert.equal(names.shared('logs'), 'imswarnil-logs');
  assert.equal(names.staged('staging', 'site'), 'imswarnil-site-staging');
  assert.equal(
    names.parameter('prod', 'spotify', 'refresh-token'),
    '/imswarnil/prod/spotify/refresh-token',
  );
  assert.equal(
    names.regionalBucket('imswarnil-logs', '123456789012', 'ap-southeast-2'),
    'imswarnil-logs-123456789012-ap-southeast-2-an',
  );
  assert.throws(() => names.shared('Has Spaces'));
  assert.throws(() => names.parameter('staging', 'a/b', 'c'));
});
