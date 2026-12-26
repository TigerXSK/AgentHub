# AgentHub installer for Windows: downloads the program to ~\.agenthub\app and starts it.
# No administrator rights, nothing outside ~\.agenthub. Remove it with: & "$HOME\.agenthub\app\start.bat" uninstall
#   irm https://raw.githubusercontent.com/TigerXSK/AgentHub-plugin/main/install.ps1 | iex
& {
  $app = Join-Path $HOME '.agenthub\app'
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "AgentHub needs git to install. Get it from https://git-scm.com/download/win, or download https://github.com/TigerXSK/AgentHub-plugin/archive/refs/heads/main.zip and unpack it to $app."
    return
  }
  if (Test-Path (Join-Path $app '.git')) { git -C $app pull --quiet --ff-only }
  else {
    New-Item -ItemType Directory -Force (Split-Path $app) | Out-Null
    git clone --quiet --depth 1 https://github.com/TigerXSK/AgentHub-plugin $app
  }
  if ($LASTEXITCODE) { Write-Host 'The download did not finish. Check your internet connection and try again.'; return }
  Write-Host "AgentHub is in $app"
  & (Join-Path $app 'start.bat')
}
