import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'next-version.sh');

/** A small repo of its own, and a stand-in for GitHub's command that knows what staging has. */
function world(stagingHasIt = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imswarnil-version-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'gh'),
    `#!/bin/sh\ncase "$2" in *statuses) echo ${stagingHasIt} ;; *) echo 7 ;; esac\n`,
    { mode: 0o755 },
  );
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  git('init', '-q');
  const commit = () => git('commit', '-q', '--allow-empty', '-m', 'x');
  commit();
  const ask = (env: Record<string, string>) => {
    const run = spawnSync('bash', [SCRIPT], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'o/r',
        SIZE: 'patch',
        GO_BACK_TO: '',
        ...env,
      },
    });
    const out = Object.fromEntries(
      run.stdout
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    );
    return { ok: run.status === 0, why: run.stderr, ...out } as Record<string, any>;
  };
  return { git, commit, ask };
}

test('staging gets no number, and the first release is 1.0.0', () => {
  const { ask } = world();
  assert.equal(ask({ TARGET: 'staging' }).new, 'false');
  const first = ask({ TARGET: 'production' });
  assert.deepEqual([first.version, first.previous, first.new], ['v1.0.0', '', 'true']);
});

test('the next number follows the highest one, by size', () => {
  const { git, commit, ask } = world();
  for (const tag of ['v1.9.0', 'v1.10.2', 'vnext', 'v2.0.0-beta']) git('tag', tag);
  commit();
  const next = (size: string) => ask({ TARGET: 'production', SIZE: size }).version;
  assert.deepEqual(['patch', 'minor', 'major'].map(next), ['v1.10.3', 'v1.11.0', 'v2.0.0']);
  assert.ok(!ask({ TARGET: 'production', SIZE: 'huge' }).ok);
});

test('what staging does not have cannot go live, and one commit is released once', () => {
  assert.match(world(false).ask({ TARGET: 'production' }).why, /staging does not have/);
  const { git, ask } = world();
  git('tag', 'v1.0.0');
  assert.match(ask({ TARGET: 'production' }).why, /already released as v1\.0\.0/);
});

test('going back finds the old commit and makes no new release', () => {
  const { git, commit, ask } = world();
  git('tag', 'v1.0.0');
  const old = git('rev-parse', 'HEAD');
  commit();
  const back = ask({ TARGET: 'production', GO_BACK_TO: 'v1.0.0' });
  assert.deepEqual([back.commit, back.version, back.new], [old, 'v1.0.0', 'false']);
  for (const bad of ['v9.9.9', '1.0.0', '$(id)', 'main'])
    assert.ok(!ask({ TARGET: 'production', GO_BACK_TO: bad }).ok, bad);
});
