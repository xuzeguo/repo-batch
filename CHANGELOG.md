# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
