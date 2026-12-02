'use strict';

// repo-batch core implementation. Uses only Node built-ins plus the system git via spawnSync.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const chalk = require('chalk');

const { version } = require('../package.json');

const stripAnsi = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');

const LOG_DIR = path.join(os.homedir(), '.repo-batch');
const DEFAULT_LOG = path.join(LOG_DIR, 'repo-batch.log');
const STAMP_FILE = path.join(LOG_DIR, 'last-run');

function plural(n, singular, pluralForm) {
  return `${n} ${n === 1 ? singular : (pluralForm || `${singular}s`)}`;
}

function usage() {
  process.stdout.write(`
Usage: repoup [directory] [options]

Batch-update the local branches of every Git repository under a directory
to the latest remote state. With no directory, the current directory is used.

Options:
  -d, --depth N     Scan depth, default 1; 0 means the directory itself only
  -n, --dry-run     Print the plan only; no file changes and no fetch
  -f, --force       Force-reset branches that cannot be fast-forwarded
                    (dangerous: local commits may be lost)
      --strict      Only process branches with a configured upstream
  -v, --verbose     Show detailed git command output
  -l, --log FILE    Write logs to FILE (default: ~/.repo-batch/repo-batch.log)
      --no-log      Do not write a log file; terminal output only
  -V, --version     Show the version
  -h, --help        Show this help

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
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      let key = a, inline = null;
      if (a.startsWith('--') && a.includes('=')) {
        key = a.slice(0, a.indexOf('='));
        inline = a.slice(a.indexOf('=') + 1);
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
        case '--': break;
        default:
          if (a.startsWith('-')) die(`Unknown option: ${a}`);
          if (opts.target !== '.') die('Only one directory may be specified');
          opts.target = a;
      }
    }
    if (!/^\d+$/.test(String(opts.depth))) die('--depth must be a non-negative integer');
    opts.depth = Number(opts.depth);
    if (!fs.existsSync(opts.target) || !fs.statSync(opts.target).isDirectory()) {
      die(`Directory does not exist: ${opts.target}`);
    }
  }

  function git(wd, args, silentFail = false) {
    const r = spawnSync('git', ['-C', wd, ...args], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    if (r.error) {
      if (!silentFail) raw('err', r.error.message);
      return { ok: false, stdout: '', stderr: '' };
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

  function collectRepos(root) {
    const found = [];
    const seen = new Set();
    function add(d) {
      const c = canonical(d);
      if (seen.has(c)) return;
      seen.add(c);
      found.push(c);
    }
    function walk(dir, level) {
      const c = canonical(dir);
      if (seen.has(c + '#')) return;
      seen.add(c + '#');
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of entries) {
        if (e.name === '.git') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory() || e.isSymbolicLink()) {
          if (isRepoRoot(full)) add(full);
          if (level < opts.depth) walk(full, level + 1);
        }
      }
    }
    if (isRepoRoot(root)) add(root);
    if (opts.depth > 0) walk(root, 1);
    return found;
  }

  function findWorktree(repo, branch) {
    const r = git(repo, ['worktree', 'list', '--porcelain'], true);
    if (!r.ok) return '';
    let wt = '';
    const want = `branch refs/heads/${branch}`;
    for (const line of r.stdout.split('\n')) {
      if (line.startsWith('worktree ')) wt = line.slice('worktree '.length);
      else if (line === want) return wt;
    }
    return '';
  }

  const stats = {
    repos: 0, updated: 0, upToDate: 0, skipNoUp: 0,
    skipMissing: 0, ahead: 0, diverged: 0, failed: 0, planned: 0,
  };

  function processRepo(repo) {
    const repoName = path.basename(repo);
    let branchCount = 0;
    let repoPlanned = 0;
    let repoAhead = 0;
    let repoDiverged = 0;
    let repoFailed = 0;
    let repoReason = '';

    meta(`Processing ${repoName} (path: ${repo})`);
    log(chalk.cyan(`Processing ${repoName}`));

    function runRepo() {
      const remotesRes = git(repo, ['remote'], true);
      const remotes = remotesRes.ok
        ? remotesRes.stdout.split('\n').map(s => s.trim()).filter(Boolean)
        : [];
      if (remotes.length === 0) {
        meta('No remote configured');
        stats.failed++; repoFailed++; repoReason = 'no remote';
        return;
      }

      if (!opts.dryRun) {
        for (const r of remotes) {
          if (!git(repo, ['fetch', '--prune', r]).ok) {
            meta(`Fetch from ${r} failed; skipping this remote`);
            stats.failed++; repoFailed++; repoReason = 'fetch failed';
          }
        }
      }

      const refs = git(repo, [
        'for-each-ref',
        `--format=%(refname:short)\x1f%(upstream)\x1f%(objectname)`,
        'refs/heads',
      ]);
      if (!refs.ok) {
        meta('Failed to read local branches');
        stats.failed++; repoFailed++; repoReason = 'read branches failed';
        return;
      }

      for (const line of refs.stdout.split('\n')) {
        if (!line) continue;
        const parts = line.split('\x1f');
        const branch = parts[0];
        let upRef = parts[1] || '';
        const obj = parts[2];
        if (!branch || !obj) continue;
        branchCount++;

        if (!upRef) {
          if (opts.strict) {
            meta(`${branch}: no upstream configured, skipped`);
            stats.skipNoUp++;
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
              stats.skipNoUp++;
              continue;
            }
          }
          if (!inferred) {
            meta(`${branch}: no upstream and no same-name remote branch, skipped`);
            stats.skipNoUp++;
            continue;
          }
          upRef = inferred;
          meta(`${branch}: inferred upstream ${upRef.replace(/^refs\/remotes\//, '')}`);
        }

        const upDisplay = upRef.replace(/^refs\/remotes\//, '').replace(/^refs\/heads\//, '');
        const upRes = git(repo, ['rev-parse', '--verify', `${upRef}^{commit}`], true);
        if (!upRes.ok) {
          meta(`${branch}: upstream ${upDisplay} does not exist, skipped`);
          stats.skipMissing++;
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
            if (relation === 'ahead') {
              stats.ahead++; repoAhead++;
            } else {
              stats.diverged++; repoDiverged++;
            }
            continue;
          }
          meta(`${branch}: ${detail}; force reset to ${upDisplay}`);
        }

        if (opts.dryRun) {
          const action = relation === 'behind' ? 'fast-forward' : 'force-reset';
          meta(`${branch}: planned ${action} to ${upDisplay} (${upSha.slice(0, 8)})`);
          stats.planned++; repoPlanned++;
          continue;
        }

        const forceReset = relation !== 'behind';
        const action = forceReset ? 'force reset' : 'fast-forward';
        const doneText = forceReset ? 'force-reset to' : 'fast-forwarded to';
        const wt = findWorktree(repo, branch);
        if (wt) {
          const res = git(wt, forceReset ? ['reset', '--hard', upSha] : ['merge', '--ff-only', upRef]);
          if (res.ok) {
            meta(`${branch}: ${doneText} ${upDisplay}`);
            stats.updated++;
          } else {
            meta(`${branch}: ${action} failed (working tree may have uncommitted changes)`);
            stats.failed++; repoFailed++; repoReason = 'uncommitted changes';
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
            stats.updated++;
          } else {
            meta(`${branch}: failed to update ref`);
            stats.failed++; repoFailed++; repoReason = 'update-ref failed';
          }
        }
      }
    }

    runRepo();

    const countText = `${plural(branchCount, 'branch', 'branches')} processed`;
    const skipped = [];
    if (repoAhead) skipped.push(`${repoAhead} local-ahead`);
    if (repoDiverged) skipped.push(`${repoDiverged} diverged`);
    const drySummary = repoPlanned > 0
      ? `${plural(repoPlanned, 'branch', 'branches')} would be updated`
      : 'already up to date';
    const resultText = opts.dryRun
      ? `${countText}, ${repoName}: ${drySummary}`
      : `${countText}, ${repoName} updated`;
    const mark = chalk.gray('  ↳ ');
    if (repoFailed === 0 && skipped.length === 0) {
      log(mark + chalk.green(resultText));
      return { ok: true };
    }
    if (repoFailed === 0) {
      log(mark + chalk.yellow(`${resultText}; skipped: ${skipped.join(', ')}`));
      return { ok: false };
    }
    const suffix = `${repoReason ? ` (${repoReason})` : ''}${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}`;
    log(mark + chalk.red(`${countText}, ${repoName} failed${suffix}`));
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

  if (logFile) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, '');
    } catch (_) {
      warn('Could not write to log file; file logging disabled');
      logFile = null;
    }
  }

  const ROOT = fs.realpathSync(opts.target);
  const RUN_ID = `${compact()}-${process.pid}`;
  const START = Date.now();
  const gitVersion = spawnSync('git', ['--version'], { encoding: 'utf8' });
  let user = process.env.USER || 'unknown';
  try { user = os.userInfo().username; } catch (_) { /* ignore */ }

  meta(`===== Run started [${RUN_ID}] =====`);
  meta(`Command: repoup@${version}`);
  meta(`User: ${user}  Host: ${os.hostname()}  PID: ${process.pid}`);
  meta(`Target directory: ${ROOT}`);
  meta(`Options: depth=${opts.depth} dry-run=${opts.dryRun ? 1 : 0} force=${opts.force ? 1 : 0} strict=${opts.strict ? 1 : 0} verbose=${opts.verbose ? 1 : 0}`);
  meta(`Node: ${process.version}  Git: ${(gitVersion.stdout || '').trim()}`);
  meta(`Log file: ${logFile || '(disabled)'}`);

  const repos = collectRepos(ROOT);
  log(chalk.gray(`Found ${plural(repos.length, 'Git repository', 'Git repositories')}`));
  meta(`Scanned directory: ${ROOT} (depth ${opts.depth})`);
  if (opts.dryRun) meta('dry-run: no fetch will be performed; using existing remote-tracking refs');
  if (opts.force) log(chalk.yellow('! --force enabled; branches that cannot be fast-forwarded will be reset'));

  let successRepos = 0;
  let failedRepos = 0;
  for (const repo of repos) {
    stats.repos++;
    const result = processRepo(repo);
    if (result.ok) successRepos++; else failedRepos++;
  }

  meta(`Repositories: ${stats.repos}  updated branches: ${stats.updated}  up-to-date: ${stats.upToDate}  no-upstream: ${stats.skipNoUp}  upstream-missing: ${stats.skipMissing}  local-ahead: ${stats.ahead}  diverged: ${stats.diverged}  failed: ${stats.failed}`);
  if (opts.dryRun) meta(`dry-run planned branches: ${stats.planned}`);

  const CODE = failedRepos > 0 ? 1 : 0;
  const DURATION = Math.round((Date.now() - START) / 1000);
  meta(`===== Run finished [${RUN_ID}] exit=${CODE}, duration=${DURATION}s =====`);

  log('');
  const summary = `Repositories: ${successRepos} succeeded, ${failedRepos} failed`;
  log(failedRepos === 0 ? chalk.bold.green(summary) : chalk.bold.red(summary));

  try {
    fs.writeFileSync(
      STAMP_FILE,
      `${now()}  exit=${CODE}  dir=${ROOT}  log=${logFile || 'none'}\n`
    );
  } catch (_) { /* ignore */ }

  return CODE;
}

module.exports = { run, usage };
