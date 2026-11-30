#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CCR_DIR="${CCR_INSTALL_DIR:-$HOME/.claude-code-router}"
REGISTRY="${CCR_NPM_REGISTRY:-https://registry.npmmirror.com}"
WITH_CC=0
for arg in "$@"; do
  case "$arg" in
    --with-cc) WITH_CC=1 ;;
    --help|-h) printf '%s\n' '用法：bash install.sh [--with-cc]' '保留已有配置，安装 CCR 3 单选隔离入口。'; exit 0 ;;
    *) printf '未知参数：%s\n' "$arg" >&2; exit 1 ;;
  esac
done
command -v node >/dev/null || { echo '需要 Node.js 22 或更高版本。' >&2; exit 1; }
command -v npm >/dev/null || { echo '需要 npm。' >&2; exit 1; }
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
[ "$NODE_MAJOR" -ge 22 ] || { echo '需要 Node.js 22 或更高版本；未执行安装。' >&2; exit 1; }
# CCR 3 derives its config root from an internal home override.
[ "$(basename "$CCR_DIR")" = '.claude-code-router' ] || { echo 'CCR_INSTALL_DIR 必须以 .claude-code-router 结尾。' >&2; exit 1; }
if [ -f "$CCR_DIR/service.json" ]; then
  [ -x "$CCR_DIR/bin/ccr" ] || { echo '请先关闭正在运行的 CCR，再重新安装。' >&2; exit 1; }
  "$CCR_DIR/bin/ccr" stop
  [ ! -f "$CCR_DIR/service.json" ] || { echo 'CCR 服务未停止，取消更新。' >&2; exit 1; }
fi
CCR_VERSION="$(tr -d '\r\n' < "$SCRIPT_DIR/CCR_VERSION")"
RUNTIME_DIR="$CCR_DIR/runtime/ccr-$CCR_VERSION"
mkdir -p "$CCR_DIR/bin" "$CCR_DIR/backups" "$RUNTIME_DIR"
health() {
  node - "$SCRIPT_DIR/runtime.cjs" "$CCR_DIR" <<'JS'
const {loadDatabase}=require(process.argv[2]);
const Database=loadDatabase(process.argv[3]);
const db=new Database(':memory:');
if(db.prepare('SELECT 1 AS ok').get().ok!==1)process.exit(1);
db.close();
JS
}
if ! health >/dev/null 2>&1; then
  printf '安装私有运行环境 CCR %s ...\n' "$CCR_VERSION"
  npm install --prefix "$RUNTIME_DIR" "@musistudio/claude-code-router@$CCR_VERSION" --registry="$REGISTRY" --no-audit --no-fund --ignore-scripts=false
  if ! health >/dev/null 2>&1; then
    printf '%s\n' '重建 better-sqlite3 本地模块 ...'
    npm rebuild --prefix "$RUNTIME_DIR" better-sqlite3 --foreground-scripts --ignore-scripts=false
  fi
fi
health || { echo 'SQLite 验证失败，请检查编译工具和 Node 版本后重试。' >&2; exit 1; }
BACKUP_DIR="$CCR_DIR/backups/scripts-$(date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$BACKUP_DIR"
for file in CCR_VERSION runtime.cjs initialize-config.cjs shell-config.cjs select-agent.cjs shared-profile-resources.cjs restore-native-configs.cjs vision-routing.cjs install-shell.sh; do
  if [ -f "$CCR_DIR/$file" ]; then cp -p "$CCR_DIR/$file" "$BACKUP_DIR/$(basename "$file")"; fi
  if [ "$SCRIPT_DIR" != "$CCR_DIR" ]; then cp "$SCRIPT_DIR/$file" "$CCR_DIR/$file"; fi
done
for file in ccr ccr-select; do
  if [ -f "$CCR_DIR/bin/$file" ]; then cp -p "$CCR_DIR/bin/$file" "$BACKUP_DIR/bin-$file"; fi
  if [ "$SCRIPT_DIR" != "$CCR_DIR" ]; then cp "$SCRIPT_DIR/bin/$file" "$CCR_DIR/bin/$file"; fi
  chmod 755 "$CCR_DIR/bin/$file"
done
cp "$SCRIPT_DIR/config.json" "$CCR_DIR/config.example.json"
node "$CCR_DIR/initialize-config.cjs"
CCR_INSTALL_DIR="$CCR_DIR" node "$CCR_DIR/shell-config.cjs"
if [ "$WITH_CC" -eq 1 ] && ! command -v claude >/dev/null 2>&1; then
  npm install -g @anthropic-ai/claude-code --registry="$REGISTRY" --ignore-scripts=false
fi
printf '\n%s\n' '安装完成，供应商配置和 API Key 已保留。'
printf '当前终端执行：source "%s/install-shell.sh"\n' "$CCR_DIR"
printf '%s\n' '首次使用：ccr ui --no-gateway，在界面填入 API Key 并启用供应商。' '之后使用：ccr claude 或 ccr codex；仅停网关：ccr stop。' '退出客户端会保留后台网关；ccr off 会停网关并清空 CCR 所选档案，与 VPN 无关。'
