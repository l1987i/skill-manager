#!/bin/bash

set -euo pipefail

readonly LABEL='com.openai.codex-skill-manager'
readonly OWNER_MARKER='com.openai.codex-skill-manager/v1'
readonly SCRIPT_DIRECTORY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPOSITORY_ROOT="$(cd -- "$SCRIPT_DIRECTORY/.." && pwd -P)"
readonly SERVER_ENTRY="$REPOSITORY_ROOT/dist/server/index.js"
readonly SERVICE_TARGET="gui/$UID/$LABEL"

purge_data=false
lock_held=false

fail() {
  printf '卸载失败：%s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [[ "$lock_held" == 'true' ]]; then
    rmdir -- "$LOCK_PATH" 2>/dev/null || true
  fi
}

usage() {
  printf '用法：%s [--purge-data]\n' "${0##*/}" >&2
}

ensure_real_directory() {
  local directory="$1"
  if [[ -L "$directory" ]]; then
    fail "目录不能是符号链接：$directory"
  fi
  if [[ -e "$directory" && ! -d "$directory" ]]; then
    fail "路径不是目录：$directory"
  fi
  if [[ ! -e "$directory" ]]; then
    mkdir -- "$directory"
  fi
  local resolved
  resolved="$(cd -- "$directory" && pwd -P)" || fail "无法解析目录：$directory"
  [[ "$resolved" == "$directory" ]] || fail "目录越出真实 HOME：$directory"
}

validate_optional_directory() {
  local directory="$1"
  if [[ -L "$directory" ]]; then
    fail "目录不能是符号链接：$directory"
  fi
  if [[ -e "$directory" && ! -d "$directory" ]]; then
    fail "路径不是目录：$directory"
  fi
  if [[ -d "$directory" ]]; then
    local resolved
    resolved="$(cd -- "$directory" && pwd -P)" || fail "无法解析目录：$directory"
    [[ "$resolved" == "$directory" ]] || fail "目录越出真实 HOME：$directory"
  fi
}

reject_unsafe_plist_path() {
  if [[ -L "$PLIST_PATH" ]]; then
    fail "plist 不能是符号链接：$PLIST_PATH"
  fi
  if [[ -e "$PLIST_PATH" && ! -f "$PLIST_PATH" ]]; then
    fail "plist 不是普通文件：$PLIST_PATH"
  fi
}

plist_value() {
  plutil -extract "$2" raw -o - "$1" 2>/dev/null
}

validate_owned_plist() {
  local file_path="$1"
  plutil -lint "$file_path" >/dev/null 2>&1 ||
    fail "现有 plist 已损坏，拒绝删除：$file_path"
  local existing_label existing_marker existing_entry existing_entry_marker
  existing_label="$(plist_value "$file_path" Label)" ||
    fail "无法确认现有 plist 的归属，拒绝删除：$file_path"
  existing_marker="$(plist_value "$file_path" SkillManagerOwner)" ||
    fail "无法确认现有 plist 的归属，拒绝删除：$file_path"
  existing_entry="$(plist_value "$file_path" ProgramArguments.1)" ||
    fail "无法确认现有 plist 的启动入口，拒绝删除：$file_path"
  existing_entry_marker="$(plist_value "$file_path" SkillManagerEntry)" ||
    fail "无法确认现有 plist 的启动入口，拒绝删除：$file_path"
  if [[ "$existing_label" != "$LABEL" ||
        "$existing_marker" != "$OWNER_MARKER" ||
        "$existing_entry" != "$SERVER_ENTRY" ||
        "$existing_entry_marker" != "$SERVER_ENTRY" ]]; then
    fail "现有 plist 不属于当前项目的 Skill 管理器，拒绝删除：$file_path"
  fi
}

file_identity() {
  stat -f '%d:%i' "$1"
}

revalidate_plist() {
  reject_unsafe_plist_path
  [[ -f "$PLIST_PATH" ]] || fail "现有 plist 在操作前消失：$PLIST_PATH"
  [[ "$(file_identity "$PLIST_PATH")" == "$plist_identity" ]] ||
    fail '现有 plist 在操作期间被替换，已中止。'
  validate_owned_plist "$PLIST_PATH"
}

get_launch_state() {
  local status
  if launchctl print "$SERVICE_TARGET" >/dev/null 2>&1; then
    printf 'loaded\n'
    return 0
  else
    status=$?
  fi
  if [[ "$status" -eq 113 ]]; then
    printf 'absent\n'
    return 0
  fi
  return "$status"
}

confirmed_launch_state() {
  local state
  state="$(get_launch_state)" ||
    fail "无法读取 launchd 服务状态：$SERVICE_TARGET"
  printf '%s\n' "$state"
}

