#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(moduleDirectory, '..');
const scriptsDirectory = path.join(packageRoot, 'scripts');
const skillTemplate = path.join(packageRoot, 'skill', 'SKILL.md');
const port = process.env.SKILL_MANAGER_PORT ?? '43127';
const healthUrl = `http://127.0.0.1:${port}/api/health`;

const usage = `codex-skill-manager — 本地 Skill 管理器

用法:
  codex-skill-manager install              安装/启动本地服务（macOS launchd / Windows 启动项）
  codex-skill-manager uninstall [--purge-data]  卸载服务（--purge-data 同时删除数据）
  codex-skill-manager status               查看服务状态与访问地址
  codex-skill-manager upgrade              升级到最新版并重启服务
  codex-skill-manager skill                将 Skill 入口安装到各 CLI 的 skills 目录
  codex-skill-manager help                 显示本帮助

所有 CLI 共享同一份数据目录：
  macOS   ~/Library/Application Support/Codex Skill Manager
  Windows %APPDATA%\\Codex Skill Manager
`;

const fail = (message: string): never => {
  process.stderr.write(`${message}\n`);
  process.exit(1);
};

const runScript = (baseName: string, args: string[] = []): void => {
  const windows = process.platform === 'win32';
  const script = path.join(
    scriptsDirectory,
    windows ? `${baseName}.ps1` : `${baseName}.sh`,
  );
  if (!existsSync(script)) fail(`找不到脚本：${script}`);
  const command = windows ? 'powershell.exe' : '/bin/bash';
  const commandArgs = windows
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...args]
    : [script, ...args];
  const result = spawnSync(command, commandArgs, {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
};

const runNpm = (args: string[]): void => {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, args, { stdio: 'inherit', env: process.env });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
};

const installSkill = (): void => {
  if (!existsSync(skillTemplate)) fail(`找不到 Skill 模板：${skillTemplate}`);
  const template = readFileSync(skillTemplate, 'utf8');
  const home = os.homedir();
  const targets = [
    path.join(home, '.codex', 'skills'),
    path.join(home, '.agents', 'skills'),
    path.join(home, '.cc-switch', 'skills'),
    path.join(home, '.workbuddy', 'skills'),
    path.join(home, '.claude', 'skills'),
  ];
  const name = 'codex-skill-manager';
  for (const roots of targets) {
    const directory = path.join(roots, name);
    try {
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, 'SKILL.md'), template);
      process.stdout.write(`已安装 Skill：${directory}\n`);
    } catch (error) {
      process.stderr.write(`安装失败 ${directory}：${String(error)}\n`);
    }
  }
  process.stdout.write(
    `提示：Skill 通过 http://127.0.0.1:${port}/ 访问管理器，请先运行 codex-skill-manager install。\n`,
  );
};

const status = async (): Promise<void> => {
  try {
    const response = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) fail(`服务返回 ${response.status}`);
    const body = await response.text();
    process.stdout.write(`服务运行中：${healthUrl}\n${body}\n`);
    process.stdout.write(`管理界面：http://127.0.0.1:${port}/\n`);
  } catch {
    fail('服务未运行，请先运行 codex-skill-manager install');
  }
};

const [command = 'help', ...args] = process.argv.slice(2);

switch (command) {
  case 'install':
    runScript('install-service');
    break;
  case 'uninstall':
    runScript('uninstall-service', args);
    break;
  case 'status':
    await status();
    break;
  case 'upgrade':
    runNpm(['install', '-g', 'codex-skill-manager@latest']);
    runScript('install-service');
    break;
  case 'skill':
    installSkill();
    break;
  case 'help':
  case '--help':
  case '-h':
    process.stdout.write(usage);
    break;
  default:
    fail(`未知命令：${command}\n\n${usage}`);
}
