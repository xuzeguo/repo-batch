// repo-batch core implementation. Uses only Node built-ins plus the system git via spawnSync.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import chalk from 'chalk';

const require = createRequire(import.meta.url);
const { version } = require('../package.json');

const stripAnsi = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');

const LOG_DIR = path.join(os.homedir(), '.repo-batch');
const DEFAULT_LOG = path.join(LOG_DIR, 'repo-batch.log');
const STAMP_FILE = path.join(LOG_DIR, 'last-run');
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const LOG_BACKUPS = 3;
const BACKUP_PREFIX = 'refs/repo-batch/backup';

function plural(n, singular, pluralForm) {
  return `${n} ${n === 1 ? singular : (pluralForm || `${singular}s`)}`;
}

function usage() {
  process.stdout.write(`
Usage: repoup [directory] [options]

Batch-update the local branches of every Git repository under a directory
to the latest remote state. With no directory, the current directory is used.

Options:
  -d, --depth N      Scan depth, default 1; 0 means the directory itself only
  -n, --dry-run      Print the plan only; no file changes and no fetch
  -f, --force        Force-reset branches that cannot be fast-forwarded.
                     Branch tips and worktree changes are backed up first
      --strict       Only process branches with a configured upstream
  -v, --verbose      Show detailed git command output
  -l, --log FILE     Write logs to FILE (default: ~/.repo-batch/repo-batch.log)
      --no-log       Do not write a log file; terminal output only
      --timeout SEC  Abort a single git command after SEC seconds (default 120,
                     0 disables the limit)
      --fail-on MODE Exit 1 on "error" (default) or on "error or skipped"
  -V, --version      Show the version
  -h, --help         Show this help

Exit codes: 0 done (skips are reported), 1 failure (or skips with --fail-on),
2 bad arguments.

Examples:
  cd ~/code && repoup
  repoup ~/code --dry-run
  repoup ~/code --depth 2

Verify a run actually happened:
  tail -n 40 ~/.repo-batch/repo-batch.log
  cat ~/.repo-batch/last-run
`);
}

function pad(n) { return String(n).padStart(2, '0'); }

