import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'bin', 'repoup.js');

function run(args, cwd = root) {
  return spawnSync(process.execPath, [bin, ...args], {
    cwd,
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

function gitRaw(cwd, args) {
  return spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
}

function commit(dir, args, message) {
  git(dir, ['-c', 'user.name=T', '-c', 'user.email=t@e.com', 'commit', '-m', message, ...args]);
}

function initRemote(dir) {
  const remote = path.join(dir, 'remote.git');
  const seed = path.join(dir, 'seed');
  fs.mkdirSync(seed, { recursive: true });
  git(dir, ['init', '--bare', '-q', '-b', 'main', 'remote.git']);
  git(seed, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(seed, 'a.txt'), 'v1\n');
  git(seed, ['add', '-A']);
  commit(seed, [], 'v1');
  git(seed, ['remote', 'add', 'origin', remote]);
  git(seed, ['push', '-q', '-u', 'origin', 'main']);
  return { remote, seed };
}

function appendCommit(repo, file, text, message) {
  fs.appendFileSync(path.join(repo, file), `${text}\n`);
  git(repo, ['add', '-A']);
  commit(repo, [], message);
}

function emptyCommit(repo, message) {
  commit(repo, ['--allow-empty'], message);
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

test('--help lists the supported options and exits with 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage: repoup/);
  for (const opt of ['--dry-run', '--force', '--strict', '--timeout', '--fail-on', '--no-log']) {
    assert.match(r.stdout, new RegExp(opt.replace('-', '\\-')));
  }
});

test('--version prints the version and exits with 0', () => {
  const r = run(['--version']);
  const expected = require('../package.json').version;
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), expected);
});

test('invalid arguments exit with 2', () => {
  for (const args of [['--not-an-option'], ['--depth', 'x'], ['--timeout', 'x'], ['--fail-on', 'bogus']]) {
    const r = run(args);
    assert.equal(r.status, 2, `expected exit 2 for ${args.join(' ')}`);
    assert.match(r.stderr, /Error:/);
  }
});

test('more than one directory is rejected', (t) => {
  const dir = makeTemp(t);
  const a = path.join(dir, 'a');
  const b = path.join(dir, 'b');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  const r = run([a, b, '--no-log']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Only one directory/);
});

test('-- stops option parsing and the next word becomes the directory', (t) => {
  const dir = makeTemp(t);
  const r = run([dir, '--no-log', '--', '--not-an-option']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Only one directory/);
});

test('attached short option values are accepted', (t) => {
  const dir = makeTemp(t);
  const r = run([`-d0`, dir, '--no-log']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Found 0 Git repositories/);
});

test('an empty directory completes with zero counts', (t) => {
  const dir = makeTemp(t);
  const r = run([dir, '--no-log']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Found 0 Git repositories/);
  assert.match(r.stdout, /Repositories: 0 succeeded, 0 failed/);
});

test('fast-forwards a behind branch, reports updated, and logs the detail', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'behind');

  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const log = path.join(dir, 'run.log');
  const r = run([projects, '-l', log]);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch processed, behind: 1 branch updated/);
  assert.match(r.stdout, /Repositories: 1 succeeded, 0 failed/);
  assert.equal(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
  assert.match(fs.readFileSync(log, 'utf8'), /fast-forwarded to origin\/main/);
});

test('an up-to-date repository is reported as already up to date, not updated', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const projects = projectsDir(dir);
  cloneInto(projects, remote, 'fresh');

  const r = run([projects, '--no-log']);
  assert.equal(r.status, 0);
  assert.doesNotMatch(r.stdout, /updated/);
  assert.match(r.stdout, /1 branch processed, fresh: already up to date/);
});

test('--dry-run reports a plan without touching refs', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'dryrun');

  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);
  git(repo, ['fetch', '-q', 'origin']);

  const before = git(repo, ['rev-parse', 'main']);
  const log = path.join(dir, 'run.log');
  const r = run([projects, '--dry-run', '--timeout', '0', '-l', log]);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch would be updated/);
  assert.match(fs.readFileSync(log, 'utf8'), /dry-run planned branches: 1/);
  assert.equal(git(repo, ['rev-parse', 'main']), before);
});

