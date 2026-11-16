#!/bin/sh
ccr_setup_root=${CCR_INSTALL_DIR:-"$HOME/.claude-code-router"}
if "${CCR_NODE_BIN:-node}" "$ccr_setup_root/shell-config.cjs"; then
  case "$PATH" in
    "$ccr_setup_root/bin"|"$ccr_setup_root/bin":*) ;;
    *) export PATH="$ccr_setup_root/bin:$PATH" ;;
  esac
  hash -r 2>/dev/null || true
  command -v ccr
  printf '%s\n' '可用命令：ccr claude / ccr codex / ccr stop / ccr off'
else
  printf '%s\n' 'PATH 初始化失败，请检查上方错误。' >&2
fi
unset ccr_setup_root
