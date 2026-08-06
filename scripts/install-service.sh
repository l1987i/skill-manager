#!/bin/bash

set -euo pipefail

readonly LABEL='com.openai.codex-skill-manager'
readonly OWNER_MARKER='com.openai.codex-skill-manager/v1'
readonly PORT='43127'
readonly SCRIPT_DIRECTORY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPOSITORY_ROOT="$(cd -- "$SCRIPT_DIRECTORY/.." && pwd -P)"
readonly SERVER_ENTRY="$REPOSITORY_ROOT/dist/server/index.js"
readonly LAUNCH_AGENTS_DIRECTORY="$HOME/Library/LaunchAgents"
readonly PLIST_PATH="$LAUNCH_AGENTS_DIRECTORY/$LABEL.plist"
readonly APP_SUPPORT_DIRECTORY="$HOME/Library/Application Support/Codex Skill Manager"
readonly STDOUT_PATH="$APP_SUPPORT_DIRECTORY/service.out.log"
readonly STDERR_PATH="$APP_SUPPORT_DIRECTORY/service.err.log"
readonly SERVICE_TARGET="gui/$UID/$LABEL"
readonly HEALTH_URL="http://127.0.0.1:$PORT/api/health"

temporary_plist=''

cleanup() {
  if [[ -n "$temporary_plist" && -e "$temporary_plist" ]]; then
    rm -f -- "$temporary_plist"
  fi
}

fail() {
  printf '安装失败：%s\n' "$1" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少必要命令：$1"
}

plist_value() {
  plutil -extract "$1" raw -o - "$PLIST_PATH" 2>/dev/null
}

validate_existing_plist() {
  plutil -lint "$PLIST_PATH" >/dev/null 2>&1 ||
    fail "现有 plist 已损坏，拒绝覆盖：$PLIST_PATH"

  local existing_label existing_marker existing_entry
  existing_label="$(plist_value Label)" ||
    fail "无法确认现有 plist 的归属，拒绝覆盖：$PLIST_PATH"
  existing_marker="$(plist_value SkillManagerOwner)" ||
    fail "无法确认现有 plist 的归属，拒绝覆盖：$PLIST_PATH"
  existing_entry="$(plist_value ProgramArguments.1)" ||
    fail "无法确认现有 plist 的启动入口，拒绝覆盖：$PLIST_PATH"

  if [[ "$existing_label" != "$LABEL" ||
        "$existing_marker" != "$OWNER_MARKER" ||
        "$existing_entry" != "$SERVER_ENTRY" ]]; then
    fail "现有 plist 不属于当前项目的 Skill 管理器，拒绝覆盖：$PLIST_PATH"
  fi
}

validate_node_version() {
  local version major minor patch
  version="$("$NODE_PATH" --version 2>/dev/null)" ||
    fail '无法读取 Node.js 版本。'
  version="${version#v}"
  IFS='.' read -r major minor patch <<< "$version"

  if [[ ! "$major" =~ ^[0-9]+$ || ! "$minor" =~ ^[0-9]+$ ||
        ! "$patch" =~ ^[0-9]+$ ]]; then
    fail "无法识别 Node.js 版本：$version"
  fi
  if (( major < 22 || (major == 22 && minor < 12) )); then
    fail "需要 Node.js 22.12 或更高版本，当前为 $version。"
  fi
}

create_plist() {
  temporary_plist="$(mktemp "$LAUNCH_AGENTS_DIRECTORY/.$LABEL.plist.XXXXXX")"
  plutil -create xml1 "$temporary_plist"
  plutil -insert Label -string "$LABEL" "$temporary_plist"
  plutil -insert SkillManagerOwner -string "$OWNER_MARKER" "$temporary_plist"
  plutil -insert SkillManagerEntry -string "$SERVER_ENTRY" "$temporary_plist"
  plutil -insert ProgramArguments -array "$temporary_plist"
  plutil -insert ProgramArguments.0 -string "$NODE_PATH" "$temporary_plist"
  plutil -insert ProgramArguments.1 -string "$SERVER_ENTRY" "$temporary_plist"
  plutil -insert WorkingDirectory -string "$REPOSITORY_ROOT" "$temporary_plist"
  plutil -insert RunAtLoad -bool true "$temporary_plist"
  plutil -insert KeepAlive -dictionary "$temporary_plist"
  plutil -insert KeepAlive.SuccessfulExit -bool false "$temporary_plist"
  plutil -insert StandardOutPath -string "$STDOUT_PATH" "$temporary_plist"
  plutil -insert StandardErrorPath -string "$STDERR_PATH" "$temporary_plist"
  plutil -lint "$temporary_plist" >/dev/null
  chmod 0600 "$temporary_plist"
}

trap cleanup EXIT

[[ "$(uname -s)" == 'Darwin' ]] || fail '仅支持 macOS。'
for command_name in node npm curl launchctl plutil; do
  require_command "$command_name"
done

readonly NODE_PATH="$(command -v node)"
validate_node_version

if [[ -e "$PLIST_PATH" ]]; then
  validate_existing_plist
fi

cd "$REPOSITORY_ROOT"
if ! npm ci; then
  fail 'npm ci 失败；依赖未安装，服务配置未更改。'
fi
if ! npm run build; then
  fail 'npm run build 失败；构建未完成，服务配置未更改。'
fi

[[ -f "$SERVER_ENTRY" ]] || fail "构建产物不存在：$SERVER_ENTRY"

mkdir -p "$LAUNCH_AGENTS_DIRECTORY" "$APP_SUPPORT_DIRECTORY"
chmod 0700 "$APP_SUPPORT_DIRECTORY"
create_plist

launchctl bootout "gui/$UID/$LABEL" >/dev/null 2>&1 || true

mv -f -- "$temporary_plist" "$PLIST_PATH"
temporary_plist=''
chmod 0600 "$PLIST_PATH"

if ! launchctl bootstrap "gui/$UID" "$PLIST_PATH"; then
  fail "无法加载服务。请检查 $STDERR_PATH 后重新运行 $SCRIPT_DIRECTORY/install-service.sh"
fi
if ! launchctl kickstart -k "$SERVICE_TARGET"; then
  fail "无法启动服务。请检查 $STDERR_PATH 后重新运行 $SCRIPT_DIRECTORY/install-service.sh"
fi

healthy=false
for _attempt in {1..30}; do
  if curl --fail --silent --show-error --max-time 1 "$HEALTH_URL" >/dev/null; then
    healthy=true
    break
  fi
  sleep 0.2
done

if [[ "$healthy" != 'true' ]]; then
  printf '服务未在预期时间内就绪。\n日志：%s 和 %s\n恢复：重新运行 %s/install-service.sh\n' \
    "$STDOUT_PATH" "$STDERR_PATH" "$SCRIPT_DIRECTORY" >&2
  exit 1
fi

printf 'Skill 管理器已安装：http://127.0.0.1:%s/\n' "$PORT"
