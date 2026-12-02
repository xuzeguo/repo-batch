# repo-batch

[![CI](https://github.com/xuzeguo/repo-batch/actions/workflows/ci.yml/badge.svg)](https://github.com/xuzeguo/repo-batch/actions/workflows/ci.yml) [![Publish to npm](https://github.com/xuzeguo/repo-batch/actions/workflows/publish.yml/badge.svg)](https://github.com/xuzeguo/repo-batch/actions/workflows/publish.yml) [![npm version](https://img.shields.io/npm/v/repo-batch.svg)](https://www.npmjs.com/package/repo-batch)

[English](#english) · [中文](#中文)

## English

Batch-update the **local branches** of every Git repository under a directory to the latest remote state.

Unlike common multi-repository `git pull` tools, `repo-batch` walks through **all local branches** of each repository, including branches that are not currently checked out. Branches that are not checked out are updated by moving their refs directly, with no workspace switching. Branches checked out in a linked worktree are fast-forwarded inside that worktree.

### Features

- Discovers Git repositories under a directory (`--depth` controls how deep to scan); **a repository is a leaf**, so submodules and vendored clones are never treated as separate targets
- Deduplicates linked worktrees by their shared git directory instead of processing them as extra repositories
- Runs `git fetch --prune` for every remote; a failure on one remote does not corrupt results for the others
- Fast-forwards each local branch to its upstream; fast-forward only by default
- Infers `origin/<same branch name>` for branches without an upstream (`--strict` disables this)
- Skips divergent branches by default; `--force` aligns them **after backing up the branch tip and the worktree changes**
- Timestamped logs (with automatic rotation), a run receipt, and backup records make it easy to verify what happened
- The console shows only repository progress and the final result; branch-level details go to the log
- Every git invocation has a timeout, so credential prompts or a stalled network cannot hang the run

### Installation

```bash
npm install -g repo-batch
npx repo-batch --help
```

Requires Node.js >= 22 and a configured `git`. The only runtime dependency is `chalk` (ESM).

### Usage

```bash
repoup [directory] [options]
```

Without a directory, the **current directory** is used.

```bash
cd ~/code && repoup              # direct sub-repositories of the current directory
repoup ~/code --dry-run          # plan only: no fetch, no writes
repoup ~/code --depth 2          # scan two levels down
repoup ~/code --force            # dangerous: align divergent branches (with backups)
repoup ~/code --fail-on skipped  # fail CI when branches were skipped
```

### Options

| Option           | Description                                                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `-d, --depth N`  | Scan depth, default `1` (direct children); `0` means the directory itself only. If the directory is a repository, only it is processed |
| `-n, --dry-run`  | Print the plan only; no ref changes and no fetch; reports `would be updated`                                                           |
| `-f, --force`    | Force-reset divergent/ahead branches; creates backup refs and stashes worktree changes first                                           |
| `--strict`       | Only process branches with a configured upstream; disable same-name remote inference                                                   |
| `-v, --verbose`  | Show detailed git command output                                                                                                       |
| `-l, --log FILE` | Write logs to `FILE` (also accepts `-lFILE`)                                                                                           |
| `--no-log`       | Terminal output only; the `last-run` receipt is still written                                                                          |
| `--timeout SEC`  | Per-git-command timeout in seconds, default `120`; `0` disables it                                                                     |
| `--fail-on MODE` | `error` (default) exits 1 only on real failures; `skipped` also exits 1 when branches were skipped                                     |
| `-V, --version`  | Show the version                                                                                                                       |
| `-h, --help`     | Show help                                                                                                                              |

### Output

```text
Found 2 Git repositories (ignored 1 linked worktree alias)
Processing health-ai
  ↳ 2 branches processed, health-ai: 2 branches updated
Processing resume
  ↳ 3 branches processed, resume: 1 branch updated; skipped: 1 local-ahead

Repositories: 2 succeeded, 0 failed
  branches skipped: 1 (details in the log file)
```

- `N branches processed`: local branches traversed in that repository, including up-to-date and skipped ones.
- `N branches updated` appears only when something was actually updated; otherwise the line says `already up to date`.
- Skip reasons are listed individually: `local-ahead`, `diverged`, `no-upstream`, `upstream-missing`, `uncommitted-changes`, `unreachable-remote`.
- Real execution errors show `failed (reason)`, e.g. `failed (no remote)` or `failed (fetch failed)`.
- The final line counts **repositories** and summarizes skipped branches.

### Backups and recovery

`--force` no longer destroys work silently:

- Branch tips are saved under `refs/repo-batch/backup/<branch>/<timestamp>` (hidden from `git branch`):

  ```bash
  git for-each-ref refs/repo-batch/backup
  git update-ref refs/heads/main refs/repo-batch/backup/main/20261202-181500
  ```

- Dirty worktrees are pushed to `git stash` before a hard reset; recover with `git stash list` and `git stash pop`.
- If a backup cannot be created, the branch is not force-reset.

### Scanning rules

- Repositories are leaves: scanning never descends into one, so submodules and vendored clones are not treated as targets.
- Linked worktrees share the common git dir and are deduplicated by `--git-common-dir`.
- If the directory itself is a repository, only it is processed; `--depth` does not scan inside it.

### Logs and run receipt

Default log directory: `~/.repo-batch/`

```bash
tail -n 40 ~/.repo-batch/repo-batch.log
cat ~/.repo-batch/last-run
```

- A log file larger than 5 MB is rotated automatically, keeping the latest 3.
- `last-run` records the time, exit code, target directory and log path of the latest run (also with `--no-log`).
- Fast-forwards of unchecked branches, skip reasons, inferred upstreams and backup refs are all written to the log.

### Exit codes

| Code | Meaning                                                                                   |
| ---- | ----------------------------------------------------------------------------------------- |
| `0`  | No failures; skipped branches are reported in the output                                  |
| `1`  | At least one repository failed, or `--fail-on skipped` was used and branches were skipped |
| `2`  | Invalid arguments                                                                         |

### Development

```bash
git clone https://github.com/xuzeguo/repo-batch.git
cd repo-batch
npm ci
npm run lint
npm test
npm run coverage     # coverage gate: 90% lines/functions, 80% branches
npm link
```

The package is ESM (`"type": "module"`): source, tests and the bin entry all use `import`/`export`, and `chalk` is imported as its ESM default export.

Project structure:

```text
repo-batch/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                  # lint + Node 22/24 tests + coverage gate + package check
│   │   └── publish.yml             # tag-triggered OIDC trusted publishing
│   └── dependabot.yml
├── bin/repoup.js                   # CLI entry point
├── src/index.js                    # core logic, exports run(argv)
├── test/repoup.test.js             # node:test suite on temporary repositories
├── eslint.config.js
├── README.md
├── CHANGELOG.md
├── LICENSE
└── package.json
```

### Publishing

Publishing uses **npm Trusted Publishing (OIDC)**: no `NPM_TOKEN` secret, no token stored in the repository.

```bash
npm version major|minor|patch
git push origin main --follow-tags
```

Pushing a `v*` tag triggers `.github/workflows/publish.yml`: it first reuses CI (lint + Node 22/24 tests + coverage gate + package check), then verifies the tag matches `package.json`, confirms the version is not published yet, and runs `npm publish --access public --provenance`. Manual dispatch from the Actions tab works too, but bumps to an already-published version are refused.

The publish step only runs in `xuzeguo/repo-batch`; forks will not publish to npm.

### License

[MIT](./LICENSE)

---

## 中文

批量更新一个目录下所有 Git 仓库的**本地分支**到远端最新。

与常见的多仓库 `git pull` 工具不同：`repo-batch` 会遍历每个仓库的**所有本地分支**，包括当前没有 checkout 的分支；未 checkout 的分支直接移动 ref，不需要切换工作区；被 linked worktree checkout 的分支会在对应 worktree 中执行快进。

### 功能

- 自动发现目录下的 Git 仓库（`--depth` 控制扫描层级）；**扫描到仓库即停止**，不会进入仓库内部，子模块和 vendored 克隆不会被误处理
- linked worktree 通过共享 git 目录去重，不会被当成第二个仓库重复处理
- 对每个 remote 执行 `git fetch --prune`，单个 remote 失败不会污染其他分支的结果
- 按 upstream 快进每个本地分支，默认只做 fast-forward
- 未配置 upstream 的分支，默认按 `origin/<同名分支>` 推断（`--strict` 可关闭）
- 分叉分支默认跳过；`--force` 强制对齐，**重置前会备份分支 tip 和工作区改动**
- 带时间戳的日志（自动轮转）、运行凭据与备份记录，方便确认是否真的执行过
- 控制台只输出仓库进度与最终结果；分支级明细写入日志文件
- 单条 git 命令有超时保护，不会因为凭据提示或网络卡死而挂住

### 安装

```bash
npm install -g repo-batch
npx repo-batch --help
```

要求：Node.js >= 22，系统已安装并配置 `git`。仅依赖 ESM 版的 `chalk` 做终端着色。

### 用法

```bash
repoup [目录] [选项]
```

不带目录时默认处理**当前目录**。

```bash
cd ~/code && repoup              # 处理当前目录的直接子仓库
repoup ~/code --dry-run          # 只看计划，不 fetch、不写文件
repoup ~/code --depth 2          # 向下扫描两层
repoup ~/code --force            # 危险：分叉分支也强制对齐（会先备份）
repoup ~/code --fail-on skipped  # CI 里有跳过就返回非零
```

### 选项

| 选项             | 说明                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `-d, --depth N`  | 扫描深度，默认 `1`（目录的直接子目录）；`0` 表示只处理指定目录本身。目录本身是仓库时只处理它 |
| `-n, --dry-run`  | 只打印计划，不修改任何 ref，也不执行 fetch；结果显示 `would be updated`                      |
| `-f, --force`    | 分叉/领先分支强制重置到远端；重置前创建备份 ref，工作区有改动时先 `git stash`                |
| `--strict`       | 只处理已配置 upstream 的分支，不做同名远端分支推断                                           |
| `-v, --verbose`  | 显示 git 命令的详细输出                                                                      |
| `-l, --log FILE` | 指定日志文件路径（也可以写成 `-lFILE`）                                                      |
| `--no-log`       | 只输出到终端，不写日志文件（`last-run` 凭据仍会写）                                          |
| `--timeout SEC`  | 单条 git 命令超时秒数，默认 `120`，`0` 表示不限制                                            |
| `--fail-on MODE` | `error`（默认）只在真正失败时返回 1；`skipped` 表示有跳过分支也返回 1                        |
| `-V, --version`  | 显示版本号                                                                                   |
| `-h, --help`     | 显示帮助                                                                                     |

### 输出示例

```text
Found 2 Git repositories (ignored 1 linked worktree alias)
Processing health-ai
  ↳ 2 branches processed, health-ai: 2 branches updated
Processing resume
  ↳ 3 branches processed, resume: 1 branch updated; skipped: 1 local-ahead

Repositories: 2 succeeded, 0 failed
  branches skipped: 1 (details in the log file)
```

- `N branches processed`：该仓库遍历到的本地分支数（包含已最新和被跳过的）。
- 有实际更新时显示 `N branches updated`；什么都没更新时显示 `already up to date`，不会再误报 `updated`。
- 跳过原因会逐个列出：`local-ahead`（本地领先）、`diverged`（双向分叉）、`no-upstream`（无 upstream 且无同名远端分支）、`upstream-missing`（upstream 已被删除）、`uncommitted-changes`（工作区有未提交改动挡住快进）、`unreachable-remote`（该分支的 remote 拉取失败）。
- 只有真正执行失败才显示 `failed (原因)`，例如 `failed (no remote)`、`failed (fetch failed)`。
- 最后一行按**仓库**统计成功与失败数，并汇总跳过分支数。

### 备份与恢复

`--force` 不再静默毁数据：

- 分支 tip 备份在 `refs/repo-batch/backup/<branch>/<时间戳>`（不会出现在 `git branch` 列表里）：

  ```bash
  git for-each-ref refs/repo-batch/backup              # 查看所有备份
  git update-ref refs/heads/main refs/repo-batch/backup/main/20261202-181500
  ```

- 工作区有未提交改动时先 `git stash push`，恢复用 `git stash list` + `git stash pop`。
- 备份失败时该分支会被拒绝强制重置，而不是继续冒险。

### 扫描规则

- 仓库是扫描的叶子节点：找到仓库后不再进入它内部，避免把 submodule、vendored 仓库当成独立目标。
- linked worktree 与主仓库共享 git 目录，按 `--git-common-dir` 去重，只处理一次。
- 根目录本身是仓库时，只处理它，`--depth` 不再向下扫描。

### 日志与运行凭据

默认日志目录：`~/.repo-batch/`

```bash
tail -n 40 ~/.repo-batch/repo-batch.log
cat ~/.repo-batch/last-run
```

- 单个日志文件超过 5 MB 会自动轮转，保留最近 3 份。
- `last-run` 记录最后一次运行的时间、退出码、目标目录和日志路径（即使使用 `--no-log` 也会写），可用于确认命令是否真的执行过。
- 未 checkout 分支的快进、跳过原因、upstream 推断、备份 ref 等明细全部写入日志。

### 退出码

| 退出码 | 含义                                                              |
| ------ | ----------------------------------------------------------------- |
| `0`    | 没有失败；跳过的分支会在输出中列出                                |
| `1`    | 至少一个仓库执行失败，或使用了 `--fail-on skipped` 且存在跳过分支 |
| `2`    | 参数错误                                                          |

### 开发

```bash
git clone https://github.com/xuzeguo/repo-batch.git
cd repo-batch
npm ci
npm run lint
npm test
npm run coverage     # 带覆盖率门槛（行/函数 90%，分支 80%）
npm link             # 本地把 repoup 命令链到全局
```

包为 ESM（`"type": "module"`），源码、测试与 bin 入口统一使用 `import`/`export`，`chalk` 以 ESM 默认导出引入。

项目结构：

```text
repo-batch/
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                  # lint + Node 22/24 测试 + 覆盖率门槛 + 打包校验
│   │   └── publish.yml             # tag 触发的 OIDC 可信发布
│   └── dependabot.yml              # npm 与 Actions 依赖更新
├── bin/repoup.js                   # CLI 入口
├── src/index.js                    # 核心逻辑，导出 run(argv)
├── test/repoup.test.js             # Node 内置测试，全部使用临时仓库
├── eslint.config.js
├── README.md
├── CHANGELOG.md
├── LICENSE
└── package.json
```

### 发布

发布使用 **npm Trusted Publishing（OIDC）**，不需要 `NPM_TOKEN` secret，也不需要把 token 存到仓库里。

```bash
npm version major|minor|patch
git push origin main --follow-tags
```

推送 `v*` 标签会触发 `.github/workflows/publish.yml`：先复用 CI（lint + Node 22/24 测试 + 覆盖率门槛 + 打包校验），然后校验标签与 `package.json` 版本一致、确认该版本尚未发布，最后执行 `npm publish --access public --provenance`。也可以在 Actions 页面手动触发，但同样会拒绝已发布的版本。

发布工作流只在 `xuzeguo/repo-batch` 仓库执行，fork 不会发布到 npm。

## License

[MIT](./LICENSE)
