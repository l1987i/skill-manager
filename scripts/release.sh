#!/bin/bash
# 手动发版：校验 → 构建 → 提交 → 打 tag → 推送。
# GitHub Actions 收到 tag 后自动发布到 npm。

set -euo pipefail

readonly REPOSITORY_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPOSITORY_ROOT"

fail() {
  printf '发版失败：%s\n' "$1" >&2
  exit 1
}

[[ -n "$(git status --porcelain)" ]] || fail '没有待提交的改动。'

printf '==> 类型检查\n'
npm run typecheck || fail '类型检查未通过。'

printf '==> 单元测试\n'
npm test || fail '单元测试未通过。'

printf '==> 构建\n'
npm run build || fail '构建失败。'

printf '==> 提交与推送\n'
git add -A
git commit -m "chore: release $(node -p "require('./package.json').version")"
git push origin HEAD

version="v$(node -p "require('./package.json').version")"
if git rev-parse "$version" >/dev/null 2>&1; then
  fail "tag $version 已存在，请先升级 package.json 版本号。"
fi
git tag "$version"
git push origin "$version"

printf '已推送 %s，GitHub Actions 将自动发布到 npm。\n' "$version"
