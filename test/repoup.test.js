'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const bin = path.join(root, 'bin', 'repoup.js');

function run(args) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
}

test('--help prints usage and exits with 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage: repoup/);
  assert.match(r.stdout, /--dry-run/);
});

test('--version prints the version and exits with 0', () => {
  const r = run(['--version']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^1\.0\.0\s*$/);
});

test('unknown option exits with 2', () => {
  const r = run(['--not-an-option']);
  assert.equal(r.status, 2);
  assert.match(r.stderr + r.stdout, /Unknown option/);
});

test('empty directory completes with zero counts', () => {
  const empty = path.join(root, 'test', 'fixtures', 'empty');
  require('fs').mkdirSync(empty, { recursive: true });
  const r = run([empty, '--no-log']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Found 0 Git repositories/);
  assert.match(r.stdout, /Repositories: 0 succeeded, 0 failed/);
});