test('a local-ahead branch is skipped with exit 0, or 1 with --fail-on skipped', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'ahead');
  emptyCommit(repo, 'local only');

  const r = run([projects, '--no-log']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /skipped: 1 local-ahead/);
  assert.equal(git(repo, ['rev-list', '--count', 'origin/main..main']), '1');

  const strict = run([projects, '--no-log', '--fail-on=skipped']);
  assert.equal(strict.status, 1);
});

test('a true divergence is reported with local and remote counts', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  cloneInto(projects, remote, 'diverged');
  emptyCommit(path.join(projects, 'diverged'), 'local side');

  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const log = path.join(dir, 'run.log');
  const r = run([projects, '-l', log]);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /skipped: 1 diverged/);
  assert.match(
    fs.readFileSync(log, 'utf8'),
    /diverged from origin\/main \(local 1, remote 1\); cannot fast-forward, skipped/
  );
});

test('--force aligns a diverged branch and keeps a backup ref', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'diverged');
  emptyCommit(repo, 'local side');
  const before = git(repo, ['rev-parse', 'main']);

  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const r = run([projects, '--force', '--no-log']);

  assert.equal(r.status, 0);
  assert.match(r.stdout, /1 branch updated/);
  assert.equal(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
  const backups = git(repo, ['for-each-ref', '--format=%(objectname)', 'refs/repo-batch/backup/main']);
  assert.ok(backups.split('\n').includes(before), 'pre-force commit should be kept as a backup ref');
  assert.match(r.stdout, /backups: 1 ref/);
});

test('--force stashes uncommitted worktree changes before resetting', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'diverged');
  emptyCommit(repo, 'local side');
  fs.writeFileSync(path.join(repo, 'draft.txt'), 'work in progress\n');
  git(repo, ['add', 'draft.txt']);
  fs.appendFileSync(path.join(repo, 'a.txt'), 'dirty\n');

  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const r = run([projects, '--force', '--no-log']);
  assert.equal(r.status, 0, r.stderr + r.stdout);

  assert.equal(gitRaw(repo, ['status', '--porcelain']).stdout.trim(), '');
  assert.doesNotMatch(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), /dirty/);
  const stash = git(repo, ['stash', 'list']);
  assert.match(stash, /repo-batch backup/);
  assert.match(r.stdout, /1 stash/);
});

test('a dirty worktree blocks a fast-forward and is reported as skipped', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'dirty');

  fs.appendFileSync(path.join(repo, 'a.txt'), 'local edit\n');
  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['push', '-q', 'origin', 'main']);

  const r = run([projects, '--no-log']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /skipped: 1 uncommitted-changes/);
  assert.match(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), /local edit/);
  assert.notEqual(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
});

test('a repository without a remote is reported as failed', (t) => {
  const dir = makeTemp(t);
  const repo = path.join(dir, 'no-remote');
  git(dir, ['init', '-q', '-b', 'main', repo]);
  emptyCommit(repo, 'initial');

  const log = path.join(dir, 'run.log');
  const r = run([repo, '--depth', '0', '-l', log]);

  assert.equal(r.status, 1);
  assert.match(r.stdout, /failed \(no remote\)/);
  assert.match(fs.readFileSync(log, 'utf8'), /No remote configured/);
});

test('an unreachable remote fails the repository instead of acting on stale refs', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'broken');
  git(repo, ['remote', 'set-url', 'origin', path.join(dir, 'does-not-exist.git')]);

  const r = run([projects, '--no-log']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /failed \(fetch failed\)/);
});

test('--strict skips branches without an upstream and exits 0', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'strict');
  git(repo, ['checkout', '-q', '-b', 'localonly']);
  git(repo, ['branch', '-D', 'main']);

  const r = run([projects, '--strict', '--no-log']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /skipped: 1 no-upstream/);
  assert.match(r.stdout, /already up to date/);
});

