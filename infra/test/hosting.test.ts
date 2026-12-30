import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';
import { config } from '../lib/config';
import { build, identity, onlyResource, statements } from './helpers';

const staging = () => {
  const { staging } = build({
    staging: { ...config.staging!, siteAddress: 'https://staging.example.com' },
  });
  assert.ok(staging);
  return staging.hosting;
};

test('staging on Amplify: the API comes first, then the "not found" page, and nothing is built', () => {
  const stack = staging();
  assert.equal(stack.stackName, 'imswarnil-hosting-staging');
  assert.equal(stack.region, identity.region);
  assert.equal(stack.terminationProtection, true);
  const template = Template.fromStack(stack);
  const { Properties: app } = onlyResource(template, 'AWS::Amplify::App');
  assert.equal(app.Platform, 'WEB');
  assert.equal(app.Repository, undefined);
  assert.equal(app.CustomRules.length, 2);
  assert.deepEqual(app.CustomRules[1], {
    Source: '/<*>',
    Target: '/404.html',
    Status: '404-200',
  });
  assert.equal(app.CustomRules[0].Source, '/api/<*>');
  assert.equal(app.CustomRules[0].Status, '200');
  assert.match(JSON.stringify(app.CustomRules[0].Target), /https:\/\/.*\/api\/<\*>/);
  const branch = onlyResource(template, 'AWS::Amplify::Branch').Properties;
  assert.equal(branch.EnableAutoBuild, false);
});

test('every response has the security headers, and staging is never indexed', () => {
  const app = onlyResource(Template.fromStack(staging()), 'AWS::Amplify::App').Properties;
  const [every, hashed] = JSON.parse(app.CustomHeaders).customHeaders;
  const headers = Object.fromEntries(every.headers.map((h: any) => [h.key, h.value]));
  assert.equal(every.pattern, '**');
  assert.equal(headers['X-Robots-Tag'], 'noindex');
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.equal(headers['Content-Security-Policy'], "frame-ancestors 'none'");
  assert.match(headers['Strict-Transport-Security'], /max-age=31536000/);
  assert.equal(hashed.pattern, '/_astro/**');
});

test('without an API there is no /api/ path, and an open site says nothing about indexing', () => {
  const { hosting } = build({ site: { ...config.site, indexable: true } });
  const app = onlyResource(Template.fromStack(hosting), 'AWS::Amplify::App').Properties;
  assert.equal(app.CustomRules.length, 1);
  assert.doesNotMatch(app.CustomHeaders, /X-Robots-Tag/);
});

test('the deploy role can send the site to this branch, from its own GitHub environment only', () => {
  const template = Template.fromStack(staging());
  const role = onlyResource(template, 'AWS::IAM::Role').Properties;
  assert.equal(role.RoleName, 'imswarnil-github-web-staging');
  assert.match(JSON.stringify(role.AssumeRolePolicyDocument), /:environment:staging"/);
  const [allowed, ...more] = statements(
    onlyResource(template, 'AWS::IAM::Policy').Properties.PolicyDocument,
  );
  assert.equal(more.length, 0);
  assert.deepEqual(allowed.Action, [
    'amplify:CreateDeployment',
    'amplify:GetJob',
    'amplify:StartDeployment',
  ]);
});
