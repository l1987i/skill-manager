#!/bin/bash

set -euo pipefail

readonly LABEL='com.openai.codex-skill-manager'
readonly OWNER_MARKER='com.openai.codex-skill-manager/v1'
readonly PORT='43127'
readonly SCRIPT_DIRECTORY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPOSITORY_ROOT="$(cd -- "$SCRIPT_DIRECTORY/.." && pwd -P)"
readonly SERVER_ENTRY="$REPOSITORY_ROOT/dist/server/index.js"
readonly SERVICE_TARGET="gui/$UID/$LABEL"
readonly HEALTH_URL="http://127.0.0.1:$PORT/api/health"

temporary_plist=''
retired_plist=''
published_identity=''
lock_held=false
prior_was_loaded=false

fail() {
  printf '安装失败：%s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [[ -n "$temporary_plist" && -e "$temporary_plist" ]]; then
    rm -f -- "$temporary_plist"
  fi
  if [[ "$lock_held" == 'true' ]]; then
    rmdir -- "$LOCK_PATH" 2>/dev/null || true
  fi
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少必要命令：$1"
}

ensure_real_directory() {
  local directory="$1"
  local mode="${2:-}"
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
  if [[ -n "$mode" ]]; then
    chmod "$mode" "$directory"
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
  local file_path="$1"
  local key="$2"
  plutil -extract "$key" raw -o - "$file_path" 2>/dev/null
}

validate_owned_plist() {
  local file_path="$1"
  plutil -lint "$file_path" >/dev/null 2>&1 ||
    fail "现有 plist 已损坏，拒绝覆盖：$file_path"

  local existing_label existing_marker existing_entry existing_entry_marker
  existing_label="$(plist_value "$file_path" Label)" ||
    fail "无法确认现有 plist 的归属，拒绝覆盖：$file_path"
  existing_marker="$(plist_value "$file_path" SkillManagerOwner)" ||
    fail "无法确认现有 plist 的归属，拒绝覆盖：$file_path"
  existing_entry="$(plist_value "$file_path" ProgramArguments.1)" ||
    fail "无法确认现有 plist 的启动入口，拒绝覆盖：$file_path"
  existing_entry_marker="$(plist_value "$file_path" SkillManagerEntry)" ||
    fail "无法确认现有 plist 的启动入口，拒绝覆盖：$file_path"

  if [[ "$existing_label" != "$LABEL" ||
        "$existing_marker" != "$OWNER_MARKER" ||
        "$existing_entry" != "$SERVER_ENTRY" ||
        "$existing_entry_marker" != "$SERVER_ENTRY" ]]; then
    fail "现有 plist 不属于当前项目的 Skill 管理器，拒绝覆盖：$file_path"
  fi
}

file_identity() {
  stat -f '%d:%i' "$1"
}

revalidate_prior_plist() {
  reject_unsafe_plist_path
  [[ -f "$PLIST_PATH" ]] || fail "现有 plist 在操作前消失：$PLIST_PATH"
  [[ "$(file_identity "$PLIST_PATH")" == "$prior_identity" ]] ||
    fail "现有 plist 在操作期间被替换，已中止。"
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
  candidate="$(mktemp "$LAUNCH_AGENTS_DIRECTORY/.$LABEL.$1.XXXXXX")"
  rm -f -- "$candidate"
  printf '%s\n' "$candidate"
}

create_plist() {
  temporary_plist="$(mktemp "$LAUNCH_AGENTS_DIRECTORY/.$LABEL.new.XXXXXX")"
  plutil -create xml1 "$temporary_plist"
  plutil -insert Label -string "$LABEL" "$temporary_plist"
  plutil -insert SkillManagerOwner -string "$OWNER_MARKER" "$temporary_plist"
  plutil -insert SkillManagerEntry -string "$SERVER_ENTRY" "$temporary_plist"
  plutil -insert ProgramArguments -array "$temporary_plist"
  plutil -insert ProgramArguments.0 -string "$NODE_PATH" "$temporary_plist"
  plutil -insert ProgramArguments.1 -string "$SERVER_ENTRY" "$temporary_plist"
  plutil -insert RunAtLoad -bool true "$temporary_plist"
  plutil -insert KeepAlive -dictionary "$temporary_plist"
  plutil -insert KeepAlive.SuccessfulExit -bool false "$temporary_plist"
  plutil -insert StandardOutPath -string "$STDOUT_PATH" "$temporary_plist"
  plutil -insert StandardErrorPath -string "$STDERR_PATH" "$temporary_plist"
  plutil -lint "$temporary_plist" >/dev/null
  chmod 0600 "$temporary_plist"
}

