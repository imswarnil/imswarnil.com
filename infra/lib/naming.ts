/**
 * Names, in one place. The patterns are from docs/brief.md section 7:
 *
 *   imswarnil-{thing}[-staging]            things that belong to one stage
 *   imswarnil-{thing}                    things shared by both stages
 *   /imswarnil/{stage}/{service}/{name}  parameters
 *
 * Buckets live in S3's account regional namespace: AWS appends -{account}-{region}-an and
 * reserves the result for this account, so the short prefix is safe.
 */
import { config, type Stage } from './config';

const SEGMENT = /^[a-z][a-z0-9-]*$/;

function segment(value: string, what: string): string {
  if (!SEGMENT.test(value)) {
    throw new Error(`${what} '${value}' must be lower-case letters, digits and hyphens.`);
  }
  return value;
}

export const names = {
  shared: (thing: string): string => `${config.prefix}-${segment(thing, 'name')}`,
  staged: (stage: Stage, thing: string): string =>
    // The real site has the plain name; only the test copy says what it is.
    `${config.prefix}-${segment(thing, 'name')}${stage === 'prod' ? '' : `-${stage}`}`,
  parameter: (stage: Stage, service: string, name: string): string =>
    `/${config.prefix}/${stage}/${segment(service, 'service')}/${segment(name, 'parameter')}`,
  /** The full name S3 gives a bucket created with this prefix in the account regional namespace. */
  regionalBucket: (prefix: string, accountId: string, region: string): string =>
    `${prefix}-${accountId}-${region}-an`,
};
