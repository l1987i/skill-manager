#!/bin/bash
# 发版：基于已同步到 GitHub 的代码打 tag，触发 Actions 发布 npm。
# 前提：代码与版本号均已同步到 main，工作区干净。

set -euo pipefail

readonly REPOSITORY_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$REPOSITORY_ROOT"

fail() {
  printf '发版失败：%s\n' "$1" >&2
  exit 1
}

# 工作区必须干净——发版不包含任何未同步的改动。
[[ -z "$(git status --porcelain)" ]] || fail '工作区有未提交的改动，请先同步到 GitHub。'

# 本地 HEAD 必须与远端 main 一致——tag 指向线上代码。
git fetch origin main || fail '无法获取远端 main。'
local_head="$(git rev-parse HEAD)"
remote_head="$(git rev-parse origin/main)"
[[ "$local_head" == "$remote_head" ]] || fail '本地与 origin/main 不一致，请先同步到 GitHub。'

version="v$(node -p "require('./package.json').version")"
if git rev-parse "$version" >/dev/null 2>&1 ||
   git ls-remote --exit-code --tags origin "refs/tags/$version" >/dev/null 2>&1; then
  fail "tag $version 已存在，请先在 package.json 升版本号并同步。"
fi

printf '==> 校验线上代码 %s\n' "${local_head:0:7}"
npm run typecheck || fail '类型检查未通过。'
npm test || fail '单元测试未通过。'

printf '==> 打 tag %s\n' "$version"
git tag "$version"
git push origin "$version" || fail 'tag 推送失败。'

printf '已基于 %s 打 tag %s，GitHub Actions 将自动发布到 npm。\n' "${local_head:0:7}" "$version"
