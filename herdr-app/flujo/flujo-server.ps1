<#
.SYNOPSIS
  Server helper for the 3-agent flow (C9): starts / stops / restarts dev servers as Herdr
  terminals (hc) so the es-servers panel can monitor them.

.DESCRIPTION
  Windows PowerShell 5.1. Every server is a terminal started with:
    hc run --bg --json --no-parent --no-notify --name <slug>-be|<slug>-fe --cwd <dir>   (<slug> = Get-ProjectSlug, B-M2)
           --label flujo.role=BE|FE --label flujo.root=<root> --label flujo.cmd=<cmd>
           -- powershell -NoProfile -Command <cmd>
  The command line runs inside a shell, so `npm run dev` works on Windows.

  Normalized logs (S28): by default `start` runs the command through flujo-log.mjs, so the terminal shows the
  canonical line `YYYY-MM-DD HH:mm:ss.SSS [<reqId|->] LEVEL logger.name - message` (logger = <leaf>.be|fe, readable) and
  LogScope / the logs viewers read it directly. The real command runs as a child `powershell -NoProfile -Command`
  whose stdout+stderr are piped through the normalizer; its exit code is the terminal's exit code. Because the
  output is piped, interactive keys of the server (Vite's `h + enter`, `r + enter`, ...) are lost. `-Crudo`
  starts the command as-is (previous behaviour). The mode is stored in the label flujo.log=normal|crudo and
  `restart` keeps it (a terminal without that label counts as crudo). If node is not found, it starts crudo.

  Commands
    start   -Role BE|FE -Root <root> [-Cwd <dir>] -Command "<cmd line>" [-Port <n>] [-Crudo]
    stop    -Role BE|FE -Root <root>
    restart -Role BE|FE -Root <root> [-Crudo]  (same cwd + command + log mode, read back from the terminal;
                                             -Crudo switches it to crudo)
    status  [-Root <root>]                  (one line per server: role, name, state; then one
                                             `<ROL>  externo  puerto <n>  pid <pid>  <proceso>` per live external one)
    logs    -Role BE|FE -Root <root> [-Lines N]   (default 80)

  External servers (C18): `start -Port <n>` where <n> is already listening by a process outside the flujo
  launches nothing, prints `CORRE FUERA DEL FLUJO (puerto <n>, pid <pid>, <proceso>)` (exit 0) and records it in
  flujo/sesiones/<slug>-externos.json keyed by role. Without -Port, a start whose first log lines (~8 s) show
  EADDRINUSE / already in use / address in use fails with `ERROR: puerto ocupado por otro proceso; usa -Port <n>
  para detectarlo`. A successful start removes the role's external entry.

  Project identity (B-M2): <slug> = <leaf>-<hash8> of the whole root, so two projects with the same folder name never
  share a terminal name or an externos file. A terminal is found by its flujo.root label, not by its name, so servers
  started before (named <leaf>-be|fe) keep working until they are restarted. Any terminal (live or dead) that carries the
  name of this project but the flujo.root of ANOTHER one is refused (B-M3): logs / stop / restart / start fail and it is
  left alone. The <leaf>-externos.json of before is adopted for its own root only (entries of other roots stay; .bak kept).

  Output (Spanish): INICIADO <name> | YA CORRE <name> | DETENIDO <name> | REINICIADO <name>
                    CORRE FUERA DEL FLUJO (puerto <n>, pid <pid>, <proceso>)
                    NO EXISTE <name> | ERROR: <detalle>
  Exit codes: 0 ok, 1 error, 2 bad usage.
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'stop', 'restart', 'status', 'logs')]
    [string]$Action,
    [ValidateSet('BE', 'FE')]
    [string]$Role,
    [string]$Root,
    [string]$Cwd,
    [string]$Command,
    [int]$Lines = 80,
    [int]$Port = 0,
    [switch]$Crudo
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

function Fail([string]$msg, [int]$code = 1) {
    [Console]::Error.WriteLine("ERROR: $msg")
    exit $code
}

