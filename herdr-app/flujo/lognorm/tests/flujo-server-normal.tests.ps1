<#
  Tests (S28 capa b) for the normalized log mode of flujo/flujo-server.ps1 against the REAL hc (herdr-core).
  Run:  powershell -NoProfile -ExecutionPolicy Bypass -File flujo\lognorm\tests\flujo-server-normal.tests.ps1
  Exit code 0 = all asserts passed, 1 = a failure. Test terminals and temp folders are always removed at the end.
  Dummy servers only, under a unique temp root (never a user project).
#>
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$script:Server = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'flujo-server.ps1'
$script:Failures = 0
$script:Passed = 0
# B-M2: terminal names are <leaf>-<hash8>-be|fe; the identity block comes from flujo-server.ps1 itself. The logger stays the readable leaf.
$identityBlock = [regex]::Match([System.IO.File]::ReadAllText($script:Server, [System.Text.Encoding]::UTF8), '(?s)# BEGIN project-identity.*?# END project-identity').Value
if (-not $identityBlock) { Write-Host '  FAIL flujo-server.ps1 has no project-identity block (B-M2)' -ForegroundColor Red; exit 1 }
Invoke-Expression $identityBlock

function Assert([bool]$cond, [string]$msg) {
    if ($cond) { $script:Passed++; Write-Host "  ok   $msg" }
    else { $script:Failures++; Write-Host "  FAIL $msg" -ForegroundColor Red }
}

function Quote([string]$a) { if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }

