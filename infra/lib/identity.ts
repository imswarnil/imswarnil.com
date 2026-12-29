/**
 * The one place the CDK app learns which AWS project it belongs to.
 *
 * Everything comes from aws-identity.json at the repo root: the same file the guard hook and
 * scripts/assert-account.sh read. The account and Region are never taken from the environment
 * (no CDK_DEFAULT_ACCOUNT, no AWS_REGION), so a wrong sign-in cannot move a stack.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface AwsIdentity {
  readonly project: string;
  readonly accountId: string;
  readonly region: string;
  /** Where budget alerts go. Kept here and not in config.ts: the repo is public. */
  readonly alertEmail: string | null;
  /** Where the hidden test copy answers. Not in config.ts either: it is not for visitors. */
  readonly stagingAddress: string | null;
  readonly allowedRegions: readonly string[];
  readonly allowedProfiles: readonly string[];
  readonly forbiddenAccountIds: readonly string[];
}

export const IDENTITY_FILE = path.join(__dirname, '..', '..', 'aws-identity.json');

export function loadIdentity(file: string = IDENTITY_FILE): AwsIdentity {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  const accountId = String(raw.project_account_id ?? '');
  const region = String(raw.region ?? '');
  if (!/^\d{12}$/.test(accountId)) {
    throw new Error(`${file}: project_account_id must be 12 digits. Refusing to go on.`);
  }
  if (!/^[a-z]{2}-[a-z]+-\d$/.test(region)) {
    throw new Error(`${file}: region is missing or malformed. Refusing to go on.`);
  }
  const alertEmail = raw.alert_email ?? null;
  if (alertEmail !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(alertEmail))) {
    throw new Error(`${file}: alert_email is not an email address. Refusing to go on.`);
  }
  const stagingAddress = raw.staging_address ?? null;
  if (stagingAddress !== null && !/^https:\/\/[a-z0-9.-]+$/.test(String(stagingAddress))) {
    throw new Error(
      `${file}: staging_address must be like https://example.com. Refusing to go on.`,
    );
  }
  const list = (key: string): string[] =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]).map(String) : [];
  return {
    project: String(raw.project ?? ''),
    accountId,
    region,
    alertEmail: alertEmail === null ? null : String(alertEmail),
    stagingAddress: stagingAddress === null ? null : String(stagingAddress),
    allowedRegions: list('allowed_regions'),
    allowedProfiles: list('allowed_profiles'),
    forbiddenAccountIds: list('forbidden_account_ids'),
  };
}

/**
 * A tripwire, not a source of truth. When the CDK CLI runs this app it puts the account it is
 * signed in to in CDK_DEFAULT_ACCOUNT. If that is any account but the project's, stop before a
 * single template is written. Running the app directly (tests, synth:offline) sets neither
 * variable and passes.
 */
export function assertCredentialsMatch(
  identity: AwsIdentity,
  env: Record<string, string | undefined> = process.env,
): void {
  const signedIn = env.CDK_DEFAULT_ACCOUNT;
  if (signedIn && signedIn !== identity.accountId) {
    throw new Error(
      `Wrong AWS sign-in: the CDK CLI is using account ${signedIn}, but this app only ever ` +
        `works in ${identity.accountId}. Run it with --profile ${identity.allowedProfiles[0]}.`,
    );
  }
  const profile = env.AWS_PROFILE ?? env.AWS_DEFAULT_PROFILE;
  if (profile && !identity.allowedProfiles.includes(profile)) {
    throw new Error(
      `AWS_PROFILE is '${profile}', which is not one of this project's profiles ` +
        `(${identity.allowedProfiles.join(', ')}).`,
    );
  }
}