make_unused_path() {
  local candidate
  candidate="$(mktemp "$LAUNCH_AGENTS_DIRECTORY/.$LABEL.remove.XXXXXX")"
  rm -f -- "$candidate"
  printf '%s\n' "$candidate"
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

trap cleanup EXIT

[[ "$(uname -s)" == 'Darwin' ]] || fail '仅支持 macOS。'
for command_name in launchctl plutil stat; do
  command -v "$command_name" >/dev/null 2>&1 || fail "缺少必要命令：$command_name"
done

[[ -n "${HOME:-}" && -d "$HOME" ]] || fail 'HOME 目录无效。'
readonly REAL_HOME="$(cd -- "$HOME" && pwd -P)"
[[ "$REAL_HOME" == /* && "$REAL_HOME" != '/' ]] || fail '无法安全解析 HOME。'
readonly LIBRARY_DIRECTORY="$REAL_HOME/Library"
readonly LAUNCH_AGENTS_DIRECTORY="$LIBRARY_DIRECTORY/LaunchAgents"
readonly APPLICATION_SUPPORT_PARENT="$LIBRARY_DIRECTORY/Application Support"
readonly APP_SUPPORT_DIRECTORY="$APPLICATION_SUPPORT_PARENT/Codex Skill Manager"
readonly PLIST_PATH="$LAUNCH_AGENTS_DIRECTORY/$LABEL.plist"
readonly LOCK_PATH="$LAUNCH_AGENTS_DIRECTORY/.$LABEL.lock"

ensure_real_directory "$LIBRARY_DIRECTORY"
ensure_real_directory "$LAUNCH_AGENTS_DIRECTORY"
validate_optional_directory "$APPLICATION_SUPPORT_PARENT"
validate_optional_directory "$APP_SUPPORT_DIRECTORY"
reject_unsafe_plist_path

if [[ -L "$LOCK_PATH" ]] || ! mkdir -- "$LOCK_PATH" 2>/dev/null; then
  fail "另一个 Skill 管理器服务操作正在进行：$LOCK_PATH"
fi
lock_held=true
chmod 0700 "$LOCK_PATH"

reject_unsafe_plist_path
plist_identity=''
if [[ -f "$PLIST_PATH" ]]; then
  validate_owned_plist "$PLIST_PATH"
  plist_identity="$(file_identity "$PLIST_PATH")"
fi

state="$(confirmed_launch_state)"
if [[ "$state" == 'loaded' ]]; then
  [[ -n "$plist_identity" ]] ||
    fail '发现已加载服务但没有可验证的管理器 plist，拒绝停止。'
  revalidate_plist
  if ! launchctl bootout "$SERVICE_TARGET" >/dev/null 2>&1; then
    fail '无法停止 Skill 管理器服务，未删除 plist 或日志。'
  fi
  [[ "$(confirmed_launch_state)" == 'absent' ]] ||
    fail 'Skill 管理器服务未完全停止，未删除 plist 或日志。'
fi

if [[ -n "$plist_identity" ]]; then
  revalidate_plist
  retired_plist="$(make_unused_path)"
  mv -n -- "$PLIST_PATH" "$retired_plist"
  if [[ -e "$PLIST_PATH" || ! -f "$retired_plist" ||
        "$(file_identity "$retired_plist")" != "$plist_identity" ]]; then
    if [[ ! -e "$PLIST_PATH" && -f "$retired_plist" ]]; then
      mv -n -- "$retired_plist" "$PLIST_PATH" || true
    fi
    fail 'plist 在删除瞬间发生变化；未删除替换文件。'
  fi
  rm -f -- "$retired_plist"
fi

if [[ -d "$APP_SUPPORT_DIRECTORY" ]]; then
  app_support_identity="$(file_identity "$APP_SUPPORT_DIRECTORY")"
  validate_optional_directory "$APP_SUPPORT_DIRECTORY"
  [[ "$(file_identity "$APP_SUPPORT_DIRECTORY")" == "$app_support_identity" ]] ||
    fail '管理器数据目录在操作期间被替换，已中止。'

  if [[ "$purge_data" == 'true' ]]; then
    resolved_app_support="$(cd -- "$APP_SUPPORT_DIRECTORY" && pwd -P)"
    if [[ "$resolved_app_support" != "$REAL_HOME/Library/Application Support/Codex Skill Manager" ||
          -L "$APP_SUPPORT_DIRECTORY" ]]; then
      fail '数据目录未通过真实 HOME 路径检查，未删除任何数据。'
    fi
    [[ "$(file_identity "$APP_SUPPORT_DIRECTORY")" == "$app_support_identity" ]] ||
      fail '管理器数据目录在删除前被替换，已中止。'
    rm -rf -- "$APP_SUPPORT_DIRECTORY"
  else
    rm -f -- \
      "$APP_SUPPORT_DIRECTORY/service.out.log" \
      "$APP_SUPPORT_DIRECTORY/service.err.log"
  fi
fi

if [[ "$purge_data" == 'true' ]]; then
  printf 'Skill 管理器服务和本地管理器数据已删除。\n'
else
  printf 'Skill 管理器服务已删除；用户数据和配置已保留在：%s\n' \
    "$APP_SUPPORT_DIRECTORY"
fi