# BEGIN project-identity
# Project identity (B-M2): `<leaf slug>-<hash8>`. Same algorithm as project.js `slugOf` (JS); flujo/tests/project/identity.test.mjs
# compares both (the only copy of this block is the one in this script).
#   key   = root with '/' -> '\', runs of '\' collapsed (a leading '\\' of a UNC path kept), no trailing '\', ASCII A-Z lower-cased
#           (non-ASCII characters are kept as they are, so JS and PowerShell agree byte for byte).
#   leaf  = last '\' segment of the key (the whole key when empty): runs of non [a-z0-9] -> '-', trimmed, max 24 (the OLD file
#           names; the identity keeps 20 so `<leaf>-<hash8>-be` fits the 32 characters hc allows in a terminal name),
#           'proyecto' when empty.
#   hash8 = FNV-1a 32 bit over the UTF-8 bytes of the key, 8 lower-case hex digits.
function Get-RootKey([string]$rootPath) {
    $s = ([string]$rootPath).Replace('/', '\')
    $unc = $s.StartsWith('\\', [System.StringComparison]::Ordinal)
    $s = [regex]::Replace($s, '\\+', '\')
    if ($unc) { $s = '\' + $s }
    $s = $s.TrimEnd('\')
    $sb = New-Object System.Text.StringBuilder
    foreach ($ch in $s.ToCharArray()) { if ([int]$ch -ge 65 -and [int]$ch -le 90) { [void]$sb.Append([char]([int]$ch + 32)) } else { [void]$sb.Append($ch) } }
    return $sb.ToString()
}
function Get-LeafSlug([string]$rootPath, [int]$max = 24) {
    $key = Get-RootKey $rootPath
    $leaf = ($key -split '\\')[-1]
    if ([string]::IsNullOrEmpty($leaf)) { $leaf = $key }
    $s = ([string]$leaf -creplace '[^a-z0-9]+', '-').Trim('-')
    if ($s.Length -gt $max) { $s = $s.Substring(0, $max).Trim('-') }
    if ([string]::IsNullOrEmpty($s)) { $s = 'proyecto' }
    return $s
}
function Get-RootHash([string]$rootPath) {
    [long]$h = 2166136261
    foreach ($b in [System.Text.Encoding]::UTF8.GetBytes((Get-RootKey $rootPath))) {
        $h = $h -bxor [long]$b
        $h = ($h * 16777619) % 4294967296
    }
    return ('{0:x8}' -f $h)
}
function Get-ProjectSlug([string]$rootPath) { return ((Get-LeafSlug $rootPath 20) + '-' + (Get-RootHash $rootPath)) }
# END project-identity

function Normalize-Root([string]$p) {
    $full = [System.IO.Path]::GetFullPath($p)
    $t = $full.TrimEnd('\', '/')
    if ($t.Length -le 2) { return $full }   # drive root "C:\"
    return $t
}

function Same-Path([string]$a, [string]$b) {
    $n = { param($x) ($x -replace '\\', '/').TrimEnd('/').ToLowerInvariant() }
    return (& $n $a) -eq (& $n $b)
}

# ---- hc ---------------------------------------------------------------------------------------

$script:HcExe = $null
function Get-HcExe {
    if ($script:HcExe) { return $script:HcExe }
    $c = Get-Command hc.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { $script:HcExe = $c.Source; return $script:HcExe }
    $fallback = Join-Path $env:LOCALAPPDATA 'Programs\herdr-core\hc.exe'
    if (Test-Path -LiteralPath $fallback) { $script:HcExe = $fallback; return $script:HcExe }
    Fail 'no se encontró hc.exe (herdr-core)'
}

# CommandLineToArgvW quoting, so quotes and spaces inside a command line survive PS 5.1.
function Quote-Arg([string]$a) {
    if ($a -eq '') { return '""' }
    if ($a -notmatch '[\s"]') { return $a }
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    $bs = 0
    foreach ($ch in $a.ToCharArray()) {
        if ($ch -eq '\') { $bs++; continue }
        if ($ch -eq '"') { [void]$sb.Append('\', $bs * 2 + 1); [void]$sb.Append('"'); $bs = 0; continue }
        if ($bs -gt 0) { [void]$sb.Append('\', $bs); $bs = 0 }
        [void]$sb.Append($ch)
    }
    if ($bs -gt 0) { [void]$sb.Append('\', $bs * 2) }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function Invoke-Hc([string[]]$HcArgs) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = Get-HcExe
    $psi.Arguments = ($HcArgs | ForEach-Object { Quote-Arg $_ }) -join ' '
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    $p = [System.Diagnostics.Process]::Start($psi)
    $errTask = $p.StandardError.ReadToEndAsync()
    $out = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    return [pscustomobject]@{ Code = $p.ExitCode; Out = $out; Err = $errTask.Result }
}

function Hc-ErrorText($r) {
    foreach ($t in @($r.Out, $r.Err)) {
        if ([string]::IsNullOrWhiteSpace($t)) { continue }
        try {
            $j = $t | ConvertFrom-Json
            if ($j.error.message) { return [string]$j.error.message }
        } catch { }
        return ($t.Trim() -split "`n")[0].Trim()
    }
    return "hc terminó con código $($r.Code)"
}

# The terminal record (hc get --json) for a name, or $null when there is none.
function Get-Term([string]$name) {
    $r = Invoke-Hc @('get', $name, '--json')
    if ($r.Code -ne 0) { return $null }
    try { return ($r.Out | ConvertFrom-Json) } catch { return $null }
}

function Get-Label($term, [string]$key) {
    if ($null -eq $term -or $null -eq $term.labels) { return $null }
    $prop = $term.labels.PSObject.Properties[$key]
    if ($prop) { return [string]$prop.Value }
    return $null
}

# The server terminal of a role for a root: found by its flujo.root label (not by name), live first, so servers started
# before the identity (named <leaf>-be|fe) are still found. Nothing by label: a terminal with THIS project's name whose
# flujo.root is another project's is refused (B-M3, live or dead): the caller must not read, stop or replace it.
# -> the terminal record, or $null.
function Find-ServerTerm([string]$role, [string]$rootPath, [string]$name) {
    $mine = @()
    $r = Invoke-Hc @('ls', '--all', '--json', '--label', "flujo.role=$role")
    if ($r.Code -ne 0) { Fail "hc ls falló: $(Hc-ErrorText $r)" }
    foreach ($t in @(($r.Out | ConvertFrom-Json).terminals)) {
        $full = Get-Term ([string]$t.address)
        if ($null -eq $full) { continue }
        $lr = Get-Label $full 'flujo.root'
        if ($lr -and (Same-Path $lr $rootPath)) { $mine += $full }
    }
    $live = @($mine | Where-Object { $_.state -eq 'live' })
    if ($live.Count -gt 0) { return $live[0] }
    if ($mine.Count -gt 0) { return $mine[0] }
    $byName = Get-Term $name
    if ($byName) {
        $other = Get-Label $byName 'flujo.root'
        if ($other -and -not (Same-Path $other $rootPath)) { Fail "el nombre $name ya lo usa otro proyecto ($other)" }
    }
    return $null
}

# The command line behind a flujo terminal: argv is `powershell -NoProfile -Command <cmd>`; the
# flujo.cmd label is the fallback.
function Get-TermCommand($term) {
    $argv = @($term.argv)
    if ($argv.Count -ge 4 -and $argv[1] -eq '-NoProfile' -and $argv[2] -eq '-Command') { return [string]$argv[3] }
    return (Get-Label $term 'flujo.cmd')
}

function Stop-Term($term) {
    $name = [string]$term.name
    if ($term.state -eq 'live') {
        $k = Invoke-Hc @('kill', $term.address, '--json')
        if ($k.Code -ne 0) { Fail "no se pudo detener ${name}: $(Hc-ErrorText $k)" }
    }
    # A killed terminal finishes a moment later; drop it so the name and the list stay clean.
    for ($i = 0; $i -lt 20; $i++) {
        $r = Invoke-Hc @('rm', $term.address, '--json')
        if ($r.Code -eq 0) { break }
        Start-Sleep -Milliseconds 250
    }
}

# S28: the argv of a normalized server: node flujo-log.mjs --logger <leaf>.<be|fe> --exec -- powershell ... <cmd>.
# The logger is display text in the log lines (the readable leaf slug), not an identity.
# The child sets UTF-8 console output first so the normalizer reads UTF-8 whatever the OEM code page is.
# Returns $null (and warns on stderr) when node or flujo-log.mjs is missing: the caller then starts crudo.
function Get-NormalArgv([string]$slug, [string]$role, [string]$cmd) {
    $node = Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1
    $mjs = Join-Path $PSScriptRoot 'flujo-log.mjs'
    if (-not $node -or -not (Test-Path -LiteralPath $mjs)) {
        [Console]::Error.WriteLine('AVISO: node o flujo-log.mjs no encontrado; el servidor se inicia en modo crudo')
        return $null
    }
    $utf8 = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); '
    return @($node.Source, $mjs, '--logger', "$slug.$($role.ToLowerInvariant())", '--exec', '--',
        'powershell', '-NoProfile', '-Command', ($utf8 + $cmd))
}

function Start-Term([string]$role, [string]$rootPath, [string]$dir, [string]$cmd, [bool]$normal = $true, [switch]$Quiet) {
    $name = "$(Get-ProjectSlug $rootPath)-$($role.ToLowerInvariant())"
    $argv = $null
    if ($normal) { $argv = Get-NormalArgv (Get-LeafSlug $rootPath) $role $cmd }
    $logMode = if ($argv) { 'normal' } else { 'crudo' }
    if (-not $argv) { $argv = @('powershell', '-NoProfile', '-Command', $cmd) }
    $hcArgs = @('run', '--bg', '--json', '--no-parent', '--no-notify', '--name', $name, '--cwd', $dir,
        '--label', "flujo.role=$role", '--label', "flujo.root=$rootPath", '--label', "flujo.cmd=$cmd",
        '--label', "flujo.log=$logMode", '--') + $argv
    $r = Invoke-Hc $hcArgs
    if ($r.Code -ne 0) { Fail "no se pudo iniciar ${name}: $(Hc-ErrorText $r)" }
    if (-not $Quiet) { Write-Output "INICIADO $name" }
}

# ---- external servers (C18) -------------------------------------------------------------------

# flujo/sesiones/<slug>-externos.json (<slug> = Get-ProjectSlug): { "BE": {role, port, pid, process, cwd, detectedAt, root}, "FE": {...} }
function Get-ExternosDir { return (Join-Path $PSScriptRoot 'sesiones') }
function Get-ExternosFile([string]$rootPath) {
    $file = Join-Path (Get-ExternosDir) "$(Get-ProjectSlug $rootPath)-externos.json"
    Import-LegacyExternos $rootPath $file
    return $file
}

# Reads one externos file into an ordered role -> entry table (empty when absent or unreadable).
function Read-Externos([string]$file) {
    $t = [ordered]@{}
    if (-not (Test-Path -LiteralPath $file)) { return $t }
    try {
        $j = [System.IO.File]::ReadAllText($file, [System.Text.Encoding]::UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json
        foreach ($p in $j.PSObject.Properties) { $t[$p.Name] = $p.Value }
    } catch { }
    return $t
}

function Write-Externos([string]$file, $table) {
    $dir = Split-Path -Parent $file
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $json = if ($table.Count -eq 0) { '{}' } else { $table | ConvertTo-Json -Depth 4 }
    [System.IO.File]::WriteAllText($file, $json, (New-Object System.Text.UTF8Encoding($false)))
}

# B-M2: the <leaf>-externos.json of before the identity. When this root's file is absent and the old one holds entries
# whose root is THIS root, those entries move to the new file; entries of other roots stay (the old file is kept as it is
# otherwise, and a .bak of the original is written first). Nothing is moved when no entry names this root.
function Import-LegacyExternos([string]$rootPath, [string]$file) {
    try {
        if (Test-Path -LiteralPath $file) { return }
        $legacy = Join-Path (Get-ExternosDir) "$(Get-LeafSlug $rootPath)-externos.json"
        if (-not (Test-Path -LiteralPath $legacy)) { return }
        $old = Read-Externos $legacy
        $moved = [ordered]@{}
        foreach ($k in @($old.Keys)) {
            $e = $old[$k]
            if ($e -and $e.root -and (Same-Path ([string]$e.root) $rootPath)) { $moved[$k] = $e }
        }
        if ($moved.Count -eq 0) {
            if ($old.Count -gt 0) { [Console]::Error.WriteLine("AVISO: $legacy no tiene entradas de $rootPath; se deja como está") }
            return
        }
        $bak = "$legacy.bak"
        for ($n = 2; (Test-Path -LiteralPath $bak); $n++) { $bak = "$legacy.bak-$n" }
        Copy-Item -LiteralPath $legacy -Destination $bak
        Write-Externos $file $moved
        $left = [ordered]@{}
        foreach ($k in @($old.Keys)) { if (-not $moved.Contains($k)) { $left[$k] = $old[$k] } }
        if ($left.Count -eq 0) { Remove-Item -LiteralPath $legacy -Force } else { Write-Externos $legacy $left }
    } catch {
        [Console]::Error.WriteLine("AVISO: no se pudo adoptar el archivo de externos anterior: $($_.Exception.Message)")
    }
}

# Read-modify-write of an externos file under a named mutex (BE and FE agents may write at once).
# $change gets the role -> entry table and edits it.
function Update-Externos([string]$file, [scriptblock]$change) {
    $mutex = [System.Threading.Mutex]::new($false, ('Local\flujo-externos-' + (Split-Path -Leaf $file)))
    $held = $false
    try {
        try { $held = $mutex.WaitOne(5000) } catch [System.Threading.AbandonedMutexException] { $held = $true }
        $table = Read-Externos $file
        & $change $table
        if ($table.Count -eq 0 -and -not (Test-Path -LiteralPath $file)) { return }
        Write-Externos $file $table
    } finally {
        if ($held) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

# The name of a live process, or $null when the pid is not running.
function Get-ProcName([int]$procId) {
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p) { return [string]$p.ProcessName }
    return $null
}

# An external entry is alive while its pid runs under the same process name (a reused pid is another process).
function Test-ExternoAlive($e) {
    $n = Get-ProcName ([int]$e.pid)
    return ($null -ne $n -and ($n -ieq [string]$e.process))
}

# The { Pid; Process } listening on a TCP port (IPv4 or IPv6), or $null.
function Get-PortOwner([int]$port) {
    $c = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $c) { return $null }
    $ownerPid = [int]$c.OwningProcess
    $name = Get-ProcName $ownerPid
    if ($null -eq $name) { $name = 'desconocido' }
    return [pscustomobject]@{ Pid = $ownerPid; Process = $name }
}

# T48 / S43: whose project owns a port, judged by the absolute paths in the owner's command line.
# -> 'propio' (a path inside the root), the other project's folder name (a path under the same projects folder
# but outside the root), or '' (no telling: e.g. `node server.js`; the old behaviour, recorded as the project's).
function Get-OwnerProject([string]$commandLine, [string]$rootPath) {
    $norm = { param($p) ([string]$p).Replace('/', '\').TrimEnd('\').ToLowerInvariant() }
    $root = & $norm $rootPath
    $parent = Split-Path -Parent $rootPath
    if ((Split-Path -Leaf $rootPath) -ieq 'main') { $parent = Split-Path -Parent $parent }   # <proyecto>\main worktree roots
    $projects = & $norm $parent
    $other = ''
    foreach ($m in [regex]::Matches([string]$commandLine, '(?i)[a-z]:[\\/][^"''<>|*?\r\n]*')) {
        $p = & $norm $m.Value
        if ($p -eq $root -or $p.StartsWith($root + '\')) { return 'propio' }
        if (-not $other -and $projects -and $p.StartsWith($projects + '\')) {
            $seg = $p.Substring($projects.Length + 1).Split('\')[0]
            if ($seg) { $other = $m.Value.Replace('/', '\').Substring($parent.TrimEnd('\').Length + 1).Split('\')[0] }
        }
    }
    return $other
}

# The name of the live flujo server terminal whose process tree holds this pid, or $null (outside the flujo).
function Get-FlujoOwner([int]$ownerPid) {
    $byPid = @{}
    foreach ($role in @('BE', 'FE')) {
        $r = Invoke-Hc @('ls', '--all', '--json', '--label', "flujo.role=$role")
        if ($r.Code -ne 0) { continue }
        foreach ($t in @(($r.Out | ConvertFrom-Json).terminals)) {
            $full = Get-Term ([string]$t.address)
            if ($full -and $full.state -eq 'live' -and $full.pid) { $byPid[[int]$full.pid] = [string]$full.name }
        }
    }
    if ($byPid.Count -eq 0) { return $null }
    $parent = @{}
    foreach ($p in Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId) { $parent[[int]$p.ProcessId] = [int]$p.ParentProcessId }
    $cur = $ownerPid
    for ($i = 0; $i -lt 32 -and $cur -gt 0; $i++) {
        if ($byPid.ContainsKey($cur)) { return $byPid[$cur] }
        if (-not $parent.ContainsKey($cur)) { break }
        $cur = $parent[$cur]
    }
    return $null
}

# Reads the first log lines of a terminal for ~8 s: does the server report its port as taken?
function Test-PortInUseLog([string]$address) {
    $re = 'EADDRINUSE|already in use|address in use'
    $until = (Get-Date).AddSeconds(8)
    while ($true) {
        $t = Get-Term $address
        $r = Invoke-Hc @('read', $address, '--lines', '50')   # read after the state: a finished one is read in full
        if ($r.Code -eq 0 -and $r.Out -match $re) { return $true }
        if ($null -eq $t -or $t.state -ne 'live') { return $false }
        if ((Get-Date) -ge $until) { return $false }
        Start-Sleep -Milliseconds 500
    }
}

# ---- commands ---------------------------------------------------------------------------------

if (-not $Action) { Fail 'falta la acción (start|stop|restart|status|logs)' 2 }

if ($Action -eq 'status') {
    $filter = $null
    if ($Root) { $filter = Normalize-Root $Root }
    $rows = @()
    foreach ($role in @('BE', 'FE')) {
        $r = Invoke-Hc @('ls', '--all', '--json', '--label', "flujo.role=$role")
        if ($r.Code -ne 0) { Fail "hc ls falló: $(Hc-ErrorText $r)" }
        foreach ($t in @(($r.Out | ConvertFrom-Json).terminals)) {
            $full = Get-Term ([string]$t.address)
            if ($null -eq $full) { continue }
            $troot = Get-Label $full 'flujo.root'
            if ($filter -and -not (Same-Path $troot $filter)) { continue }
            $rows += [pscustomobject]@{ Role = $role; Name = [string]$full.name; State = [string]$full.state; Cwd = [string]$full.cwd; Root = $troot }
        }
    }
    # External servers (C18): live ones are listed, dead ones are dropped from their file.
    $ext = @()
    if ($filter) { $files = @(Get-ExternosFile $filter) }
    else { $files = @(Get-ChildItem -LiteralPath (Get-ExternosDir) -Filter '*-externos.json' -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object { $_.FullName }) }
    foreach ($f in $files) {
        if (-not (Test-Path -LiteralPath $f)) { continue }
        $dead = @()
        foreach ($kv in (Read-Externos $f).GetEnumerator()) {
            if (Test-ExternoAlive $kv.Value) { $ext += [pscustomobject]@{ Role = [string]$kv.Key; Entry = $kv.Value } } else { $dead += [string]$kv.Key }
        }
        if ($dead.Count -gt 0) { Update-Externos $f { param($t) foreach ($k in $dead) { if ($t.Contains($k) -and -not (Test-ExternoAlive $t[$k])) { $t.Remove($k) } } } }
    }
    if ($rows.Count -eq 0 -and $ext.Count -eq 0) { Write-Output 'SIN SERVIDORES'; exit 0 }
    foreach ($x in $rows) { Write-Output ("{0}  {1}  {2}  {3}" -f $x.Role, $x.Name, $x.State, $x.Cwd) }
    foreach ($x in ($ext | Sort-Object { @('BE', 'FE').IndexOf($_.Role) })) { Write-Output ("{0}  externo  puerto {1}  pid {2}  {3}" -f $x.Role, $x.Entry.port, $x.Entry.pid, $x.Entry.process) }
    exit 0
}

if (-not $Role) { Fail "falta -Role BE|FE" 2 }
if (-not $Root) { Fail "falta -Root" 2 }
$Role = $Role.ToUpperInvariant()
$rootPath = Normalize-Root $Root
$name = "$(Get-ProjectSlug $rootPath)-$($Role.ToLowerInvariant())"
# B-M2 / B-M3: our terminal by its flujo.root label (new or old name); another project's terminal with our name is refused.
$term = Find-ServerTerm $Role $rootPath $name

switch ($Action) {
    'start' {
        if (-not $Command) { Fail 'falta -Command' 2 }
        $dir = if ($Cwd) { $Cwd } else { $rootPath }
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) { Fail "no existe la carpeta $dir" }
        $dir = [System.IO.Path]::GetFullPath($dir)
        if ($term -and $term.state -eq 'live') { Write-Output "YA CORRE $($term.name)"; exit 0 }
        $hasPort = $PSBoundParameters.ContainsKey('Port')
        if ($hasPort -and ($Port -lt 1 -or $Port -gt 65535)) { Fail "puerto inválido: $Port" 2 }
        if ($hasPort) {
            $owner = Get-PortOwner $Port
            if ($owner) {
                $flujoName = Get-FlujoOwner $owner.Pid
                if ($flujoName) { Fail "el puerto $Port ya lo usa el servidor del flujo $flujoName" }
                # T48: a port held by ANOTHER project's process is never this project's server.
                $cl = (Get-CimInstance Win32_Process -Filter "ProcessId = $($owner.Pid)" -ErrorAction SilentlyContinue).CommandLine
                $who = Get-OwnerProject $cl $rootPath
                if ($who -and $who -ne 'propio') { Fail "el puerto $Port lo ocupa otro proyecto ($who), pid $($owner.Pid)" }
                # Outside the flujo: launch nothing, record it, report it.
                $entry = [ordered]@{ role = $Role; port = $Port; pid = $owner.Pid; process = $owner.Process; cwd = $dir; detectedAt = (Get-Date).ToString('o'); root = $rootPath }
                Update-Externos (Get-ExternosFile $rootPath) { param($t) $t[$Role] = $entry }
                Write-Output "CORRE FUERA DEL FLUJO (puerto $Port, pid $($owner.Pid), $($owner.Process))"
                exit 0
            }
        }
        if ($term) { Stop-Term $term }   # a finished one holds nothing but the record
        Start-Term $Role $rootPath $dir $Command (-not $Crudo)
        # It runs now: the role is no longer an external one.
        $extFile = Get-ExternosFile $rootPath
        if ((Test-Path -LiteralPath $extFile) -and (Read-Externos $extFile).Contains($Role)) {
            Update-Externos $extFile { param($t) $t.Remove($Role) }
        }
        if (-not $hasPort -and (Test-PortInUseLog $name)) { Fail 'puerto ocupado por otro proceso; usa -Port <n> para detectarlo' }
    }
    'stop' {
        if (-not $term) { Write-Output "NO EXISTE $name"; exit 0 }
        $stopped = [string]$term.name
        Stop-Term $term
        Write-Output "DETENIDO $stopped"
    }
    'restart' {
        if (-not $term) { Write-Output "NO EXISTE $name"; exit 1 }
        $cmd = Get-TermCommand $term
        $dir = [string]$term.cwd
        if ([string]::IsNullOrEmpty($cmd)) { Fail "no se pudo leer el comando de $name" }
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) { Fail "no existe la carpeta $dir" }
        # S28: the log mode is kept (a terminal from before the label existed was raw).
        $normal = ((Get-Label $term 'flujo.log') -eq 'normal') -and -not $Crudo
        Stop-Term $term
        Start-Term $Role $rootPath $dir $cmd $normal -Quiet
        Write-Output "REINICIADO $name"
    }
    'logs' {
        if (-not $term) { Write-Output "NO EXISTE $name"; exit 1 }
        if ($Lines -lt 1) { $Lines = 80 }
        $r = Invoke-Hc @('read', $term.address, '--lines', [string]$Lines)
        if ($r.Code -ne 0) { Fail "no se pudo leer $($term.name): $(Hc-ErrorText $r)" }
        $all = @($r.Out -split "`r?`n")
        $end = $all.Count
        while ($end -gt 0 -and [string]::IsNullOrWhiteSpace($all[$end - 1])) { $end-- }
        $from = [Math]::Max(0, $end - $Lines)
        for ($i = $from; $i -lt $end; $i++) { Write-Output $all[$i] }
    }
}
exit 0
