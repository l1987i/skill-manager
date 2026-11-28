---
name: codex-skill-manager
description: 管理本机所有 CLI 的 Skill——查看清单、标签、调用量，安装或卸载 Skill。当用户询问「有哪些 skill」「某个 skill 用了多少次」「帮我装一个 skill」时触发。本地服务地址为 http://127.0.0.1:43127/，若未运行则先执行 codex-skill-manager install。
---

# Codex Skill Manager

统一管理 Codex、WorkBuddy、Claude Code、CC Switch 等 CLI 的 Skill。所有 CLI 共享同一份数据与累计调用量。

## 前置检查

```bash
curl -sf http://127.0.0.1:43127/api/health || codex-skill-manager install
```

## 常用操作

- 打开管理界面：`open http://127.0.0.1:43127/`
- 查看 Skill 清单与来源：`curl -s http://127.0.0.1:43127/api/inventory`
- 查看调用量排名：`curl -s http://127.0.0.1:43127/api/usage`
- 安装 Skill：在管理界面选择目标 CLI 后确认，或用命令行 `codex-skill-manager install`
- 更新程序：`codex-skill-manager upgrade`
- 卸载程序：`codex-skill-manager uninstall`（保留数据）或 `codex-skill-manager uninstall --purge-data`（删除数据）

## 数据来源

- Skill 清单：扫描 `~/.codex/skills`、`~/.agents/skills`、`~/.cc-switch/skills`、`~/.workbuddy/skills`、`~/.codex/plugins/cache`
- 调用量：`~/.codex/sessions/*.jsonl` 与 `~/.workbuddy/traces/*.jsonl` 合并统计，同名 Skill 累计到同一数值
- 数据目录：`~/Library/Application Support/Codex Skill Manager`