function run(argv) {
  const opts = {
    target: '.',
    depth: 1,
    dryRun: false,
    force: false,
    strict: false,
    verbose: false,
    timeout: 120,
    failOn: 'error',
  };
  let logFile = DEFAULT_LOG;

  function now() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  function compact() {
    const d = new Date();
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }
  function appendLog(text) {
    if (!logFile) return;
    try { fs.appendFileSync(logFile, text + '\n'); } catch (_) { /* ignore */ }
  }
  function raw(stream, text) {
    const str = String(text);
    const lines = str.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i] === '' && i === lines.length - 1) continue;
      if (lines[i] === '') {
        (stream === 'err' ? process.stderr : process.stdout).write('\n');
        appendLog('');
      } else {
        (stream === 'err' ? process.stderr : process.stdout).write(lines[i] + '\n');
        appendLog(stripAnsi(`[${now()}] ${lines[i]}`));
      }
    }
  }
  const log = (...a) => raw('out', a.join(' '));
  const warn = (...a) => raw('err', `  ${chalk.yellow('!')} ${a.join(' ')}`);
  const meta = (...a) => appendLog(`[${now()}] ${a.join(' ')}`);

  function die(msg) {
    raw('err', `Error: ${msg}`);
    const e = new Error(msg);
    e.exitCode = 2;
    throw e;
  }
  function exitWith(code) {
    const e = new Error('exit');
    e.exitCode = code;
    throw e;
  }

  function parseArgs(args) {
    let targetSeen = false;
    let endOfOptions = false;
    for (let i = 0; i < args.length; i++) {
      let key = args[i];
      let inline = null;
      if (!endOfOptions) {
        if (key === '--') { endOfOptions = true; continue; }
        if (key.startsWith('--') && key.includes('=')) {
          inline = key.slice(key.indexOf('=') + 1);
          key = key.slice(0, key.indexOf('='));
        } else if (/^-[dl]\S/.test(key)) {
          // Attached short option values, e.g. -d2 or -l/tmp/run.log
          inline = key.slice(2);
          key = key.slice(0, 2);
        }
      }
      const value = () => {
        if (inline !== null) return inline;
        if (i + 1 >= args.length) die(`${key} requires a value`);
        return args[++i];
      };
      switch (key) {
        case '-h': case '--help': usage(); exitWith(0); break;
        case '-V': case '--version': process.stdout.write(`${version}\n`); exitWith(0); break;
        case '-d': case '--depth': opts.depth = value(); break;
        case '-n': case '--dry-run': opts.dryRun = true; break;
        case '-f': case '--force': opts.force = true; break;
        case '--strict': opts.strict = true; break;
        case '-v': case '--verbose': opts.verbose = true; break;
        case '-l': case '--log': logFile = value(); break;
        case '--no-log': logFile = null; break;
        case '--timeout': opts.timeout = value(); break;
        case '--fail-on': opts.failOn = value(); break;
        default:
          if (!endOfOptions && key.startsWith('-')) die(`Unknown option: ${key}`);
          if (targetSeen) die('Only one directory may be specified');
          opts.target = key;
          targetSeen = true;
      }
    }
    if (!/^\d+$/.test(String(opts.depth))) die('--depth must be a non-negative integer');
    if (!/^\d+$/.test(String(opts.timeout))) die('--timeout must be a non-negative integer');
    opts.depth = Number(opts.depth);
    opts.timeout = Number(opts.timeout);
    if (opts.failOn !== 'error' && opts.failOn !== 'skipped') {
      die('--fail-on must be "error" or "skipped"');
    }
    if (!fs.existsSync(opts.target) || !fs.statSync(opts.target).isDirectory()) {
      die(`Directory does not exist: ${opts.target}`);
    }
  }

  function git(wd, args, silentFail = false) {
    const timeoutMs = opts.timeout > 0 ? opts.timeout * 1000 : 0;
    const r = spawnSync('git', ['-C', wd, ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      timeout: timeoutMs,
      windowsHide: true,
    });
    if (r.error) {
      const msg = r.error.code === 'ETIMEDOUT'
        ? `git ${args[0] || ''} timed out after ${opts.timeout}s`
        : r.error.message;
      if (!silentFail) raw('err', msg);
      return { ok: false, stdout: '', stderr: msg, timedOut: r.error.code === 'ETIMEDOUT' };
    }
    const stdout = r.stdout || '';
    const stderr = r.stderr || '';
    if (r.status !== 0) {
      if (!silentFail && (stdout + stderr).trim()) raw('err', (stdout + stderr).trimEnd());
      return { ok: false, stdout, stderr };
    }
    if (opts.verbose && (stdout + stderr).trim()) raw('out', (stdout + stderr).trimEnd());
    return { ok: true, stdout, stderr };
  }

  function canonical(p) {
    try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); }
  }

  function isRepoRoot(d) {
    try {
      if (!fs.existsSync(path.join(d, '.git'))) return false;
    } catch (_) { return false; }
    const r = git(d, ['rev-parse', '--show-toplevel'], true);
    if (!r.ok) return false;
    return canonical(r.stdout.trim()) === canonical(d);
  }

  // Linked worktrees of one repository share a common git dir; use that as the
  // identity so a worktree alias is not processed as if it were a second repo.
  function repoIdentity(d) {
    const r = git(d, ['rev-parse', '--git-common-dir'], true);
    if (!r.ok || !r.stdout.trim()) return '';
    return canonical(path.resolve(d, r.stdout.trim()));
  }

  function collectRepos(root) {
    const found = [];
    const seenIds = new Set();
    const seenDirs = new Set();
    const duplicates = [];

    function add(d) {
      const c = canonical(d);
      const id = repoIdentity(d);
      if (id && seenIds.has(id)) { duplicates.push(c); return false; }
      if (id) seenIds.add(id);
      found.push(c);
      return true;
    }

    function walk(dir, level) {
      const c = canonical(dir);
      if (seenDirs.has(c)) return;
      seenDirs.add(c);
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of entries) {
        if (e.name === '.git') continue;
        const full = path.join(dir, e.name);
        if (!e.isDirectory() && !e.isSymbolicLink()) continue;
        let st;
        try { st = fs.statSync(full); } catch (_) { continue; }
        if (!st.isDirectory()) continue;
        if (isRepoRoot(full)) {
          // A repository is a leaf: do not scan its internals, which would
          // otherwise turn submodules and vendored clones into targets.
          add(full);
          continue;
        }
        if (level < opts.depth) walk(full, level + 1);
      }
    }

    if (isRepoRoot(root)) add(root);
    else if (opts.depth > 0) walk(root, 1);
    return { found, duplicates };
  }

  function findWorktree(repo, branch) {
    const r = git(repo, ['worktree', 'list', '--porcelain', '-z'], true);
    if (!r.ok) return '';
    const want = `branch refs/heads/${branch}`;
    let current = '';
    for (const token of r.stdout.split('\0')) {
      if (token === '') { current = ''; continue; }
      if (token.startsWith('worktree ')) { current = token.slice('worktree '.length); continue; }
      if (token === want && current) return current;
    }
    return '';
  }

  function worktreeDirty(wt) {
    const r = git(wt, ['status', '--porcelain', '--untracked-files=no'], true);
    return r.ok && r.stdout.trim().length > 0;
  }

  const RUN_STAMP = compact();

  const stats = {
    repos: 0, updated: 0, upToDate: 0, planned: 0,
    skipAhead: 0, skipDiverged: 0, skipNoUp: 0, skipMissing: 0,
    skipDirty: 0, skipStale: 0, failed: 0,
    backups: 0, stashes: 0,
  };

  function backupTip(repo, branch, sha) {
    const ref = `${BACKUP_PREFIX}/${branch}/${RUN_STAMP}`;
    if (!git(repo, ['update-ref', ref, sha], true).ok) return '';
    stats.backups++;
    meta(`${branch}: backup ref ${ref} (restore: git update-ref refs/heads/${branch} ${ref})`);
    return ref;
  }

  function processRepo(repo) {
    const repoName = path.basename(repo);
    const repoStats = {
      processed: 0, updated: 0, planned: 0,
      skipAhead: 0, skipDiverged: 0, skipNoUp: 0, skipMissing: 0,
      skipDirty: 0, skipStale: 0, failed: 0,
      reason: '',
    };

    meta(`Processing ${repoName} (path: ${repo})`);
    log(chalk.cyan(`Processing ${repoName}`));

    function bump(key) {
      repoStats[key]++;
      stats[key]++;
    }

    function fail(reason) {
      repoStats.failed++;
      stats.failed++;
      repoStats.reason = repoStats.reason || reason;
    }

    function runRepo() {
      const remotesRes = git(repo, ['remote'], true);
      const remotes = remotesRes.ok
        ? remotesRes.stdout.split('\n').map(s => s.trim()).filter(Boolean)
        : [];
      if (remotes.length === 0) {
        meta('No remote configured');
        fail('no remote');
        return;
      }

      const failedRemotes = new Set();
      let fetched = 0;
      if (!opts.dryRun) {
        for (const r of remotes) {
          if (git(repo, ['fetch', '--prune', r], true).ok) {
            fetched++;
          } else {
            failedRemotes.add(r);
            meta(`Fetch from ${r} failed`);
          }
        }
        if (fetched === 0) {
          fail('fetch failed');
          return;
        }
      }

      const refs = git(repo, [
        'for-each-ref',
        `--format=%(refname:short)\x1f%(upstream)\x1f%(objectname)`,
        'refs/heads',
      ]);
      if (!refs.ok) {
        meta('Failed to read local branches');
        fail('read branches failed');
        return;
      }

      for (const line of refs.stdout.split('\n')) {
        if (!line) continue;
        const parts = line.split('\x1f');
        const branch = parts[0];
        let upRef = parts[1] || '';
        const obj = parts[2];
        if (!branch || !obj) continue;
        repoStats.processed++;

        if (!upRef) {
          if (opts.strict) {
            meta(`${branch}: no upstream configured, skipped`);
            bump('skipNoUp');
            continue;
          }
          let inferred = '';
          if (git(repo, ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${branch}`], true).ok) {
            inferred = `refs/remotes/origin/${branch}`;
          } else {
            const candidates = remotes
              .map(r => `refs/remotes/${r}/${branch}`)
              .filter(ref => git(repo, ['show-ref', '--verify', '--quiet', ref], true).ok);
            if (candidates.length === 1) inferred = candidates[0];
            else if (candidates.length > 1) {
              meta(`${branch}: multiple remotes have a branch with this name, skipped`);
              bump('skipNoUp');
              continue;
            }
          }
          if (!inferred) {
            meta(`${branch}: no upstream and no same-name remote branch, skipped`);
            bump('skipNoUp');
            continue;
          }
          upRef = inferred;
          meta(`${branch}: inferred upstream ${upRef.replace(/^refs\/remotes\//, '')}`);
        }

        const upDisplay = upRef.replace(/^refs\/remotes\//, '').replace(/^refs\/heads\//, '');
        const remoteName = upRef.startsWith('refs/remotes/')
          ? upRef.slice('refs/remotes/'.length).split('/')[0]
          : '';
        if (remoteName && failedRemotes.has(remoteName)) {
          meta(`${branch}: upstream ${upDisplay} is on an unreachable remote, skipped`);
          bump('skipStale');
          continue;
        }

        const upRes = git(repo, ['rev-parse', '--verify', `${upRef}^{commit}`], true);
        if (!upRes.ok) {
          meta(`${branch}: upstream ${upDisplay} does not exist, skipped`);
          bump('skipMissing');
          continue;
        }
        const upSha = upRes.stdout.trim();

        let relation = 'same';
        let ahead = 0;
        let behind = 0;
        if (obj !== upSha) {
          if (git(repo, ['merge-base', '--is-ancestor', obj, upSha], true).ok) {
            relation = 'behind';
          } else {
            const counts = git(repo, ['rev-list', '--left-right', '--count', `${obj}...${upSha}`], true);
            if (counts.ok) {
              const nums = counts.stdout.trim().split(/\s+/).map(Number);
              ahead = nums[0] || 0;
              behind = nums[1] || 0;
            }
            relation = behind === 0 ? 'ahead' : 'diverged';
          }
        }

        if (relation === 'same') {
          meta(`${branch}: already up to date`);
          stats.upToDate++;
          continue;
        }

        let detail;
        if (relation === 'behind') {
          detail = `behind ${upDisplay}`;
        } else if (relation === 'ahead') {
          detail = `local branch is ${plural(ahead, 'commit')} ahead of ${upDisplay}`;
        } else {
          detail = `diverged from ${upDisplay} (local ${ahead}, remote ${behind})`;
        }

        if (relation !== 'behind') {
          if (!opts.force) {
            meta(`${branch}: ${detail}; cannot fast-forward, skipped`);
            if (relation === 'ahead') bump('skipAhead');
            else bump('skipDiverged');
            continue;
          }
          meta(`${branch}: ${detail}; force reset to ${upDisplay}`);
        }

        if (opts.dryRun) {
          const action = relation === 'behind' ? 'fast-forward' : 'force-reset';
          meta(`${branch}: planned ${action} to ${upDisplay} (${upSha.slice(0, 8)})`);
          repoStats.planned++;
          stats.planned++;
          continue;
        }

        const forceReset = relation !== 'behind';
        const action = forceReset ? 'force reset' : 'fast-forward';
        const doneText = forceReset ? 'force-reset to' : 'fast-forwarded to';

        if (forceReset) {
          const ref = backupTip(repo, branch, obj);
          if (!ref) {
            meta(`${branch}: could not create a backup ref, refusing to force-reset`);
            fail('backup failed');
            continue;
          }
        }

        const wt = findWorktree(repo, branch);
        if (wt) {
          if (forceReset) {
            if (worktreeDirty(wt)) {
              const stashed = git(wt, ['stash', 'push', '-m', `repo-batch backup ${RUN_STAMP} ${branch}`], true);
              if (!stashed.ok) {
                meta(`${branch}: could not back up working tree changes, refusing to force-reset`);
                fail('stash failed');
                continue;
              }
              stats.stashes++;
              meta(`${branch}: working tree changes stashed (git stash list)`);
            }
            const res = git(wt, ['reset', '--hard', upSha]);
            if (res.ok) {
              meta(`${branch}: ${doneText} ${upDisplay}`);
              repoStats.updated++;
              stats.updated++;
            } else {
              meta(`${branch}: force reset failed in worktree ${wt}`);
              fail('reset failed');
            }
          } else {
            const res = git(wt, ['merge', '--ff-only', upRef]);
            if (res.ok) {
              meta(`${branch}: ${doneText} ${upDisplay}`);
              repoStats.updated++;
              stats.updated++;
            } else if (worktreeDirty(wt)) {
              meta(`${branch}: worktree ${wt} has uncommitted changes, skipped`);
              bump('skipDirty');
            } else {
              meta(`${branch}: ${action} failed in worktree ${wt}`);
              fail('merge failed');
            }
          }
        } else {
          const args = [
            'update-ref', '-m', `repo-batch: ${forceReset ? 'force' : 'ff'} to ${upDisplay}`,
            `refs/heads/${branch}`, upSha,
          ];
          if (!forceReset) args.push(obj);
          const res = git(repo, args);
          if (res.ok) {
            meta(`${branch}: ${doneText} ${upDisplay}`);
            repoStats.updated++;
            stats.updated++;
          } else {
            meta(`${branch}: failed to update ref`);
            fail('update-ref failed');
          }
        }
      }
    }

    runRepo();
    stats.repos++;

    const skipped = [];
    if (repoStats.skipAhead) skipped.push(`${repoStats.skipAhead} local-ahead`);
    if (repoStats.skipDiverged) skipped.push(`${repoStats.skipDiverged} diverged`);
    if (repoStats.skipNoUp) skipped.push(`${repoStats.skipNoUp} no-upstream`);
    if (repoStats.skipMissing) skipped.push(`${repoStats.skipMissing} upstream-missing`);
    if (repoStats.skipDirty) skipped.push(`${repoStats.skipDirty} uncommitted-changes`);
    if (repoStats.skipStale) skipped.push(`${repoStats.skipStale} unreachable-remote`);

    const countText = `${plural(repoStats.processed, 'branch', 'branches')} processed`;
    const actionText = opts.dryRun
      ? (repoStats.planned ? `${plural(repoStats.planned, 'branch', 'branches')} would be updated` : 'already up to date')
      : (repoStats.updated ? `${plural(repoStats.updated, 'branch', 'branches')} updated` : 'already up to date');
    const skipText = skipped.length ? `; skipped: ${skipped.join(', ')}` : '';
    const mark = chalk.gray('  ↳ ');

    if (repoStats.failed === 0 && skipped.length === 0) {
      log(mark + chalk.green(`${countText}, ${repoName}: ${actionText}`));
      return { ok: true };
    }
    if (repoStats.failed === 0) {
      log(mark + chalk.yellow(`${countText}, ${repoName}: ${actionText}${skipText}`));
      return { ok: true };
    }
    const reasonText = repoStats.reason ? ` (${repoStats.reason})` : '';
    log(mark + chalk.red(`${countText}, ${repoName} failed${reasonText}${skipText}`));
    return { ok: false };
  }

  // ---------- Main flow ----------
  try {
    parseArgs(argv);
  } catch (e) {
    if (e && typeof e.exitCode === 'number') return e.exitCode;
    throw e;
  }

  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (_) { /* ignore */ }

  function rotateLog(file) {
    try {
      if (fs.statSync(file).size < MAX_LOG_BYTES) return;
      const rotated = `${file}.${compact()}`;
      fs.renameSync(file, rotated);
      const dir = path.dirname(file);
      const base = path.basename(file);
      const backups = fs.readdirSync(dir)
        .filter(n => n.startsWith(`${base}.`) && n !== base)
        .sort()
        .reverse();
      for (const name of backups.slice(LOG_BACKUPS)) fs.unlinkSync(path.join(dir, name));
    } catch (_) { /* ignore */ }
  }

  if (logFile) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      rotateLog(logFile);
      fs.appendFileSync(logFile, '');
    } catch (_) {
      warn('Could not write to log file; file logging disabled');
      logFile = null;
    }
  }

  const ROOT = fs.realpathSync(opts.target);
  const RUN_ID = `${RUN_STAMP}-${process.pid}`;
  const START = Date.now();
  const gitVersion = spawnSync('git', ['--version'], { encoding: 'utf8' });
  let user = process.env.USER || 'unknown';
  try { user = os.userInfo().username; } catch (_) { /* ignore */ }

  meta(`===== Run started [${RUN_ID}] =====`);
  meta(`Command: repoup@${version}`);
  meta(`User: ${user}  Host: ${os.hostname()}  PID: ${process.pid}`);
  meta(`Target directory: ${ROOT}`);
  meta(`Options: depth=${opts.depth} dry-run=${opts.dryRun ? 1 : 0} force=${opts.force ? 1 : 0} strict=${opts.strict ? 1 : 0} verbose=${opts.verbose ? 1 : 0} timeout=${opts.timeout} fail-on=${opts.failOn}`);
  meta(`Node: ${process.version}  Git: ${(gitVersion.stdout || '').trim()}`);
  meta(`Log file: ${logFile || '(disabled)'}`);

  const { found: repos, duplicates } = collectRepos(ROOT);
  const dupText = duplicates.length
    ? ` (ignored ${plural(duplicates.length, 'linked worktree alias', 'linked worktree aliases')})`
    : '';
  log(chalk.gray(`Found ${plural(repos.length, 'Git repository', 'Git repositories')}${dupText}`));
  meta(`Scanned directory: ${ROOT} (depth ${opts.depth})`);
  if (duplicates.length) meta(`Skipped worktree aliases: ${duplicates.join(', ')}`);
  if (opts.dryRun) meta('dry-run: no fetch will be performed; using existing remote-tracking refs');
  if (opts.force) log(chalk.yellow('! --force enabled; branch tips and worktree changes are backed up before reset'));

  let successRepos = 0;
  let failedRepos = 0;
  for (const repo of repos) {
    const result = processRepo(repo);
    if (result.ok) successRepos++; else failedRepos++;
  }

  const skippedTotal = stats.skipAhead + stats.skipDiverged + stats.skipNoUp
    + stats.skipMissing + stats.skipDirty + stats.skipStale;

  meta(`Repositories: ${stats.repos}  updated branches: ${stats.updated}  up-to-date: ${stats.upToDate}  no-upstream: ${stats.skipNoUp}  upstream-missing: ${stats.skipMissing}  local-ahead: ${stats.skipAhead}  diverged: ${stats.skipDiverged}  uncommitted-changes: ${stats.skipDirty}  unreachable-remote: ${stats.skipStale}  failed: ${stats.failed}`);
  if (opts.dryRun) meta(`dry-run planned branches: ${stats.planned}`);
  if (stats.backups) meta(`Backup refs created: ${stats.backups} (list: git for-each-ref ${BACKUP_PREFIX})`);
  if (stats.stashes) meta(`Worktree backups: ${stats.stashes} (list: git stash list)`);

  const CODE = failedRepos > 0
    ? 1
    : (opts.failOn === 'skipped' && skippedTotal > 0 ? 1 : 0);
  const DURATION = Math.round((Date.now() - START) / 1000);
  meta(`===== Run finished [${RUN_ID}] exit=${CODE}, duration=${DURATION}s =====`);

  log('');
  const summary = `Repositories: ${successRepos} succeeded, ${failedRepos} failed`;
  log(failedRepos === 0 ? chalk.bold.green(summary) : chalk.bold.red(summary));
  if (skippedTotal) {
    log(chalk.gray(`  branches skipped: ${skippedTotal} (details in the log file)`));
  }
  if (stats.backups || stats.stashes) {
    log(chalk.gray(`  backups: ${stats.backups} ref(s) under ${BACKUP_PREFIX}, ${stats.stashes} stash(es)`));
  }

  try {
    fs.writeFileSync(
      STAMP_FILE,
      `${now()}  exit=${CODE}  dir=${ROOT}  log=${logFile || 'none'}\n`
    );
  } catch (_) { /* ignore */ }

  return CODE;
}

export { run, usage };
