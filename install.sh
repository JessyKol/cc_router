#!/usr/bin/env bash
#
# claude-code-router 可移植安装脚本
# ----------------------------------
# 在任意一台装了 Node.js 的机器上跑这一条脚本，即可：
#   1) 装好 claude-code-router (ccr)
#   2) 把同目录下的 config.json 写入 ~/.claude-code-router/config.json
#   3) （可选）装 Claude Code 本体
#
# 针对中国大陆网络做了镜像加速。
#
# 用法：
#   bash install.sh            # 装 ccr + 写配置
#   bash install.sh --with-cc  # 顺带装 Claude Code 本体
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CN_REGISTRY="https://registry.npmmirror.com"
WITH_CC=0

for arg in "$@"; do
  case "$arg" in
    --with-cc) WITH_CC=1 ;;
    *) echo "未知参数: $arg" ; exit 1 ;;
  esac
done

say()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[!]\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m[x]\033[0m %s\n' "$*" >&2; }

# ---- 1. 前置检查 ----
if ! command -v node >/dev/null 2>&1; then
  err "未检测到 Node.js。请先安装 Node 18+（建议用淘宝镜像的 nvm 或直接下二进制）。"
  err "  Node 二进制镜像: https://registry.npmmirror.com/-/binary/node/"
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  err "未检测到 npm。"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 18 ]; then
  warn "Node 版本为 v$(node -v | tr -d v)，ccr 建议 18+。继续，但可能有兼容问题。"
fi

say "Node: $(node -v) | npm: $(npm -v)"

# ---- 2. 安装 ccr（国内镜像加速）----
if command -v ccr >/dev/null 2>&1; then
  say "ccr 已安装: $(ccr -v 2>/dev/null || echo '未知版本')"
else
  say "正在用淘宝镜像安装 @musistudio/claude-code-router ..."
  npm install -g @musistudio/claude-code-router --registry="$CN_REGISTRY"
fi

# 找出全局 bin 目录，确认 ccr 在 PATH
GLOBAL_BIN="$(npm config get prefix)/bin"
if ! command -v ccr >/dev/null 2>&1; then
  warn "ccr 装好了但不在 PATH。请把下面这行加进你的 ~/.zshrc 或 ~/.bashrc："
  warn "  export PATH=\"$GLOBAL_BIN:\$PATH\""
fi

# ---- 3. 写入配置 ----
CCR_DIR="$HOME/.claude-code-router"
mkdir -p "$CCR_DIR"

if [ -f "$CCR_DIR/config.json" ]; then
  BK="$CCR_DIR/config.json.bak.$(date +%Y%m%d%H%M%S)"
  cp "$CCR_DIR/config.json" "$BK"
  warn "已存在旧配置，备份到: $BK"
fi

cp "$SCRIPT_DIR/config.json" "$CCR_DIR/config.json"
say "配置已写入: $CCR_DIR/config.json"

# ---- 4. 可选：装 Claude Code 本体 ----
if [ "$WITH_CC" -eq 1 ]; then
  if command -v claude >/dev/null 2>&1; then
    say "Claude Code 已安装: $(claude --version 2>/dev/null || echo '未知')"
  else
    say "正在用淘宝镜像安装 Claude Code 本体 ..."
    npm install -g @anthropic-ai/claude-code --registry="$CN_REGISTRY"
  fi
fi

# ---- 5. 收尾提示 ----
echo
say "安装完成。下一步："
echo "  1) 编辑 $CCR_DIR/config.json，把 <你的xxx-key> 换成真实 API key"
echo "  2) 启动路由器:   ccr start"
echo "  3) 通过路由器跑 Claude Code:   ccr code"
echo "     （ccr code 会自动设置 ANTHROPIC_BASE_URL 指向本地路由器并拉起 claude）"
echo
say "如需切换模型，在 claude 里用 /model provider,model  例如:  /model zhipu,glm-4.6"
