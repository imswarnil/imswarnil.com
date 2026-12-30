import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Template } from 'aws-cdk-lib/assertions';
import { build, configWith, resourcesOfType } from './helpers';

const { staging, backend, app } = build({
  staging: { ...configWith().staging!, siteAddress: 'https://staging.example' },
});

test('staging is a second copy: its own bucket and tables, never indexed', () => {
  assert.doesNotThrow(() => app.synth(), 'the security checks pass');
  const site = JSON.stringify(Template.fromStack(staging!.site).toJSON());
  assert.ok(site.includes('imswarnil-staging') && site.includes('noindex'));
  const tables = (stack: typeof backend) =>
    resourcesOfType(Template.fromStack(stack!), 'AWS::DynamoDB::Table')
      .map((t) => t.Properties.TableName)
      .sort();
  assert.deepEqual(tables(staging!.backend), [
    'imswarnil-community-staging',
    'imswarnil-messages-staging',
    'newsletter-staging',
  ]);
  assert.deepEqual(tables(backend), ['imswarnil-community', 'imswarnil-messages', 'newsletter']);
});

test('the accounts are the login’s: each stage finds its own, and makes none', () => {
  for (const [stack, stage] of [
    [backend!, 'prod'],
    [staging!.backend!, 'staging'],
  ] as const) {
    const template = Template.fromStack(stack);
    assert.equal(resourcesOfType(template, 'AWS::Cognito::UserPool').length, 0);
    const found = Object.values(template.findParameters('*'))
      .map((p) => String(p.Default))
      .filter((name) => name.includes('/login/'));
    assert.deepEqual(found.sort(), [
      `/imswarnil/${stage}/login/client-id`,
      `/imswarnil/${stage}/login/pool-id`,
    ]);
    const routes = resourcesOfType(template, 'AWS::ApiGatewayV2::Route');
    assert.ok(!routes.some((r) => r.Properties.RouteKey.includes('/auth/')));
  }
});