remove_published_plist() {
  if [[ ! -e "$PLIST_PATH" && ! -L "$PLIST_PATH" ]]; then
    return 0
  fi
  if [[ -L "$PLIST_PATH" || ! -f "$PLIST_PATH" ||
        "$(file_identity "$PLIST_PATH")" != "$published_identity" ]]; then
    printf '回滚未删除被替换的 plist：%s\n' "$PLIST_PATH" >&2
    return 1
  fi
  local discarded
  discarded="$(make_unused_path discard)"
  mv -n -- "$PLIST_PATH" "$discarded"
  if [[ -e "$PLIST_PATH" || ! -f "$discarded" ||
        "$(file_identity "$discarded")" != "$published_identity" ]]; then
    printf '回滚无法安全移除新 plist：%s\n' "$PLIST_PATH" >&2
    return 1
  fi
  rm -f -- "$discarded"
  published_identity=''
}

rollback_install() {
  local state
  state="$(get_launch_state)" || {
    printf '回滚无法读取 launchd 状态；保留当前 plist 供人工恢复：%s\n' \
      "$PLIST_PATH" >&2
    return 1
  }
  if [[ "$state" == 'loaded' ]]; then
    if ! launchctl bootout "$SERVICE_TARGET" >/dev/null 2>&1; then
      printf '回滚无法停止新服务；未删除其 plist：%s\n' "$PLIST_PATH" >&2
      return 1
    fi
    state="$(get_launch_state)" || return 1
    if [[ "$state" != 'absent' ]]; then
      printf '回滚后服务仍处于加载状态；未删除其 plist。\n' >&2
      return 1
    fi
  fi

  remove_published_plist || return 1

  if [[ -n "$retired_plist" ]]; then
    if [[ -e "$PLIST_PATH" || -L "$PLIST_PATH" ]]; then
      printf '回滚路径被占用；旧 plist 保留在：%s\n' "$retired_plist" >&2
      return 1
    fi
    mv -n -- "$retired_plist" "$PLIST_PATH"
    if [[ -e "$retired_plist" || ! -f "$PLIST_PATH" ]]; then
      printf '无法恢复旧 plist；备份保留在：%s\n' "$retired_plist" >&2
      return 1
    fi
    retired_plist=''
    if [[ "$prior_was_loaded" == 'true' ]]; then
      if ! launchctl bootstrap "gui/$UID" "$PLIST_PATH"; then
        printf '旧 plist 已恢复但服务未加载。恢复：launchctl bootstrap gui/%s %s\n' \
          "$UID" "$PLIST_PATH" >&2
        return 1
      fi
    fi
  fi
}

fail_with_rollback() {
  local message="$1"
  rollback_install || true
  fail "$message 日志：$STDOUT_PATH 和 $STDERR_PATH"
}

health_is_manager() {
  local body="$1"
  printf '%s' "$body" | "$NODE_PATH" -e '
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { input += chunk; });
    process.stdin.on("end", () => {
      try {
        const value = JSON.parse(input);
        process.exit(value?.status === "ok" && value?.service === "codex-skill-manager" ? 0 : 1);
      } catch {
        process.exit(1);
      }
    });
  ' >/dev/null 2>&1
}

validate_node_version() {
  local version major minor patch
  version="$("$NODE_PATH" --version 2>/dev/null)" ||
    fail '无法读取 Node.js 版本。'
  version="${version#v}"
  IFS='.' read -r major minor patch <<< "$version"
  if [[ ! "$major" =~ ^[0-9]+$ || ! "$minor" =~ ^[0-9]+$ ||
        ! "$patch" =~ ^[0-9]+$ ]]; then
    fail "无法识别 Node.js 版本：${version}"
  fi
  if (( major < 22 || (major == 22 && minor < 12) )); then
    fail "需要 Node.js 22.12 或更高版本，当前为 ${version}。"
  fi
}

trap cleanup EXIT

[[ "$(uname -s)" == 'Darwin' ]] || fail '仅支持 macOS。'
for command_name in node npm curl launchctl plutil stat; do
  require_command "$command_name"
done

readonly NODE_PATH="$(command -v node)"
validate_node_version

