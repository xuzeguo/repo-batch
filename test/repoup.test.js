'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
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

function makeTemp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoup-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function initRemote(dir) {
  const remote = path.join(dir, 'remote.git');
  const seed = path.join(dir, 'seed');
  fs.mkdirSync(seed, { recursive: true });
  git(dir, ['init', '--bare', '-q', '-b', 'main', 'remote.git']);
  git(seed, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(seed, 'a.txt'), 'v1\n');
  git(seed, ['add', '-A']);
  git(seed, ['-c', 'user.name=T', '-c', 'user.email=t@e.com', 'commit', '-qm', 'v1']);
  git(seed, ['remote', 'add', 'origin', remote]);
  git(seed, ['push', '-q', '-u', 'origin', 'main']);
  return { remote, seed };
}

function commitFile(repo, message) {
  fs.appendFileSync(path.join(repo, 'a.txt'), `${message}\n`);
  git(repo, ['add', '-A']);
  git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@e.com', 'commit', '-qm', message]);
}

function emptyCommit(repo, message) {
  git(repo, ['-c', 'user.name=T', '-c', 'user.email=t@e.com', 'commit', '-q', '--allow-empty', '-m', message]);
}

function projectsDir(dir) {
  const projects = path.join(dir, 'projects');
  fs.mkdirSync(projects, { recursive: true });
  return projects;
}

function cloneInto(dir, remote, name) {
  const dest = path.join(dir, name);
  git(dir, ['clone', '-q', remote, dest]);
  return dest;
}

test('--help prints usage and exits with 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage: repoup/);
  assert.match(r.stdout, /--dry-run/);
});

test('--version prints the version and exits with 0', () => {
  const r = run(['--version']);
  const expected = require('../package.json').version;
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), expected);
});

test('unknown option exits with 2', () => {
  const r = run(['--not-an-option']);
  assert.equal(r.status, 2);
  assert.match(r.stderr + r.stdout, /Unknown option/);
});

test('empty directory completes with zero counts', () => {
  const empty = path.join(root, 'test', 'fixtures', 'empty');
  fs.mkdirSync(empty, { recursive: true });
  const r = run([empty, '--no-log']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Found 0 Git repositories/);
  assert.match(r.stdout, /Repositories: 0 succeeded, 0 failed/);
});

test('fast-forwards a behind branch and reports success', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'behind');

  commitFile(seed, 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const log = path.join(dir, 'run.log');
  const r = run([projects, '--log', log]);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch processed, behind updated/);
  assert.match(r.stdout, /Repositories: 1 succeeded, 0 failed/);
  assert.equal(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
  assert.match(fs.readFileSync(log, 'utf8'), /fast-forwarded to origin\/main/);
});

test('a local-ahead branch is skipped with a precise reason', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'ahead');
  emptyCommit(repo, 'local only');

  const log = path.join(dir, 'run.log');
  const r = run([projects, '--log', log]);

  assert.equal(r.status, 1);
  assert.match(r.stdout, /skipped: 1 local-ahead/);
  assert.equal(git(repo, ['rev-list', '--count', 'origin/main..main']), '1');
  assert.match(
    fs.readFileSync(log, 'utf8'),
    /local branch is 1 commit ahead of origin\/main; cannot fast-forward, skipped/
  );
});

test('a true divergence is reported with local and remote counts', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'diverged');
  emptyCommit(repo, 'local side');

  commitFile(seed, 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const log = path.join(dir, 'run.log');
  const r = run([projects, '--log', log]);

  assert.equal(r.status, 1);
  assert.match(r.stdout, /skipped: 1 diverged/);
  assert.match(
    fs.readFileSync(log, 'utf8'),
    /diverged from origin\/main \(local 1, remote 1\); cannot fast-forward, skipped/
  );
});

test('--force aligns a diverged branch and exits with 0', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'diverged');
  emptyCommit(repo, 'local side');

  commitFile(seed, 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const r = run([projects, '--force', '--no-log']);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch processed, diverged updated/);
  assert.match(r.stdout, /Repositories: 1 succeeded, 0 failed/);
  assert.equal(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
});

test('a repository without a remote is reported as failed', (t) => {
  const dir = makeTemp(t);
  const repo = path.join(dir, 'no-remote');
  git(dir, ['init', '-q', '-b', 'main', repo]);
  emptyCommit(repo, 'initial');

  const log = path.join(dir, 'run.log');
  const r = run([repo, '--depth', '0', '--log', log]);

  assert.equal(r.status, 1);
  assert.match(r.stdout, /failed \(no remote\)/);
  assert.match(fs.readFileSync(log, 'utf8'), /No remote configured/);
});

test('--strict skips branches without an upstream', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'strict');
  git(repo, ['checkout', '-q', '-b', 'localonly']);
  git(repo, ['branch', '-D', 'main']);

  const log = path.join(dir, 'run.log');
  const r = run([projects, '--strict', '--log', log]);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch processed, strict updated/);
  assert.match(fs.readFileSync(log, 'utf8'), /localonly: no upstream configured, skipped/);
});

test('--dry-run does not change refs and says what would be updated', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'dryrun');

  commitFile(seed, 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);
  git(repo, ['fetch', '-q', 'origin']);

  const localBefore = git(repo, ['rev-parse', 'main']);
  const log = path.join(dir, 'run.log');
  const r = run([projects, '--dry-run', '--log', log]);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch would be updated/);
  assert.match(fs.readFileSync(log, 'utf8'), /dry-run planned branches: 1/);
  assert.equal(git(repo, ['rev-parse', 'main']), localBefore);
  assert.notEqual(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
});
