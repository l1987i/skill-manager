#!/bin/bash

set -euo pipefail

readonly LABEL='com.openai.codex-skill-manager'
readonly OWNER_MARKER='com.openai.codex-skill-manager/v1'
readonly PLIST_PATH="$HOME/Library/LaunchAgents/$LABEL.plist"
readonly APP_SUPPORT_DIRECTORY="$HOME/Library/Application Support/Codex Skill Manager"
readonly EXPECTED_APP_SUPPORT_DIRECTORY="$HOME/Library/Application Support/Codex Skill Manager"
readonly SERVICE_TARGET="gui/$UID/$LABEL"

purge_data=false

fail() {
  printf '卸载失败：%s\n' "$1" >&2
  exit 1
}

usage() {
  printf '用法：%s [--purge-data]\n' "${0##*/}" >&2
}

for argument in "$@"; do
  case "$argument" in
    --purge-data)
      purge_data=true
      ;;
    *)
      usage
      fail "未知参数：$argument"
      ;;
  esac
done

(( $# <= 1 )) || {
  usage
  fail '参数重复。'
}

[[ "$(uname -s)" == 'Darwin' ]] || fail '仅支持 macOS。'
command -v launchctl >/dev/null 2>&1 || fail '缺少必要命令：launchctl'
command -v plutil >/dev/null 2>&1 || fail '缺少必要命令：plutil'

if [[ -e "$PLIST_PATH" ]]; then
  plutil -lint "$PLIST_PATH" >/dev/null 2>&1 ||
    fail "现有 plist 已损坏，拒绝删除：$PLIST_PATH"
  existing_label="$(plutil -extract Label raw -o - "$PLIST_PATH" 2>/dev/null)" ||
    fail "无法确认现有 plist 的归属，拒绝删除：$PLIST_PATH"
  existing_marker="$(plutil -extract SkillManagerOwner raw -o - "$PLIST_PATH" 2>/dev/null)" ||
    fail "无法确认现有 plist 的归属，拒绝删除：$PLIST_PATH"
  if [[ "$existing_label" != "$LABEL" || "$existing_marker" != "$OWNER_MARKER" ]]; then
    fail "现有 plist 不属于 Skill 管理器，拒绝删除：$PLIST_PATH"
  fi
fi

launchctl bootout "gui/$UID/$LABEL" >/dev/null 2>&1 || true

if [[ -e "$PLIST_PATH" ]]; then
  rm -f -- "$PLIST_PATH"
fi

rm -f -- \
  "$APP_SUPPORT_DIRECTORY/service.out.log" \
  "$APP_SUPPORT_DIRECTORY/service.err.log"

if [[ "$purge_data" == 'true' ]]; then
  if [[ -z "$HOME" || "$HOME" == '/' || "$HOME" != /* ||
        "$APP_SUPPORT_DIRECTORY" != "$EXPECTED_APP_SUPPORT_DIRECTORY" ||
        "$APP_SUPPORT_DIRECTORY" == '/' ]]; then
    fail '数据目录安全检查失败，未删除任何数据。'
  fi
  rm -rf -- "$APP_SUPPORT_DIRECTORY"
  printf 'Skill 管理器服务和本地管理器数据已删除。\n'
else
  printf 'Skill 管理器服务已删除；用户数据和配置已保留在：%s\n' \
    "$APP_SUPPORT_DIRECTORY"
fi