[[ -n "${HOME:-}" && -d "$HOME" ]] || fail 'HOME 目录无效。'
readonly REAL_HOME="$(cd -- "$HOME" && pwd -P)"
[[ "$REAL_HOME" == /* && "$REAL_HOME" != '/' ]] || fail '无法安全解析 HOME。'
readonly LIBRARY_DIRECTORY="$REAL_HOME/Library"
readonly LAUNCH_AGENTS_DIRECTORY="$LIBRARY_DIRECTORY/LaunchAgents"
readonly APPLICATION_SUPPORT_PARENT="$LIBRARY_DIRECTORY/Application Support"
readonly APP_SUPPORT_DIRECTORY="$APPLICATION_SUPPORT_PARENT/Codex Skill Manager"
readonly PLIST_PATH="$LAUNCH_AGENTS_DIRECTORY/$LABEL.plist"
readonly LOCK_PATH="$LAUNCH_AGENTS_DIRECTORY/.$LABEL.lock"
readonly STDOUT_PATH="$APP_SUPPORT_DIRECTORY/service.out.log"
readonly STDERR_PATH="$APP_SUPPORT_DIRECTORY/service.err.log"

ensure_real_directory "$LIBRARY_DIRECTORY"
ensure_real_directory "$LAUNCH_AGENTS_DIRECTORY"
ensure_real_directory "$APPLICATION_SUPPORT_PARENT"
ensure_real_directory "$APP_SUPPORT_DIRECTORY" 0700

reject_unsafe_plist_path
if [[ -f "$PLIST_PATH" ]]; then
  validate_owned_plist "$PLIST_PATH"
fi

# npm 发布包已包含 dist，无需重新安装依赖与构建；源码检出时才构建。
if [[ ! -f "$SERVER_ENTRY" ]]; then
  cd "$REPOSITORY_ROOT"
  if ! npm ci; then
    fail 'npm ci 失败；依赖未安装，服务配置未更改。'
  fi
  if ! npm run build; then
    fail 'npm run build 失败；构建未完成，服务配置未更改。'
  fi
fi
[[ -f "$SERVER_ENTRY" ]] || fail "构建产物不存在：$SERVER_ENTRY"

if [[ -L "$LOCK_PATH" ]] || ! mkdir -- "$LOCK_PATH" 2>/dev/null; then
  fail "另一个 Skill 管理器服务操作正在进行：$LOCK_PATH"
fi
lock_held=true
chmod 0700 "$LOCK_PATH"

reject_unsafe_plist_path
prior_identity=''
if [[ -f "$PLIST_PATH" ]]; then
  validate_owned_plist "$PLIST_PATH"
  prior_identity="$(file_identity "$PLIST_PATH")"
fi
create_plist

state="$(confirmed_launch_state)"
if [[ "$state" == 'loaded' ]]; then
  [[ -n "$prior_identity" ]] ||
    fail '发现已加载服务但没有可验证的管理器 plist，拒绝替换。'
  revalidate_prior_plist
  if ! launchctl bootout "$SERVICE_TARGET" >/dev/null 2>&1; then
    fail '无法停止现有 Skill 管理器服务，未修改 plist。'
  fi
  [[ "$(confirmed_launch_state)" == 'absent' ]] ||
    fail '现有 Skill 管理器服务未完全停止，未修改 plist。'
  prior_was_loaded=true
fi

if [[ -n "$prior_identity" ]]; then
  revalidate_prior_plist
fi

if [[ -n "$prior_identity" ]]; then
  retired_plist="$(make_unused_path prior)"
  mv -n -- "$PLIST_PATH" "$retired_plist"
  if [[ -e "$PLIST_PATH" || ! -f "$retired_plist" ||
        "$(file_identity "$retired_plist")" != "$prior_identity" ]]; then
    if [[ ! -e "$PLIST_PATH" && -f "$retired_plist" ]]; then
      mv -n -- "$retired_plist" "$PLIST_PATH" || true
    fi
    fail '现有 plist 在替换瞬间发生变化，已中止。'
  fi
elif [[ -e "$PLIST_PATH" || -L "$PLIST_PATH" ]]; then
  fail 'plist 路径在发布前被占用，已中止。'
fi

mv -n -- "$temporary_plist" "$PLIST_PATH"
if [[ -e "$temporary_plist" || ! -f "$PLIST_PATH" ]]; then
  fail_with_rollback '无法安全发布新的 plist。'
fi
temporary_plist=''
published_identity="$(file_identity "$PLIST_PATH")"

if ! launchctl bootstrap "gui/$UID" "$PLIST_PATH"; then
  fail_with_rollback '无法加载服务。'
fi
if ! launchctl kickstart -k "$SERVICE_TARGET"; then
  fail_with_rollback '无法启动服务。'
fi

healthy=false
health_attempts="${SKILL_MANAGER_TEST_HEALTH_ATTEMPTS:-30}"
health_interval="${SKILL_MANAGER_TEST_HEALTH_INTERVAL:-0.2}"
for (( _attempt = 1; _attempt <= health_attempts; _attempt++ )); do
  health_body=''
  if health_body="$(curl --fail --silent --show-error --max-time 1 "$HEALTH_URL" 2>/dev/null)" &&
     health_is_manager "$health_body"; then
    healthy=true
    break
  fi
  if [[ "$health_interval" != '0' ]]; then
    sleep "$health_interval"
  fi
done
if [[ "$healthy" != 'true' ]]; then
  fail_with_rollback '服务未返回预期的 Skill 管理器健康标识。'
fi

if [[ -n "$retired_plist" ]]; then
  rm -f -- "$retired_plist"
  retired_plist=''
fi
printf 'Skill 管理器已安装：http://127.0.0.1:%s/\n' "$PORT"
