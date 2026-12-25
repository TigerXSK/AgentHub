# AgentHub 用量小工具（Windows）。只讀 Claude Code 與 Codex 的紀錄檔，取出 token 數、模型、時間、
# 對話標題與資料夾名稱，寫成一個檔案。不取對話內容，不安裝東西，不改任何設定。
$ErrorActionPreference = 'Stop'
$target = '@TARGET@'; $pair = '@PAIR@'
Add-Type -AssemblyName System.Web.Extensions
$js = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$js.MaxJsonLength = [int]::MaxValue; $js.RecursionLimit = 1000
$utf8 = New-Object System.Text.UTF8Encoding $false
$name = "AgentHub-usage-$env:COMPUTERNAME.json.gz"
$tmp = Join-Path ([IO.Path]::GetTempPath()) $name
$n = @{ rows = 0; files = 0; bad = 0 }

function Pick($o, [string[]]$keys) {
    $r = [ordered]@{}
    if ($o -is [Collections.IDictionary]) { foreach ($k in $keys) { if ($null -ne $o[$k]) { $r[$k] = $o[$k] } } }
    $r
}
function Put($o) { $out.WriteLine($js.Serialize($o)) }
function Logs($dir) {
    if (-not [IO.Directory]::Exists($dir)) { return }
    [IO.Directory]::EnumerateFiles('\\?\' + [IO.Path]::GetFullPath($dir), '*.jsonl', 'AllDirectories')      # \\?\ 才讀得到很長的路徑
}
function Rows($path, $kind) {
    # 正在使用中的檔案也能讀；最後沒寫完的那一行會因為解析失敗而略過
    $fs = New-Object IO.FileStream $path, 'Open', 'Read', 'ReadWrite, Delete'
    $rd = New-Object IO.StreamReader $fs, $utf8
    try {
        while ($null -ne ($line = $rd.ReadLine())) {
            if ($kind -eq 'claude') {
                $title = $line.Contains('-title"') -or $line.Contains('"customTitle"')
                if (-not $title -and -not $line.Contains('"usage"')) { continue }
            } elseif (-not ($line.Contains('token_count') -or $line.Contains('token_usage_record') -or $line.Contains('session_meta') -or $line.Contains('turn_context'))) { continue }
            try { $o = $js.DeserializeObject($line) } catch { continue }
            if ($o -isnot [Collections.IDictionary]) { continue }
            if ($kind -eq 'claude') {
                if ($o['customTitle'] -or $o['aiTitle']) { $r = Pick $o 'customTitle', 'aiTitle', 'sessionId'; Put ([ordered]@{ type = 'ai-title' } + $r); continue }
                $m = $o['message']
                if ($o['type'] -ne 'assistant' -or $m -isnot [Collections.IDictionary] -or $m['usage'] -isnot [Collections.IDictionary]) { continue }
                $u = Pick $m['usage'] 'input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens', 'speed'
                $u['cache_creation'] = Pick $m['usage']['cache_creation'] 'ephemeral_1h_input_tokens'
                $u['output_tokens_details'] = Pick $m['usage']['output_tokens_details'] 'thinking_tokens'
                $msg = Pick $m 'id', 'model'; $msg['usage'] = $u
                $r = [ordered]@{ type = 'assistant' } + (Pick $o 'sessionId', 'agentId', 'isSidechain', 'cwd', 'timestamp'); $r['message'] = $msg
                Put $r; $n.rows++
            } else {
                $p = $o['payload']; if ($p -isnot [Collections.IDictionary]) { continue }
                $r = [ordered]@{ type = $o['type'] }
                if ($o['type'] -eq 'session_meta') {
                    $q = Pick $p 'id', 'session_id', 'cwd', 'parent_thread_id'
                    if ($p['source'] -is [Collections.IDictionary] -and $p['source'].ContainsKey('subagent')) { $q['source'] = @{ subagent = 1 } }
                } elseif ($o['type'] -eq 'turn_context') { $q = Pick $p @('model') }
                elseif ($o['type'] -eq 'token_usage_record') { $q = Pick $p 'response_id', 'thread_id', 'session_id', 'model', 'usage'; $n.rows++ }
                elseif ($p['type'] -eq 'token_count') { $q = [ordered]@{ type = 'token_count'; info = (Pick $p['info'] 'total_token_usage', 'last_token_usage') }; $n.rows++ }
                else { continue }
                $r['payload'] = $q; $r += (Pick $o 'timestamp', 'ordinal'); Put $r
            }
        }
    } finally { $rd.Dispose() }
}
function OneFile($path, $kind) {
    Put ([ordered]@{ agenthub_file = [IO.Path]::GetFileNameWithoutExtension($path); s = $kind })
    try { Rows $path $kind; $n.files++ } catch { $n.bad++ }
}

Write-Host "`n  正在讀取這台電腦的 Claude Code 與 Codex 用量，請稍候…"
$gz = New-Object IO.Compression.GZipStream ([IO.File]::Create($tmp)), ([IO.Compression.CompressionMode]::Compress)
$out = New-Object IO.StreamWriter $gz, $utf8
try {
    Put ([ordered]@{ agenthub_usage = 1; host = $env:COMPUTERNAME; os = 'Windows'; pair = $pair; device = '@DEVICE@'; made = [int64]([DateTime]::UtcNow - [DateTime]'1970-01-01').TotalSeconds })
    $roots = @($env:CLAUDE_CONFIG_DIR, "$env:USERPROFILE\.claude", "$env:USERPROFILE\.config\claude") | Where-Object { $_ } | Select-Object -Unique
    foreach ($r in $roots) { foreach ($f in (Logs "$r\projects")) { OneFile $f 'claude' } }
    $cx = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { "$env:USERPROFILE\.codex" }
    foreach ($d in 'sessions', 'archived_sessions') { foreach ($f in (Logs "$cx\$d")) { OneFile $f 'codex' } }
    if (Test-Path -LiteralPath "$cx\session_index.jsonl") {
        Put ([ordered]@{ agenthub_file = 'session_index'; s = 'titles' })
        foreach ($line in [IO.File]::ReadLines("$cx\session_index.jsonl", $utf8)) { try { Put (Pick ($js.DeserializeObject($line)) 'id', 'thread_name') } catch { } }
    }
    Put ([ordered]@{ agenthub_end = $n.rows })
} finally { $out.Dispose() }

Write-Host "  找到 $($n.files) 個紀錄檔、$($n.rows) 筆用量。" -NoNewline
if ($n.bad) { Write-Host "（$($n.bad) 個檔案讀不到）" -NoNewline }
Write-Host ''
if (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss\*') { Write-Host '  這台有 WSL（Windows 裡的 Linux）。在 WSL 裡用的不包含在內。' }
if ($env:AGENTHUB_OUT) { Move-Item -LiteralPath $tmp (Join-Path $env:AGENTHUB_OUT $name) -Force; exit 0 }
if (-not $n.files) { Remove-Item -LiteralPath $tmp; Write-Host '  這台沒有 Claude Code 或 Codex 的紀錄，不用做任何事。'; exit 0 }
$sent = $false
$ts = @("$env:ProgramFiles\Tailscale\tailscale.exe") + @(Get-Command tailscale.exe -ErrorAction SilentlyContinue | ForEach-Object Source) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($target -and $ts) {
    Write-Host "  正在用 Tailscale 傳到 $target…"
    $ErrorActionPreference = 'Continue'
    & $ts file cp $tmp "${target}:" 2>$null
    $sent = $LASTEXITCODE -eq 0
}
if ($sent) { Remove-Item -LiteralPath $tmp; Write-Host "`n  完成。AgentHub 會在幾分鐘內自動加進統計。" }
else {
    $to = Join-Path ([Environment]::GetFolderPath('Desktop')) $name
    Move-Item -LiteralPath $tmp $to -Force
    Write-Host "`n  完成。請把桌面上的「$name」拿到執行 AgentHub 的電腦，`n  在「用量 → 加入其他電腦」選這個檔案。"
}
