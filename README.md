# repo-batch

[![CI](https://github.com/xuzeguo/repo-batch/actions/workflows/ci.yml/badge.svg)](https://github.com/xuzeguo/repo-batch/actions/workflows/ci.yml) [![Publish to npm](https://github.com/xuzeguo/repo-batch/actions/workflows/publish.yml/badge.svg)](https://github.com/xuzeguo/repo-batch/actions/workflows/publish.yml) [![npm version](https://img.shields.io/npm/v/repo-batch.svg)](https://www.npmjs.com/package/repo-batch)

[中文](#repo-batch) · [English](#english)

批量更新一个目录下所有 Git 仓库的**本地分支**到远端最新。

与常见的多仓库 `git pull` 工具不同：`repo-batch` 会遍历每个仓库的**所有本地分支**，包括当前没有 checkout 的分支；未 checkout 的分支直接更新 ref，不需要切换工作区；被 linked worktree checkout 的分支会在对应 worktree 中执行快进。

## 功能

- 自动发现目录下的 Git 仓库（支持 `--depth` 控制层级）
- 对每个 remote 执行 `git fetch --prune`，单个 remote 失败不影响其他仓库
- 按 upstream 快进每个本地分支，默认只做 fast-forward
- 未配置 upstream 的分支，默认按 `origin/<同名分支>` 推断（`--strict` 可关闭）
- 分叉分支默认跳过，可用 `--force` 强制对齐（危险）
- 带时间戳的日志和运行凭据，方便确认是否真的执行过
- 控制台只输出仓库进度与最终结果，着色醒目；分支级明细写入日志文件

## 安装

全局安装：

```bash
npm install -g repo-batch
```

免安装试用：

```bash
npx repo-batch --help
```

要求：Node.js >= 16，系统已安装并配置 `git`。仅依赖 `chalk` 做终端着色，不引入其他运行时。

## 用法

```bash
repoup [目录] [选项]
```

不带目录时，默认处理**当前目录**。

```bash
# 进入项目根目录后直接跑
cd ~/code
repoup

# 指定目录，先看计划
repoup ~/code --dry-run

# 递归两层
repoup ~/code --depth 2

# 危险：分叉分支也强制对齐远端
repoup ~/code --force
```

## 选项

| 选项 | 说明 |
| --- | --- |
| `-d, --depth N` | 查找深度，默认 `1`（目录的直接子目录）；`0` 表示只处理指定目录本身 |
| `-n, --dry-run` | 只打印计划，不修改文件，也不执行 fetch；结果显示 `would be updated` |
| `-f, --force` | 分叉分支强制重置到远端最新，等价于 `reset --hard`，可能丢本地提交 |
| `--strict` | 只处理已配置 upstream 的分支，不做同名远端分支推断 |
| `-v, --verbose` | 显示 git 命令的详细输出 |
| `-l, --log FILE` | 指定日志文件路径 |
| `--no-log` | 只输出到终端，不写日志文件 |
| `-V, --version` | 显示版本号 |
| `-h, --help` | 显示帮助 |

## 输出示例

```text
Found 2 Git repositories
Processing health-ai
  ↳ 2 branches processed, health-ai updated
Processing resume
  ↳ 3 branches processed, resume updated; skipped: 1 local-ahead

Repositories: 1 succeeded, 1 failed
```

- `N branches processed`：该仓库遍历到的本地分支数（包含已最新和被跳过的）。
- `updated` 表示没有错误也没有未处理的分支；`skipped: 1 local-ahead` 表示本地分支领先远端、无法快进；真正的双向分叉会显示 `1 diverged`。两者都会让该仓库在最终统计里算作失败；真正执行出错则显示 `failed (原因)`。
- 最后一行按**仓库**统计成功与失败数，退出码与之保持一致。
- 每个分支的快进、跳过、推断 upstream 等明细仍完整写入日志文件，终端保持简洁。

## 日志与运行凭据

默认日志目录：`~/.repo-batch/`

```bash
tail -n 40 ~/.repo-batch/repo-batch.log
cat ~/.repo-batch/last-run
```

`last-run` 记录最后一次运行的时间、退出码、目标目录和日志路径，可用于确认命令是否真的执行过。用 `--log FILE` 可自定义日志路径，用 `--no-log` 关闭文件日志。

## 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 全部仓库成功更新或无需更新 |
| `1` | 有仓库存在分叉未处理或执行失败 |
| `2` | 参数错误 |

## 开发

```bash
git clone https://github.com/xuzeguo/repo-batch.git
cd repo-batch
npm install
npm test
npm link        # 本地把 repoup 命令链到全局
```

项目结构：

```text
repo-batch/
├── .github/workflows/
│   ├── ci.yml                      # GitHub Actions 持续集成（测试 + 打包校验）
│   └── publish.yml                 # GitHub Actions 持续部署（发布到 npm）
├── bin/repoup.js                   # CLI 入口
├── src/index.js                    # 核心逻辑，导出 run(argv)
├── test/                           # Node 内置测试
├── README.md
├── CHANGELOG.md
├── LICENSE
└── package.json
```

## 发布

CI/CD 由两个 GitHub Actions 工作流组成：

- **CI（`.github/workflows/ci.yml`）**：推送到 `main`、针对 `main` 的 PR、手动触发，或被发布工作流调用时运行。在 Node 18 / 20 / 22 矩阵上执行 `npm ci`、`npm test` 与 CLI 冒烟检查，并单独校验 `npm pack` 的产物内容。
- **CD（`.github/workflows/publish.yml`）**：复用 CI 作为前置门禁（`needs: ci`），CI 全部通过后才会发布到 npm。

本地手动发布：

```bash
npm version patch      # 或 minor / major
npm publish
```

`prepublishOnly` 会在发布前自动运行测试。

通过 GitHub Actions 自动发布：

1. 在仓库 `Settings → Secrets and variables → Actions` 中添加 secret `NPM_TOKEN`（需要 publish 权限的 npm token）。
2. 本地更新版本并推送标签：

   ```bash
   npm version patch
   git push origin main --follow-tags
   ```

3. 推送 `v*` 标签（如 `v1.0.1`）会触发 `.github/workflows/publish.yml`：先运行 CI（多版本测试 + CLI 冒烟 + 打包校验），通过后校验标签与 `package.json` 版本一致，最后执行 `npm publish --access public --provenance`。CI 失败则不会发布。
4. 也可以在 Actions 页面手动运行 `Publish to npm` 工作流。

发布工作流只在 `xuzeguo/repo-batch` 仓库执行发布步骤，fork 不会发布到 npm。

## License

[MIT](./LICENSE)

---

## English

Batch-update the **local branches** of every Git repository under a directory to the latest remote state.

Unlike common multi-repository `git pull` tools, `repo-batch` walks through **all local branches** of each repository, including branches that are not currently checked out. Branches that are not checked out are updated by moving their refs directly, with no workspace switching. Branches checked out in a linked worktree are fast-forwarded inside that worktree.

### Features

- Automatically discovers Git repositories under a directory (`--depth` controls how deep to scan)
- Runs `git fetch --prune` for every remote; a failure on one remote does not stop the others
- Fast-forwards each local branch to its upstream; fast-forward only by default
- Infers `origin/<same branch name>` for branches without an upstream (`--strict` disables this)
- Skips divergent branches by default; use `--force` to align them (dangerous)
- Timestamped logs and a run receipt make it easy to verify that a run really happened
- The console shows only repository progress and the final result, with clear colors; branch-level details go to the log file

### Installation

Global install:

```bash
npm install -g repo-batch
```

Try it without installing:

```bash
npx repo-batch --help
```

Requires Node.js >= 16 and a configured `git` installation. The only runtime dependency is `chalk` for terminal colors.

### Usage

```bash
repoup [directory] [options]
```

Without a directory, the **current directory** is used.

```bash
# Run it from your project root
cd ~/code
repoup

# Preview the plan for a given directory
repoup ~/code --dry-run

# Scan two levels deep
repoup ~/code --depth 2

# Dangerous: force divergent branches to match the remote
repoup ~/code --force
```

### Options

| Option | Description |
| --- | --- |
| `-d, --depth N` | Scan depth, default `1` (direct children of the directory); `0` means the directory itself only |
| `-n, --dry-run` | Print the plan only; no file changes and no fetch; reports `would be updated` |
| `-f, --force` | Reset divergent branches to the remote tip, equivalent to `reset --hard`; may discard local commits |
| `--strict` | Only process branches with a configured upstream; disable same-name remote inference |
| `-v, --verbose` | Show detailed git command output |
| `-l, --log FILE` | Write logs to `FILE` |
| `--no-log` | Print to the terminal only; do not write a log file |
| `-V, --version` | Show the version |
| `-h, --help` | Show help |

### Output

All CLI output is in English:

```text
Found 2 Git repositories
Processing health-ai
  ↳ 2 branches processed, health-ai updated
Processing resume
  ↳ 3 branches processed, resume updated; skipped: 1 local-ahead

Repositories: 1 succeeded, 1 failed
```

- `N branches processed`: the number of local branches traversed in that repository (including up-to-date and skipped ones).
- `updated` means no errors and no unhandled branches. `skipped: 1 local-ahead` means a local branch has commits the remote does not have and cannot be fast-forwarded; a true two-way divergence shows `1 diverged`. Both are counted as a failure for that repository in the final statistics. A real execution error shows `failed (reason)`.
- The final line counts **repositories**, and the exit code follows the same rule.
- Per-branch details such as fast-forwards, skips, and inferred upstreams are still written in full to the log file, keeping the terminal concise.

### Logs and run receipt

Default log directory: `~/.repo-batch/`

```bash
tail -n 40 ~/.repo-batch/repo-batch.log
cat ~/.repo-batch/last-run
```

`last-run` records the time, exit code, target directory, and log path of the most recent run, so you can confirm the command actually ran. Use `--log FILE` to customize the log path, or `--no-log` to disable file logging.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | All repositories updated successfully or already up to date |
| `1` | At least one repository has unhandled divergence or an execution failure |
| `2` | Invalid arguments |

### Development

```bash
git clone https://github.com/xuzeguo/repo-batch.git
cd repo-batch
npm install
npm test
npm link        # link the repoup command globally
```

Project structure:

```text
repo-batch/
├── .github/workflows/
│   ├── ci.yml                      # GitHub Actions CI (tests + package verification)
│   └── publish.yml                 # GitHub Actions CD (publish to npm)
├── bin/repoup.js                   # CLI entry point
├── src/index.js                    # Core logic, exports run(argv)
├── test/                           # Node built-in tests
├── README.md
├── CHANGELOG.md
├── LICENSE
└── package.json
```

### Publishing

CI/CD is driven by two GitHub Actions workflows:

- **CI (`.github/workflows/ci.yml`)**: runs on pushes to `main`, pull requests targeting `main`, manual dispatch, or when called by the publish workflow. It runs `npm ci`, `npm test` and a CLI smoke check across a Node 18 / 20 / 22 matrix, plus a separate `npm pack` verification job.
- **CD (`.github/workflows/publish.yml`)**: reuses CI as a required gate (`needs: ci`). Publishing happens only after every CI job passes.

Manual publish:

```bash
npm version patch      # or minor / major
npm publish
```

`prepublishOnly` runs the tests automatically before publishing.

Automatic publish with GitHub Actions:

1. Add a secret named `NPM_TOKEN` under `Settings → Secrets and variables → Actions` in the GitHub repository (use an npm token with publish permission).
2. Bump the version and push the tag:

   ```bash
   npm version patch
   git push origin main --follow-tags
   ```

3. Pushing a `v*` tag (for example `v1.0.1`) triggers `.github/workflows/publish.yml`. It first runs CI (multi-version tests + CLI smoke check + package verification); only when CI passes does it verify that the tag matches `package.json` and run `npm publish --access public --provenance`. A CI failure blocks the publish.
4. You can also run the `Publish to npm` workflow manually from the Actions tab.

The publish step only runs in `xuzeguo/repo-batch`; forks will not publish to npm.

### License

[MIT](./LICENSE)
