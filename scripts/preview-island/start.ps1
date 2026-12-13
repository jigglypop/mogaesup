# Reopen this worktree's already built, read-only island. No downloads or production requests.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$api = 'http://127.0.0.1:18081'
$web = 'http://127.0.0.1:19162'
$logs = Join-Path $root '.data/preview-api'
$index = Join-Path $root 'frontend/dist/index.html'
$python = (Get-Command python.exe).Source
$node = (Get-Command node.exe).Source
function Test-IslandPreview([string]$origin) {
    try {
        $status = Invoke-RestMethod -Uri "$origin/api/health" -TimeoutSec 2
        return $status.status -eq 'ok' -and $status.server -eq 'rust' -and $status.database -eq 'postgresql'
    } catch { return $false }
}
function Wait-IslandPreview([string]$origin, $proc) {
    for ($i=0; $i -lt 60; $i++) {
        if (Test-IslandPreview $origin) { return }
        if ($proc.HasExited) { break }
        Start-Sleep -Milliseconds 350
    }
    throw "Preview unavailable at $origin. Check $logs"
}
if (!(Test-Path -LiteralPath $index)) { throw 'Run npm run build --workspace frontend first.' }
if (!(Test-Path -LiteralPath (Join-Path $logs 'snapshot/routes.json'))) { throw 'Missing island snapshot.' }
if (!(Test-IslandPreview $api)) {
    $backend = Start-Process -FilePath $python -ArgumentList '-u','scripts/preview-island/backend.py' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput "$logs/gateway.out" -RedirectStandardError "$logs/gateway.err"
    Wait-IslandPreview $api $backend
}
if (!(Test-IslandPreview $web)) {
    $old = $env:SERVER_URL
    try {
        $env:SERVER_URL = $api
        $vite = Start-Process -FilePath $node -ArgumentList '../node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','19162','--strictPort' -WorkingDirectory "$root/frontend" -WindowStyle Hidden -PassThru -RedirectStandardOutput "$logs/preview.out" -RedirectStandardError "$logs/preview.err"
        Wait-IslandPreview $web $vite
        Set-Content -LiteralPath "$logs/web.pid" -Value $vite.Id -Encoding ascii
    } finally {
        $env:SERVER_URL = $old
    }
}
& $python (Join-Path $PSScriptRoot 'verify.py') $web
if ($LASTEXITCODE -ne 0) { throw 'Island response verification failed' }
$site = Invoke-WebRequest -UseBasicParsing -Uri "$web/@ydh2244"
if ([Convert]::ToBase64String($site.RawContentStream.ToArray()) -cne [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($index))) { throw 'Unexpected preview build.' }
Write-Output "$web/@ydh2244"
