#!/bin/sh
# AgentHub installer for Linux and macOS: downloads the program to ~/.agenthub/app and starts it.
# No administrator rights, nothing outside ~/.agenthub. Remove it with: sh ~/.agenthub/app/start.sh uninstall
#   curl -fsSL https://raw.githubusercontent.com/TigerXSK/AgentHub-plugin/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/TigerXSK/AgentHub-plugin/main/install.sh | sh -s -- join <invite code>
set -eu
app="$HOME/.agenthub/app"
command -v git >/dev/null 2>&1 || { echo "AgentHub needs git to install. Install git, or download https://github.com/TigerXSK/AgentHub-plugin/archive/refs/heads/main.zip and unpack it to $app." >&2; exit 1; }
if [ -d "$app/.git" ]; then
  git -C "$app" pull --quiet --ff-only
else
  mkdir -p "$HOME/.agenthub"
  git clone --quiet --depth 1 https://github.com/TigerXSK/AgentHub-plugin "$app"
fi
echo "AgentHub is in $app"
exec sh "$app/start.sh" "$@"
