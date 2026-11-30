# codex-skill-manager

本地 Skill 管理器：统一管理 Codex、WorkBuddy、Claude Code、CC Switch 等 CLI 的 Skill 清单、标签与调用量。

## 安装

无需 npm 账号，直接从 GitHub 安装：

```bash
npm install -g github:l1987i/skill-manager
codex-skill-manager install
```

发布到 npm 后也可：`npm install -g codex-skill-manager`。

支持 **macOS 与 Windows**，需要 Node.js ≥ 22.12。安装后访问 http://127.0.0.1:43127/ 。

- macOS：注册 launchd 服务，登录自启
- Windows：写入用户启动文件夹，登录自启（无需管理员权限）

## 命令

- `codex-skill-manager install` — 安装并启动本地服务
- `codex-skill-manager uninstall [--purge-data]` — 卸载服务
- `codex-skill-manager status` — 查看服务状态
- `codex-skill-manager upgrade` — 升级到最新版
- `codex-skill-manager skill` — 将 Skill 入口安装到各 CLI 的 skills 目录

## 数据

- 清单来源：`~/.codex/skills`、`~/.agents/skills`、`~/.cc-switch/skills`、`~/.workbuddy/skills`、`~/.claude/skills`、`~/.codex/plugins/cache`
- 调用量：`~/.codex/sessions/*.jsonl`、`~/.workbuddy/traces/*.jsonl`、`~/.claude/projects/**/*.jsonl` 三源合并统计，同名 Skill 累计到同一数值
- 数据目录：macOS `~/Library/Application Support/Codex Skill Manager`；Windows `%APPDATA%\Codex Skill Manager`（所有 CLI 共享）
- 可用环境变量覆盖会话路径：`SKILL_MANAGER_SESSIONS_DIR`、`SKILL_MANAGER_WORKBUDDY_TRACES_DIR`、`SKILL_MANAGER_CLAUDE_PROJECTS_DIR`、`SKILL_MANAGER_DATA_DIR`

## 开发

```bash
npm ci
npm run build
npm test
npm run typecheck
npm run release   # 校验已同步的代码 → 打 tag → 推送，触发 Actions 发布 npm
```

发版流程：先改代码并同步到 GitHub，在 `package.json` 升版本号后再次同步，然后执行 `npm run release`。脚本会确保工作区干净、本地与 `origin/main` 一致，基于线上代码打 `v<版本号>` tag，不会打包未同步的改动。

发布采用 npm Trusted Publishing（OIDC），无需 `NPM_TOKEN`。首次需在 npmjs.com 包设置 → Trusted publishing 绑定仓库 `l1987i/skill-manager`、工作流 `release.yml`。
