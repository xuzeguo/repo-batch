# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.0.0] - 2026-12-02

### Breaking

- Node.js 22 is now the minimum supported version (was 18). `chalk` 6 requires Node >= 22, and Node 18/20 are already end-of-life.
- The package is ESM-only (`"type": "module"`): `src/index.js` now uses `import`/`export`. `require('repo-batch')` no longer works; programmatic consumers must use `import`. The `repoup` CLI behaves the same.

### Changed

- `chalk` 4.1.2 → 6.0.1, imported as the ESM default export.
- `bin/repoup.js`, `test/repoup.test.js` and `eslint.config.js` migrated to ESM; ESLint now parses with `sourceType: module`.
- CI test matrix trimmed to Node 22/24; the lint job runs on Node 22.
- README updated for the Node 22 floor and the ESM dependency.

### Fixed

- Removes the recurring Dependabot `chalk` major-upgrade failure (`TypeError: chalk.gray is not a function`) by adopting chalk 6 properly instead of staying pinned to chalk 4.

## [2.0.0] - 2026-12-02

### Breaking

- Node.js 18 is now the minimum supported version (was 16), matching `node --test`.
- Skipped branches no longer fail the run: the default exit code is `0` when nothing failed. Use `--fail-on skipped` to keep the old "skip means non-zero" behavior (now `1`, not a separate code).
- Repository scanning never descends into a repository. Submodules and vendored clones are no longer processed as independent targets.
- Linked worktrees are deduplicated by their common git dir and are no longer counted or processed as separate repositories.

### Added

- `--timeout SEC` for every git invocation (default 120, `0` disables), plus `GIT_TERMINAL_PROMPT=0`, so a credential prompt or stalled network cannot hang the run.
- `--fail-on error|skipped` to control whether skipped branches fail the run.
- `--force` now backs up branch tips under `refs/repo-batch/backup/<branch>/<timestamp>` and stashes dirty worktree changes before a hard reset; if a backup cannot be created the branch is not reset.
- Log rotation: files over 5 MB are rotated, keeping the latest 3.
- ESLint flat config, `c8` coverage gate (90% lines/functions, 80% branches), Dependabot, `.editorconfig`, `.nvmrc`.
- CI: a lint job, a coverage gate job, and a Node 18/20/22/24 test matrix. macOS runners were dropped from the matrix because their queueing made the publish gate unreliable; the suite still runs locally on macOS.
- Unit tests for ref-only branch updates, linked worktrees (including paths with spaces), scan depth, unreachable remotes, dirty worktrees, backup refs, stash backups, argument parsing and the new output wording (21 tests).

### Fixed

- The success line no longer claims `updated` when nothing was updated; it says `already up to date` and lists every skip reason (`no-upstream`, `upstream-missing`, `uncommitted-changes`, `unreachable-remote` in addition to `local-ahead`/`diverged`).
- `--` now really ends option parsing; a second positional argument is rejected; attached short values (`-d2`, `-lFILE`) are supported.
- Per-repository skip/plan counters were never aggregated globally, so `--fail-on skipped` and the logged summary could be wrong.
- A repository whose remotes all failed to fetch is marked failed instead of acting on stale refs; branches on a partially unreachable remote are skipped as `unreachable-remote`.
- `git worktree list --porcelain -z` is used so worktree paths containing quotes or backslashes do not break branch/worktree matching.
- `--dry-run` no longer reports a completed update for a branch it only planned.

### Changed

- Publish workflow pins `npm@^11.5.1` for Trusted Publishing and refuses to publish a version that already exists on the registry.
- README rewritten for the OIDC publishing flow (the outdated `NPM_TOKEN` instructions were removed) and for the new options, exit codes, backup behavior and scanning rules.

## [1.1.0] - 2026-12-02

### Added

- GitHub Actions CI/CD: `.github/workflows/ci.yml` runs tests on Node 18/20/22 plus a CLI smoke check and package verification on pushes/PRs to `main`; `.github/workflows/publish.yml` reuses CI as a gate and publishes to npm on `v*` tags or manual dispatch, with tag/version verification and provenance.
- Unit tests for fast-forward, local-ahead, true divergence, `--force`, `--strict`, no-remote, and `--dry-run` behavior (11 tests total).

### Fixed

- `--dry-run` now reports `would be updated` instead of claiming a branch was updated.
- Pluralization of `branch` / `branches` in progress output.
- Unit tests no longer depend on the machine's `init.defaultBranch`: the bare test remote is created with `-b main` so CI runners defaulting to `master` also pass.

### Changed

- 控制台输出改用 `chalk` 着色，并精简为「找到 N 个仓库 → 每仓库进度与结果 → 总数」。
- 分支级明细改为只写入日志文件，终端不再逐分支输出。
- All CLI output (help, errors, progress, results, and logs) is now in English.
- Branches that are only ahead of the remote are now reported as `local-ahead` instead of being mislabeled as `diverged`; true two-way divergence is reported as `diverged` with local/remote commit counts.

## [1.0.0] - 2026-12-02

### Added

- 初始发布。
- 批量发现目录下的 Git 仓库，并把每个本地分支更新到 upstream 对应的远端分支。
- 支持 fast-forward 与可选的 `--force` 强制对齐。
- 支持未配置 upstream 时按 `origin/<同名分支>` 推断。
- 支持 linked worktree 中被 checkout 的分支。
- `repoup` 命令行入口，支持 `--depth`、`--dry-run`、`--strict`、`--verbose`、`--log`、`--no-log`。
- 带时间戳的日志与 `~/.repo-batch/last-run` 运行凭据。
- 按仓库输出处理状态，并在最后统计成功与失败数。