# Runs flujo-server.ps1 in its own powershell, like the agents do: { Code, Out, Err }.
function Srv {
    $argLine = (@('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $script:Server) + $args | ForEach-Object { Quote ([string]$_) }) -join ' '
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'powershell.exe'
    $psi.Arguments = $argLine
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    $p = [System.Diagnostics.Process]::Start($psi)
    $e = $p.StandardError.ReadToEndAsync()
    $o = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    return [pscustomobject]@{ Code = $p.ExitCode; Out = $o.Trim(); Err = $e.Result.Trim() }
}

function HcGet([string]$name) {
    $out = & hc get $name --json 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return ($out | ConvertFrom-Json)
}

function Wait-Logs([string]$role, [string]$root, [string]$pattern, [int]$seconds = 20) {
    $until = (Get-Date).AddSeconds($seconds)
    do {
        $r = Srv logs -Role $role -Root $root -Lines 60
        if ($r.Out -match $pattern) { return $r }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $until)
    return $r
}

function Wait-State([string]$name, [string]$state, [int]$seconds = 20) {
    $until = (Get-Date).AddSeconds($seconds)
    do {
        $t = HcGet $name
        if ($t -and $t.state -eq $state) { return $t }
        Start-Sleep -Milliseconds 400
    } while ((Get-Date) -lt $until)
    return (HcGet $name)
}

function Remove-Term([string]$n) {
    if (HcGet $n) {
        & hc kill $n --json *> $null
        for ($i = 0; $i -lt 20; $i++) { & hc rm $n --json *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep -Milliseconds 250 }
    }
}

function Free-Port {
    do { $p = Get-Random -Minimum 41000 -Maximum 59000 } while (Get-NetTCPConnection -LocalPort $p -ErrorAction SilentlyContinue)
    return $p
}

$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
$tmp = Join-Path $env:LOCALAPPDATA 'Temp'
$root = Join-Path $tmp "flujo-lognorm-$id"
New-Item -ItemType Directory -Path $root -Force | Out-Null
$slug = "flujo-lognorm-$id"                    # the leaf: what the logger shows (display text, not identity)
$beName = "$(Get-ProjectSlug $root)-be"
$feName = "$(Get-ProjectSlug $root)-fe"
$logger = ($slug -replace '-', '_')      # what flujo-log.mjs makes of the leaf
$CANON = '(?m)^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[-\] INFO  ' + [regex]::Escape($logger) + '\.be - INFO tick \d+\s*$'
$dummy = "1..400 | ForEach-Object { 'INFO tick ' + `$_; 'WARN slow ' + `$_; 'ERROR boom ' + `$_; Start-Sleep -Milliseconds 500 }"

try {
    Write-Host "root: $root (slug $slug)"

    Write-Host 'default start is normalized'
    $r = Srv start -Role BE -Root $root -Command $dummy
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName") "start -> '$($r.Out)' exit $($r.Code) $($r.Err)"
    $t = HcGet $beName
    Assert ($null -ne $t -and $t.state -eq 'live') 'la terminal existe y esta live'
    Assert ($t.labels.'flujo.log' -eq 'normal') "label flujo.log=normal ($($t.labels.'flujo.log'))"
    Assert ($t.labels.'flujo.cmd' -eq $dummy) 'flujo.cmd guarda el comando original exacto'
    Assert ($t.labels.'flujo.role' -eq 'BE' -and $t.labels.'flujo.root' -eq $root) 'labels flujo.role y flujo.root intactas'
    Assert ($t.argv[0] -match 'node(\.exe)?$' -and $t.argv[1] -match 'flujo-log\.mjs$') "argv = node flujo-log.mjs ... ($($t.argv[0]) $($t.argv[1]))"
    Assert (($t.argv -join ' ') -match "--logger $([regex]::Escape($slug))\.be") 'argv lleva --logger <slug>.be'
    $r = Wait-Logs 'BE' $root 'ERROR boom \d+'
    Assert ($r.Out -match $CANON) "logs: linea INFO en formato canonico con logger $logger.be"
    Assert ($r.Out -match "(?m)^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[-\] WARN  $([regex]::Escape($logger))\.be - WARN slow \d+\s*$") 'logs: WARN canonico'
    Assert ($r.Out -match "(?m)^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[-\] ERROR $([regex]::Escape($logger))\.be - ERROR boom \d+\s*$") 'logs: ERROR canonico'
    $pidNormal = $t.pid

    Write-Host 'restart keeps the normal mode'
    $r = Srv restart -Role BE -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq "REINICIADO $beName") "restart -> '$($r.Out)' exit $($r.Code) $($r.Err)"
    $t2 = HcGet $beName
    Assert ($t2.state -eq 'live' -and $t2.pid -ne $pidNormal) 'restart creo un proceso nuevo y sigue live'
    Assert ($t2.labels.'flujo.log' -eq 'normal' -and $t2.argv[1] -match 'flujo-log\.mjs$') 'restart conserva el modo normal'
    Assert ($t2.labels.'flujo.cmd' -eq $dummy) 'restart conserva el comando original'
    $r = Wait-Logs 'BE' $root 'ERROR boom \d+'
    Assert ($r.Out -match $CANON) 'tras restart los logs siguen normalizados'

    Write-Host 'restart -Crudo switches to crudo, and crudo restart stays crudo'
    $r = Srv restart -Role BE -Root $root -Crudo
    $t3 = HcGet $beName
    Assert ($r.Code -eq 0 -and $t3.labels.'flujo.log' -eq 'crudo' -and $t3.argv[3] -eq $dummy) 'restart -Crudo pasa a crudo (argv = powershell -NoProfile -Command <cmd>)'
    $r = Srv restart -Role BE -Root $root
    $t3 = HcGet $beName
    Assert ($r.Code -eq 0 -and $t3.labels.'flujo.log' -eq 'crudo' -and $t3.argv[0] -eq 'powershell') 'restart de un crudo sigue crudo'
    Srv stop -Role BE -Root $root | Out-Null

    Write-Host '-Crudo start keeps raw output'
    $r = Srv start -Role BE -Root $root -Command $dummy -Crudo
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName") "start -Crudo -> '$($r.Out)' $($r.Err)"
    $t = HcGet $beName
    Assert ($t.labels.'flujo.log' -eq 'crudo') 'label flujo.log=crudo'
    Assert ($t.argv[0] -eq 'powershell' -and $t.argv[2] -eq '-Command' -and $t.argv[3] -eq $dummy) 'argv = powershell -NoProfile -Command <cmd> (sin envolver)'
    $r = Wait-Logs 'BE' $root 'ERROR boom \d+'
    Assert ($r.Out -match '(?m)^INFO tick \d+\s*$') 'logs crudos: la linea sale tal cual'
    Assert ($r.Out -notmatch '\[-\] INFO ') 'logs crudos: sin formato canonico'
    Srv stop -Role BE -Root $root | Out-Null

    Write-Host 'a terminal started before the label existed restarts crudo'
    & hc run --bg --json --no-parent --no-notify --name $beName --cwd $root --label flujo.role=BE --label "flujo.root=$root" --label "flujo.cmd=$dummy" -- powershell -NoProfile -Command $dummy *> $null
    $tl = HcGet $beName
    Assert ($null -ne $tl -and $null -eq $tl.labels.'flujo.log') 'terminal antigua sin label flujo.log'
    $r = Srv restart -Role BE -Root $root
    $tl = HcGet $beName
    Assert ($r.Code -eq 0 -and $tl.labels.'flujo.log' -eq 'crudo' -and $tl.argv[0] -eq 'powershell') 'restart de una terminal sin label la deja crudo'
    Srv stop -Role BE -Root $root | Out-Null

    Write-Host 'exit code of the real command is still reported'
    $r = Srv start -Role BE -Root $root -Command 'Write-Output "ERROR murio"; exit 5'
    Assert ($r.Code -eq 0) "start exit $($r.Code) $($r.Err)"
    $tf = Wait-State $beName 'finished'
    Assert ($tf.state -eq 'finished') "la terminal normalizada termina ($($tf.state))"
    Assert ($tf.exit_code -eq 5) "exit_code de la terminal = 5 ($($tf.exit_code))"
    $r = Srv logs -Role BE -Root $root
    Assert ($r.Out -match "\[-\] ERROR $([regex]::Escape($logger))\.be - ERROR murio") 'el log del servidor terminado quedo normalizado'
    Srv stop -Role BE -Root $root | Out-Null
    $r = Srv start -Role BE -Root $root -Command 'Write-Output "ok"; exit 0'
    $tf = Wait-State $beName 'finished'
    Assert ($tf.exit_code -eq 0) "exit 0 tambien se conserva ($($tf.exit_code))"
    Srv stop -Role BE -Root $root | Out-Null

    Write-Host 'stderr and unicode go through the normalizer'
    $uni = '[Console]::Error.WriteLine("Error: fallo en stderr"); Write-Output ("2026-11-28 05:24:43 " + [char]0x2713 + " SUCCESS Servidor iniciado ma" + [char]0xF1 + "ana"); Start-Sleep -Seconds 60'
    $r = Srv start -Role FE -Root $root -Command $uni
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $feName") "start FE -> '$($r.Out)' $($r.Err)"
    $r = Wait-Logs 'FE' $root 'Servidor iniciado' 
    Assert ($r.Out -match "(?m)^2026-11-28 05:24:43\.000 \[-\] INFO  $([regex]::Escape($logger))\.fe - Servidor iniciado ma" + [char]0xF1 + 'ana\s*$') 'linea NOVA LOGGER (SUCCESS, icono, unicode) normalizada'
    Assert ($r.Out -match "\[-\] ERROR $([regex]::Escape($logger))\.fe - Error: fallo en stderr") 'stderr tambien se normaliza'
    Srv stop -Role FE -Root $root | Out-Null

    Write-Host 'stop frees the port of a normalized server (whole process tree)'
    $port = Free-Port
    $lis = "`$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$port);`$l.Start();Write-Output 'INFO escuchando';Start-Sleep -Seconds 300"
    $r = Srv start -Role BE -Root $root -Command $lis
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName") "start listener -> '$($r.Out)' $($r.Err)"
    $up = $false
    $until = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $until -and -not $up) { $up = [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue); if (-not $up) { Start-Sleep -Milliseconds 300 } }
    Assert $up "el servidor normalizado escucha en $port"
    $r = Srv stop -Role BE -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq "DETENIDO $beName") "stop -> '$($r.Out)'"
    $down = $false
    $until = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $until -and -not $down) { $down = -not (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue); if (-not $down) { Start-Sleep -Milliseconds 300 } }
    Assert $down "tras stop el puerto $port queda libre"
}
catch {
    $script:Failures++
    Write-Host "  FAIL excepcion: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    foreach ($n in @($beName, $feName)) { Remove-Term $n }
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}

$left = @(& hc ls --all --json --label "flujo.root=$root" | ConvertFrom-Json | ForEach-Object { $_.terminals }).Count
Assert ($left -eq 0) 'no quedan terminales de prueba'
Write-Host ''
Write-Host "passed: $script:Passed  failed: $script:Failures"
if ($script:Failures -gt 0) { exit 1 }
exit 0
