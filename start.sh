#!/bin/sh
# AgentHub 啟動程式（Linux / macOS）
export AGENTHUB_FROM="$PWD"
cd "$(dirname "$0")" || exit 1
for p in python3 python3.13 python3.12 python3.11 python3.10 python3.9 python3.8; do
  if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 8))' 2>/dev/null; then
    exec "$p" -m agenthub "$@"
  fi
done
echo "AgentHub needs Python 3.8 or later. Please install it first." >&2
echo "找不到 Python 3.8 以上，請先安裝。" >&2
exit 1
