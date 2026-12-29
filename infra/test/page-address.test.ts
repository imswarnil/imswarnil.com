import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as vm from 'node:vm';

/**
 * The CloudFront Function is not a module: CloudFront calls handler() itself. So the test loads
 * the file the way CloudFront does, as a script, and calls the handler with an event.
 */
const source = fs.readFileSync(
  path.join(__dirname, '..', 'lib', 'edge', 'page-address.js'),
  'utf8',
);
const sandbox: { handler?: (event: unknown) => any } = {};
vm.runInNewContext(`${source}\nthis.handler = handler;`, sandbox);

function ask(uri: string): any {
  return sandbox.handler!({ request: { method: 'GET', uri, querystring: {}, headers: {} } });
}

test('a page address is read from its index file', () => {
  assert.equal(ask('/').uri, '/index.html');
  assert.equal(ask('/privacy/').uri, '/privacy/index.html');
  assert.equal(ask('/courses/first/').uri, '/courses/first/index.html');
});

test('a file is left alone', () => {
  for (const uri of [
    '/favicon.svg',
    '/og/default.png',
    '/robots.txt',
    '/404.html',
    '/.well-known/security.txt',
    '/_astro/page.abc123.css',
  ]) {
    const result = ask(uri);
    assert.equal(result.statusCode, undefined, uri);
    assert.equal(result.uri, uri);
  }
});

test('a page asked for without its last slash is sent to the one address it has', () => {
  for (const [from, to] of [
    ['/privacy', '/privacy/'],
    ['/courses/first', '/courses/first/'],
    ['/v1.2/notes', '/v1.2/notes/'],
  ]) {
    const result = ask(from);
    assert.equal(result.statusCode, 301, from);
    assert.equal(result.headers.location.value, to);
  }
});

test('the redirect can never point at another site', () => {
  for (const uri of [
    '//example.com',
    '//example.com/a',
    '/a//example.com',
    '/\\example.com',
    '/%5Cexample.com',
    '/a b',
    '/a\r\nSet-Cookie: x=1',
    '/a?b',
    '/@example.com',
    '/a:b',
  ]) {
    const result = ask(uri);
    assert.equal(result.statusCode, undefined, `no redirect for ${JSON.stringify(uri)}`);
    assert.equal(result.uri, uri, 'the request goes on untouched, and ends as "not found"');
  }
});

test('the function stays inside what the CloudFront runtime allows', () => {
  assert.ok(Buffer.byteLength(source) < 10 * 1024, 'CloudFront Functions are limited to 10 KB');
  assert.doesNotMatch(source, /\b(require|import|export|async|await|fetch)\b/);
});
