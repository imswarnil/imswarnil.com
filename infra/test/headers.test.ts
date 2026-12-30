import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';
import { every, headersFile } from '../../edge/headers.js';
import { build, onlyResource } from './helpers';

/** What CloudFront has a setting for, and no text of the header. */
const SETTINGS: Record<string, string> = {
  'Strict-Transport-Security': '31536000',
  'X-Content-Type-Options': 'ContentTypeOptions',
};

test('Cloudflare sends the headers that CloudFront would, and hides only staging', () => {
  const policy = onlyResource(
    Template.fromStack(build().staging!.site),
    'AWS::CloudFront::ResponseHeadersPolicy',
  );
  const given = JSON.stringify(policy.Properties);
  for (const [name, value] of Object.entries(every(false)))
    assert.ok(given.includes(SETTINGS[name] ?? value), `${name}: ${value}`);
  assert.match(headersFile(false), /X-Robots-Tag: noindex/);
  assert.doesNotMatch(headersFile(true), /X-Robots-Tag/);
});
