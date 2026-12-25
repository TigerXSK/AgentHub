#!/bin/sh
# macOS：在 Finder 裡按兩下就能啟動
exec sh "$(dirname "$0")/start.sh" "$@"