test('updates a branch that is not checked out without touching HEAD', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  git(seed, ['checkout', '-q', '-b', 'feat']);
  appendCommit(seed, 'b.txt', 'feat v1', 'feat v1');
  git(seed, ['push', '-q', 'origin', 'feat']);
  git(seed, ['checkout', '-q', 'main']);

  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'multi');
  git(repo, ['branch', '--track', 'feat', 'origin/feat']);
  git(repo, ['checkout', '-q', '-b', 'other']);

  appendCommit(seed, 'a.txt', 'v2', 'v2');
  git(seed, ['checkout', '-q', 'feat']);
  appendCommit(seed, 'b.txt', 'feat v2', 'feat v2');
  git(seed, ['push', '-q', 'origin', 'feat']);
  git(seed, ['checkout', '-q', 'main']);
  git(seed, ['push', '-q', 'origin', 'main']);

  const headBefore = git(repo, ['rev-parse', 'HEAD']);
  const r = run([projects, '--no-log']);

  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(repo, ['rev-parse', 'feat']), git(repo, ['rev-parse', 'origin/feat']));
  assert.equal(git(repo, ['rev-parse', 'main']), git(repo, ['rev-parse', 'origin/main']));
  assert.equal(git(repo, ['rev-parse', 'HEAD']), headBefore);
  assert.match(r.stdout, /2 branches updated/);
});

test('fast-forwards a branch checked out in a linked worktree and dedupes the worktree', (t) => {
  const dir = makeTemp(t);
  const { remote, seed } = initRemote(dir);
  git(seed, ['checkout', '-q', '-b', 'feat']);
  appendCommit(seed, 'b.txt', 'feat v1', 'feat v1');
  git(seed, ['push', '-q', 'origin', 'feat']);
  git(seed, ['checkout', '-q', 'main']);

  const projects = projectsDir(dir);
  const repo = cloneInto(projects, remote, 'wt');
  const wtPath = path.join(projects, 'wt space');
  git(repo, ['worktree', 'add', '-q', wtPath, '-b', 'feat']);

  git(seed, ['checkout', '-q', 'feat']);
  appendCommit(seed, 'b.txt', 'feat v2', 'feat v2');
  git(seed, ['push', '-q', 'origin', 'feat']);
  git(seed, ['checkout', '-q', 'main']);

  const r = run([projects, '--no-log']);

  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /Found 1 Git repository \(ignored 1 linked worktree alias\)/);
  assert.equal(git(wtPath, ['rev-parse', 'HEAD']), git(repo, ['rev-parse', 'origin/feat']));
  assert.match(r.stdout, /Repositories: 1 succeeded, 0 failed/);
});

test('--depth controls scanning and repositories are not entered', (t) => {
  const dir = makeTemp(t);
  const { remote } = initRemote(dir);
  const rootDir = path.join(dir, 'scan');
  fs.mkdirSync(path.join(rootDir, 'group', 'deep'), { recursive: true });
  git(dir, ['clone', '-q', remote, path.join(rootDir, 'group', 'deep', 'repo')]);
  git(dir, ['clone', '-q', remote, path.join(rootDir, 'top')]);
  git(dir, ['init', '-q', '-b', 'main', path.join(rootDir, 'top', 'nested')]);

  const shallow = run(['-d1', rootDir, '--no-log']);
  assert.equal(shallow.status, 0);
  assert.match(shallow.stdout, /Found 1 Git repository/);
  assert.doesNotMatch(shallow.stdout, /deep/);

  const deep = run(['--depth=3', rootDir, '--no-log']);
  assert.equal(deep.status, 0, deep.stderr + deep.stdout);
  assert.match(deep.stdout, /Found 2 Git repositories/);
  assert.match(deep.stdout, /Repositories: 2 succeeded, 0 failed/);
});
