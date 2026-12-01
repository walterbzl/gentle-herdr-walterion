<#
  Tests for flujo/flujo-server.ps1 against the REAL hc (herdr-core).
  Run:  powershell -NoProfile -ExecutionPolicy Bypass -File flujo\tests\server\flujo-server.tests.ps1
  Exit code 0 = all asserts passed, 1 = a failure. Test terminals are always stopped at the end.
  A dummy command prints INFO / WARN / ERROR lines every 0.5 s under a unique temp root.
#>
$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$script:Server = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'flujo-server.ps1'
$script:Failures = 0
$script:Passed = 0
# B-M2: the names come from the identity block of flujo-server.ps1 itself (so the test cannot drift from the script).
$identityBlock = [regex]::Match([System.IO.File]::ReadAllText($script:Server, [System.Text.Encoding]::UTF8), '(?s)# BEGIN project-identity.*?# END project-identity').Value
if (-not $identityBlock) { Write-Host '  FAIL flujo-server.ps1 has no project-identity block (B-M2)' -ForegroundColor Red; exit 1 }
Invoke-Expression $identityBlock

function Assert([bool]$cond, [string]$msg) {
    if ($cond) { $script:Passed++; Write-Host "  ok   $msg" }
    else { $script:Failures++; Write-Host "  FAIL $msg" -ForegroundColor Red }
}

function Quote([string]$a) { if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }

# Runs flujo-server.ps1 in its own powershell, like the agents do: { Code, Out }.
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
        $r = Srv logs -Role $role -Root $root -Lines 50
        if ($r.Out -match $pattern) { return $r }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $until)
    return $r
}

# ---- C18 helpers: dummy listeners of our own (never a real project's port) ----------------------
$script:Listeners = @()
function Free-Port {
    do { $p = Get-Random -Minimum 41000 -Maximum 59000 } while (Get-NetTCPConnection -LocalPort $p -ErrorAction SilentlyContinue)
    return $p
}
# A powershell process that listens on 127.0.0.1:<port> for 5 minutes (killed in finally).
# -Tag: a path written into its command line (T48: who owns the port, judged by the paths in the owner's command line).
function Start-Listener([int]$port, [string]$Tag = '') {
    $cmd = "`$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$port);`$l.Start();Start-Sleep -Seconds 300"
    if ($Tag) { $cmd += ";`$null='$Tag'" }
    $p = Start-Process powershell.exe -ArgumentList @('-NoProfile', '-Command', $cmd) -WindowStyle Hidden -PassThru
    $script:Listeners += $p
    $until = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $until -and -not (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 200 }
    return $p
}
function Wait-Listening([int]$port, [int]$seconds = 20) {
    $until = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $until) {
        if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { return $true }
        Start-Sleep -Milliseconds 300
    }
    return $false
}
function Remove-Term([string]$n) {
    if (HcGet $n) {
        & hc kill $n --json *> $null
        for ($i = 0; $i -lt 20; $i++) { & hc rm $n --json *> $null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep -Milliseconds 250 }
    }
}

$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
# LOCALAPPDATATemp: a long path (hc reports long paths; $env:TEMP may be an 8.3 short one)
$tmp = Join-Path $env:LOCALAPPDATA 'Temp'
$root = Join-Path $tmp "flujo-test-$id"
$feDir = Join-Path $root 'web'
New-Item -ItemType Directory -Path $feDir -Force | Out-Null
$slug = Get-ProjectSlug $root   # B-M2: <leaf>-<hash8>
$beName = "$slug-be"
$feName = "$slug-fe"
# INFO / WARN / ERROR every 0.5 s
# C18: a second project root (slug flujo-test-ext-<id>) with its own <slug>-externos.json in flujo/sesiones
$root2 = Join-Path $tmp "flujo-test-ext-$id"
New-Item -ItemType Directory -Path $root2 -Force | Out-Null
$slug2 = Get-ProjectSlug $root2
$beName2 = "$slug2-be"
$feName2 = "$slug2-fe"
$extFile = Join-Path (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'sesiones') "$slug2-externos.json"
function ReadExt { return ([System.IO.File]::ReadAllText($extFile) | ConvertFrom-Json) }
$dummy = "1..400 | ForEach-Object { 'INFO tick ' + `$_; 'WARN slow ' + `$_; 'ERROR boom ' + `$_; Start-Sleep -Milliseconds 500 }"

try {
    Write-Host "root: $root (slug $slug)"

    Write-Host 'status (empty)'
    $r = Srv status -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq 'SIN SERVIDORES') "status sin servidores -> '$($r.Out)' exit $($r.Code)"

    Write-Host 'usage errors'
    $r = Srv start -Role BE -Root $root
    Assert ($r.Code -eq 2 -and $r.Err -match 'falta -Command') "start sin -Command -> exit $($r.Code), '$($r.Err)'"
    $r = Srv start -Role BE -Root $root -Command 'x' -Cwd (Join-Path $root 'no-existe')
    Assert ($r.Code -eq 1 -and $r.Err -match 'no existe la carpeta') "start con -Cwd inexistente -> exit $($r.Code)"
    Assert ($null -eq (HcGet $beName)) 'start fallido no crea terminal'

    Write-Host 'start BE'
    $r = Srv start -Role BE -Root $root -Command $dummy -Crudo  # raw mode: this suite pins the raw argv contract; normalized mode is covered by flujo/lognorm/tests
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName") "start -> '$($r.Out)' exit $($r.Code) $($r.Err)"
    $t = HcGet $beName
    Assert ($null -ne $t -and $t.state -eq 'live') 'la terminal existe y está live'
    Assert ($t.labels.'flujo.role' -eq 'BE') 'label flujo.role=BE'
    Assert ($t.labels.'flujo.root' -eq $root) "label flujo.root=$root"
    Assert ($t.labels.'flujo.cmd' -eq $dummy) 'label flujo.cmd = comando exacto'
    Assert (($t.cwd -replace '/', '\') -eq $root) "cwd = root ($($t.cwd))"
    Assert ($t.argv[0] -eq 'powershell' -and $t.argv[2] -eq '-Command' -and $t.argv[3] -eq $dummy) 'argv = powershell -NoProfile -Command <cmd>'
    Assert ($t.parent -eq $null) 'sin parent (--no-parent)'
    $pid1 = $t.pid

    Write-Host 'start again'
    $r = Srv start -Role BE -Root $root -Command $dummy
    Assert ($r.Code -eq 0 -and $r.Out -eq "YA CORRE $beName") "segundo start -> '$($r.Out)' exit $($r.Code)"
    Assert ((HcGet $beName).pid -eq $pid1) 'el segundo start no reinició el proceso'

    Write-Host 'logs'
    $r = Wait-Logs 'BE' $root 'ERROR boom \d+'
    Assert ($r.Code -eq 0) "logs exit $($r.Code)"
    Assert ($r.Out -match 'INFO tick \d+') 'logs contiene INFO'
    Assert ($r.Out -match 'WARN slow \d+') 'logs contiene WARN'
    Assert ($r.Out -match 'ERROR boom \d+') 'logs contiene ERROR'
    $few = Srv logs -Role BE -Root $root -Lines 3
    Assert (@($few.Out -split "`r?`n").Count -le 3) "logs -Lines 3 devuelve <= 3 líneas (hay $(@($few.Out -split "`r?`n").Count))"

    Write-Host 'start FE with -Cwd and a quoted command'
    $quoted = 'Write-Output "ERROR quoted arg"; Start-Sleep -Seconds 120'
    $r = Srv start -Role FE -Root $root -Cwd $feDir -Command $quoted -Crudo
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $feName") "start FE -> '$($r.Out)' $($r.Err)"
    $tf = HcGet $feName
    Assert ((($tf.cwd -replace '/', '\') -eq $feDir) -and $tf.labels.'flujo.role' -eq 'FE') "FE cwd=$($tf.cwd) role=FE"
    $r = Wait-Logs 'FE' $root 'ERROR quoted arg'
    Assert ($r.Out -match 'ERROR quoted arg') 'comando con comillas dobles se ejecuta intacto'

    Write-Host 'status'
    $r = Srv status -Root $root
    Assert ($r.Code -eq 0) "status exit $($r.Code)"
    Assert ($r.Out -match "(?m)^BE\s+$([regex]::Escape($beName))\s+live") 'status lista BE live'
    Assert ($r.Out -match "(?m)^FE\s+$([regex]::Escape($feName))\s+live") 'status lista FE live'
    $r = Srv status -Root (Join-Path $tmp "flujo-test-otro-$id")
    Assert ($r.Out -eq 'SIN SERVIDORES') 'status -Root de otro proyecto no lista estos'

    Write-Host 'restart'
    $r = Srv restart -Role BE -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq "REINICIADO $beName") "restart -> '$($r.Out)' exit $($r.Code) $($r.Err)"
    $t2 = HcGet $beName
    Assert ($null -ne $t2 -and $t2.state -eq 'live') 'tras restart sigue live'
    Assert ($t2.pid -ne $pid1) 'restart creó un proceso nuevo'
    Assert (($t2.cwd -replace '/', '\') -eq $root) 'restart conserva el cwd'
    Assert ($t2.argv[3] -eq $dummy -and $t2.labels.'flujo.cmd' -eq $dummy) 'restart conserva el comando'
    Assert ($t2.labels.'flujo.role' -eq 'BE' -and $t2.labels.'flujo.root' -eq $root) 'restart conserva las labels'
    $r = Srv restart -Role FE -Root $root
    $tf2 = HcGet $feName
    Assert ($r.Code -eq 0 -and (($tf2.cwd -replace '/', '\') -eq $feDir) -and $tf2.argv[3] -eq $quoted) 'restart FE conserva -Cwd y comando con comillas'

    Write-Host 'stop'
    $r = Srv stop -Role BE -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq "DETENIDO $beName") "stop -> '$($r.Out)' exit $($r.Code)"
    Assert ($null -eq (HcGet $beName)) 'la terminal BE ya no existe'
    $r = Srv stop -Role BE -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq "NO EXISTE $beName") "stop otra vez -> '$($r.Out)'"
    $r = Srv status -Root $root
    Assert ($r.Out -notmatch '(?m)^BE\s' -and $r.Out -match '(?m)^FE\s') 'status ya no lista BE y sigue listando FE'
    $r = Srv restart -Role BE -Root $root
    Assert ($r.Code -eq 1 -and $r.Out -eq "NO EXISTE $beName") "restart sin terminal -> '$($r.Out)' exit $($r.Code)"
    $r = Srv logs -Role BE -Root $root
    Assert ($r.Code -eq 1 -and $r.Out -eq "NO EXISTE $beName") "logs sin terminal -> '$($r.Out)' exit $($r.Code)"

    Write-Host 'crashed server: finished terminal is replaced by start'
    $r = Srv start -Role BE -Root $root -Command 'Write-Output "ERROR murio"; exit 3'
    Start-Sleep -Seconds 3
    $tc = HcGet $beName
    Assert ($null -ne $tc -and $tc.state -ne 'live') "servidor que termina queda finished ($($tc.state))"
    $r = Srv status -Root $root
    Assert ($r.Out -match "(?m)^BE\s+$([regex]::Escape($beName))\s+(?!live)\S+") 'status muestra el BE terminado'
    $r = Srv start -Role BE -Root $root -Command $dummy
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName") "start sobre uno terminado -> '$($r.Out)'"
    Assert ((HcGet $beName).state -eq 'live') 'el nuevo BE está live'

    Write-Host 'stop FE'
    $r = Srv stop -Role FE -Root $root
    Assert ($r.Code -eq 0 -and $r.Out -eq "DETENIDO $feName") "stop FE -> '$($r.Out)'"
    Assert ($null -eq (HcGet $feName)) 'la terminal FE ya no existe'


    # ---- B-M2: the identity names -----------------------------------------------------------------
    Write-Host 'B-M2: two roots with the same folder name run side by side'
    $rA = Join-Path (Join-Path $tmp "flujo-test-a-$id") "same-$id"
    $rB = Join-Path (Join-Path $tmp "flujo-test-b-$id") "same-$id"
    New-Item -ItemType Directory -Path $rA, $rB -Force | Out-Null
    $nA = "$(Get-ProjectSlug $rA)-be"
    $nB = "$(Get-ProjectSlug $rB)-be"
    $legacyAB = "$(Get-LeafSlug $rA)-be"
    Assert ($nA -ne $nB -and $nA -like "same-$id-*-be" -and $nB -like "same-$id-*-be") "nombres distintos para el mismo nombre de carpeta ($nA, $nB)"
    # A server of project A started BEFORE the identity: named <leaf>-be, labelled with A's root.
    & hc run --bg --json --no-parent --no-notify --name $legacyAB --cwd $rA --label flujo.role=BE --label "flujo.root=$rA" --label "flujo.cmd=$dummy" --label flujo.log=crudo -- powershell -NoProfile -Command "1..400 | ForEach-Object { 'AAA tick ' + `$_; Start-Sleep -Milliseconds 500 }" *> $null
    Assert ((HcGet $legacyAB).state -eq 'live') 'servidor legado de A (nombre <leaf>-be) vivo'
    $r = Srv start -Role BE -Root $rB -Command "1..400 | ForEach-Object { 'BBB tick ' + `$_; Start-Sleep -Milliseconds 500 }" -Crudo
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $nB") "start de B con el servidor legado de A vivo -> '$($r.Out)' exit $($r.Code) '$($r.Err)'"
    Assert ((HcGet $legacyAB).state -eq 'live') 'el servidor legado de A sigue intacto'
    $r = Srv start -Role BE -Root $rA -Command $dummy -Crudo
    Assert ($r.Code -eq 0 -and $r.Out -eq "YA CORRE $legacyAB") "start de A encuentra su servidor legado por la label flujo.root -> '$($r.Out)'"
    Assert ($null -eq (HcGet $nA)) 'no se lanzó un segundo servidor de A con el nombre nuevo'
    $r = Wait-Logs 'BE' $rA 'AAA tick \d+'
    Assert ($r.Out -match 'AAA tick' -and $r.Out -notmatch 'BBB') 'logs de A = su terminal legada (sin lo de B)'
    $r = Wait-Logs 'BE' $rB 'BBB tick \d+'
    Assert ($r.Out -match 'BBB tick' -and $r.Out -notmatch 'AAA') 'logs de B = su terminal (sin lo de A)'
    $r = Srv status -Root $rA
    Assert ($r.Out -match "(?m)^BE\s+$([regex]::Escape($legacyAB))\s+live" -and $r.Out -notmatch [regex]::Escape($nB)) 'status -Root A lista solo el servidor de A (legado)'
    $r = Srv restart -Role BE -Root $rA
    Assert ($r.Code -eq 0 -and $r.Out -eq "REINICIADO $nA") "restart de un servidor legado lo relanza con el nombre nuevo -> '$($r.Out)' $($r.Err)"
    Assert ($null -eq (HcGet $legacyAB) -and (HcGet $nA).state -eq 'live') 'el legado se detuvo y el nuevo corre'
    Assert ((HcGet $nA).labels.'flujo.root' -eq $rA -and (HcGet $nB).state -eq 'live') 'el nuevo conserva la raíz de A; B sigue vivo'
    $r = Srv stop -Role BE -Root $rA
    Assert ($r.Code -eq 0 -and $r.Out -eq "DETENIDO $nA" -and (HcGet $nB).state -eq 'live') "stop de A no toca a B -> '$($r.Out)'"
    $r = Srv stop -Role BE -Root $rB
    Assert ($r.Code -eq 0 -and $r.Out -eq "DETENIDO $nB") "stop de B -> '$($r.Out)'"
    # stop / logs of a legacy-named server of the same root
    & hc run --bg --json --no-parent --no-notify --name $legacyAB --cwd $rA --label flujo.role=BE --label "flujo.root=$rA" --label "flujo.cmd=$dummy" -- powershell -NoProfile -Command $dummy *> $null
    $r = Srv stop -Role BE -Root $rA
    Assert ($r.Code -eq 0 -and $r.Out -eq "DETENIDO $legacyAB" -and $null -eq (HcGet $legacyAB)) "stop de un servidor legado -> '$($r.Out)'"

    # ---- B-M3: a terminal of ANOTHER root with this project's name is refused (live or dead) -------------
    Write-Host 'B-M3: foreign terminals (dead and live) are refused by logs / stop / restart / start'
    $rF = Join-Path $tmp "flujo-test-f-$id"
    $rOther = Join-Path $tmp "flujo-test-other-$id"
    New-Item -ItemType Directory -Path $rF -Force | Out-Null
    $nF = "$(Get-ProjectSlug $rF)-be"
    & hc run --bg --json --no-parent --no-notify --name $nF --cwd $tmp --label flujo.role=BE --label "flujo.root=$rOther" --label 'flujo.cmd=exit 0' -- powershell -NoProfile -Command 'exit 0' *> $null
    $until = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $until -and (HcGet $nF).state -eq 'live') { Start-Sleep -Milliseconds 300 }
    Assert ((HcGet $nF).state -ne 'live') 'terminal ajena MUERTA lista (con el nombre de este proyecto)'
    foreach ($act in @('logs', 'stop', 'restart', 'start')) {
        $extra = if ($act -eq 'start') { @('-Command', 'exit 0') } else { @() }
        $r = Srv $act -Role BE -Root $rF @extra
        Assert ($r.Code -eq 1 -and $r.Err -match [regex]::Escape($nF) -and $r.Err -match 'otro proyecto') "$act rechaza la terminal ajena muerta -> exit $($r.Code) '$($r.Err)' '$($r.Out)'"
        Assert ($null -ne (HcGet $nF) -and (HcGet $nF).labels.'flujo.root' -eq $rOther) "$act no tocó la terminal ajena muerta"
    }
    Remove-Term $nF
    & hc run --bg --json --no-parent --no-notify --name $nF --cwd $tmp --label flujo.role=BE --label "flujo.root=$rOther" --label "flujo.cmd=$dummy" -- powershell -NoProfile -Command $dummy *> $null
    foreach ($act in @('logs', 'stop', 'restart')) {
        $r = Srv $act -Role BE -Root $rF
        Assert ($r.Code -eq 1 -and $r.Err -match 'otro proyecto') "$act rechaza la terminal ajena viva -> exit $($r.Code) '$($r.Err)'"
        Assert ((HcGet $nF).state -eq 'live') "$act no tocó la terminal ajena viva"
    }
    Remove-Term $nF
    # a terminal of the same root is never "foreign", whatever its name
    $r = Srv stop -Role BE -Root $rF
    Assert ($r.Code -eq 0 -and $r.Out -eq "NO EXISTE $nF") "sin terminales: stop -> '$($r.Out)'"

    # ---- B-M2: the externos file of before the identity is adopted for its own root only ----------------
    Write-Host 'B-M2: <leaf>-externos.json of before the identity'
    $rE = Join-Path $tmp "flujo-test-e-$id"
    New-Item -ItemType Directory -Path $rE -Force | Out-Null
    $sesDir = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'sesiones'
    $legacyExt = Join-Path $sesDir "$(Get-LeafSlug $rE)-externos.json"
    $newExt = Join-Path $sesDir "$(Get-ProjectSlug $rE)-externos.json"
    $pE = Free-Port
    $lisE = Start-Listener $pE
    Assert (Wait-Listening $pE) "listener para el externo legado ($pE)"
    $mine = [ordered]@{ role = 'BE'; port = $pE; pid = $lisE.Id; process = 'powershell'; cwd = $rE; detectedAt = (Get-Date).ToString('o'); root = $rE }
    $theirs = [ordered]@{ role = 'FE'; port = $pE; pid = $lisE.Id; process = 'powershell'; cwd = $rOther; detectedAt = (Get-Date).ToString('o'); root = $rOther }
    [System.IO.File]::WriteAllText($legacyExt, (([ordered]@{ BE = $mine; FE = $theirs }) | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
    $rZ = Join-Path (Join-Path $tmp "flujo-test-z-$id") (Split-Path -Leaf $rE)   # same folder name, another project
    $r = Srv status -Root $rZ
    Assert ($r.Out -eq 'SIN SERVIDORES' -and -not (Test-Path -LiteralPath (Join-Path $sesDir "$(Get-ProjectSlug $rZ)-externos.json")) -and (Test-Path -LiteralPath $legacyExt)) 'status de otra raíz con el mismo nombre de carpeta no adopta el archivo legado'
    $r = Srv status -Root $rE
    Assert ($r.Code -eq 0 -and $r.Out -eq "BE  externo  puerto $pE  pid $($lisE.Id)  powershell") "status de la raíz dueña lista su externo -> '$($r.Out)'"
    Assert (Test-Path -LiteralPath $newExt) 'se creó el archivo con el nombre nuevo'
    $nx = [System.IO.File]::ReadAllText($newExt) | ConvertFrom-Json
    Assert ($null -ne $nx.BE -and $null -eq $nx.FE -and $nx.BE.root -eq $rE) 'el archivo nuevo tiene solo la entrada de su raíz'
    $lx = [System.IO.File]::ReadAllText($legacyExt) | ConvertFrom-Json
    Assert ($null -eq $lx.BE -and $null -ne $lx.FE -and $lx.FE.root -eq $rOther) 'el legado conserva solo la entrada de la otra raíz'
    Assert (@(Get-ChildItem -LiteralPath $sesDir -Filter "$(Get-LeafSlug $rE)-externos.json.bak*").Count -ge 1) 'queda un .bak del archivo original'

    # ---- C18: servers running outside the flujo ----------------------------------------------
    Write-Host 'C18 external: start -Port with the port held by a process outside the flujo'
    $pExt = Free-Port
    $lis = Start-Listener $pExt
    Assert (Wait-Listening $pExt) "listener propio escuchando en $pExt (pid $($lis.Id))"
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command $dummy -Port $pExt
    Assert ($r.Code -eq 0 -and $r.Out -eq "CORRE FUERA DEL FLUJO (puerto $pExt, pid $($lis.Id), powershell)") "start -Port ocupado -> '$($r.Out)' exit $($r.Code) $($r.Err)"
    Assert ($null -eq (HcGet $feName2)) 'no se lanzó ninguna terminal para el externo'
    Assert ((@(& hc ls --all --json --label "flujo.root=$root2" | ConvertFrom-Json | ForEach-Object { $_.terminals })).Count -eq 0) 'ninguna terminal con el flujo.root del externo'
    Assert (Test-Path -LiteralPath $extFile) "se creó $slug2-externos.json"
    $x = ReadExt
    Assert ($x.FE.role -eq 'FE' -and $x.FE.port -eq $pExt -and $x.FE.pid -eq $lis.Id -and $x.FE.process -eq 'powershell') 'externos.json: FE {role, port, pid, process}'
    Assert (($x.FE.cwd -replace '/', '\') -eq $root2) "externos.json: cwd = -Cwd ($($x.FE.cwd))"
    Assert ($x.FE.detectedAt -match '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}' -and [bool][datetime]::Parse($x.FE.detectedAt)) "externos.json: detectedAt ISO-8601 ($($x.FE.detectedAt))"
    $head = (Get-Content -LiteralPath $extFile -Encoding Byte -TotalCount 3) -join ','
    Assert ($head -ne '239,187,191') 'externos.json sin BOM (JSON.parse del panel)'

    # T48 / S43: a port held by a process of ANOTHER project (its command line names a sibling project folder)
    Write-Host 'T48: start -Port held by another project is refused and not recorded'
    $pOther = Free-Port
    $otherProj = "flujo-test-otro-$id"
    $lisO = Start-Listener $pOther -Tag (Join-Path (Join-Path $tmp $otherProj) 'web\node_modules\vite\bin\vite.js')
    Assert (Wait-Listening $pOther) "listener de otro proyecto escuchando en $pOther (pid $($lisO.Id))"
    $before = [System.IO.File]::ReadAllText($extFile)
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command $dummy -Port $pOther
    Assert ($r.Code -eq 1 -and $r.Out -eq '' -and $r.Err -eq "ERROR: el puerto $pOther lo ocupa otro proyecto ($otherProj), pid $($lisO.Id)") "otro proyecto -> code $($r.Code) out '$($r.Out)' err '$($r.Err)'"
    Assert ([System.IO.File]::ReadAllText($extFile) -eq $before) 'externos.json sin cambios (no se atribuye al proyecto)'
    Assert ($null -eq (HcGet $feName2)) 'no se lanzó ninguna terminal por el puerto de otro proyecto'
    Write-Host 'T48: a port held by a process inside the project itself is still its external server'
    $pOwn = Free-Port
    $lisP = Start-Listener $pOwn -Tag (Join-Path $root2 'web\server.js')
    Assert (Wait-Listening $pOwn) "listener propio con ruta del proyecto en $pOwn"
    $r = Srv start -Role BE -Root $root2 -Cwd $root2 -Command $dummy -Port $pOwn
    Assert ($r.Code -eq 0 -and $r.Out -eq "CORRE FUERA DEL FLUJO (puerto $pOwn, pid $($lisP.Id), powershell)") "propio con ruta -> '$($r.Out)' $($r.Err)"

    Write-Host 'C18 external: a second role is keyed by role in the same file'
    $r = Srv start -Role BE -Root $root2 -Cwd $root2 -Command $dummy -Port $pExt
    Assert ($r.Code -eq 0 -and $r.Out -eq "CORRE FUERA DEL FLUJO (puerto $pExt, pid $($lis.Id), powershell)") "BE externo -> '$($r.Out)'"
    $x = ReadExt
    $keys = (@($x.PSObject.Properties.Name) | Sort-Object) -join ','
    Assert ($keys -eq 'BE,FE') "externos.json tiene las claves BE y FE ($keys)"
    Assert ($x.BE.role -eq 'BE' -and $x.FE.role -eq 'FE') 'cada entrada conserva su role'

    Write-Host 'C18 external: status lists live externals'
    $r = Srv status -Root $root2
    Assert ($r.Code -eq 0) "status exit $($r.Code)"
    $beL = "BE  externo  puerto $pExt  pid $($lis.Id)  powershell"
    $feL = "FE  externo  puerto $pExt  pid $($lis.Id)  powershell"
    Assert (@($r.Out -split "`r?`n")[0] -eq $beL -and @($r.Out -split "`r?`n")[1] -eq $feL -and @($r.Out -split "`r?`n").Count -eq 2) "status -> '$($r.Out -replace "`r?`n", ' | ')'"
    $r = Srv status -Root (Join-Path $tmp "flujo-test-otro2-$id")
    Assert ($r.Out -eq 'SIN SERVIDORES') 'status -Root de otro proyecto no lista los externos'
    $r = Srv status
    Assert ($r.Out -match "(?m)^BE  externo  puerto $pExt  pid $($lis.Id)  powershell") 'status sin -Root también lista los externos'

    Write-Host 'C18 external: usage'
    $r = Srv start -Role BE -Root $root2 -Command $dummy -Port 70000
    Assert ($r.Code -eq 2 -and $r.Err -match 'puerto inv') "-Port fuera de rango -> exit $($r.Code), '$($r.Err)'"
    $r = Srv start -Role BE -Root $root2 -Command $dummy -Port 0
    Assert ($r.Code -eq 2) "-Port 0 -> exit $($r.Code)"
    Assert ($null -eq (HcGet $beName2)) 'el uso incorrecto no crea terminal'

    Write-Host 'C18 external: a successful flujo start removes only that role entry'
    $pFree = Free-Port
    $r = Srv start -Role BE -Root $root2 -Cwd $root2 -Command $dummy -Port $pFree
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName2") "start -Port libre lanza normal -> '$($r.Out)' $($r.Err)"
    $x = ReadExt
    Assert ($null -eq $x.BE -and $null -ne $x.FE) 'el start de BE quitó la entrada BE y dejó la de FE'
    Remove-Term $beName2

    Write-Host 'C18 external: the role terminal live wins over the port check'
    $pOwn = Free-Port
    $ownCmd = "`$l=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,$pOwn);`$l.Start();Start-Sleep -Seconds 300"
    $r = Srv start -Role BE -Root $root2 -Cwd $root2 -Command $ownCmd -Port $pOwn
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $beName2") "BE con listener propio del flujo -> '$($r.Out)' $($r.Err)"
    Assert (Wait-Listening $pOwn) "el servidor del flujo escucha en $pOwn"
    $r = Srv start -Role BE -Root $root2 -Cwd $root2 -Command $ownCmd -Port $pOwn
    Assert ($r.Code -eq 0 -and $r.Out -eq "YA CORRE $beName2") "BE ya corre y -Port ocupado por él -> '$($r.Out)'"
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command $dummy -Port $pOwn
    Assert ($r.Code -eq 1 -and $r.Err -match "el puerto $pOwn ya lo usa el servidor del flujo $([regex]::Escape($beName2))") "puerto de un servidor del flujo no es externo -> exit $($r.Code) '$($r.Err)'"
    Assert ($null -eq (HcGet $feName2)) 'no se lanzó FE sobre un puerto del flujo'
    $x = ReadExt
    Assert ($x.FE.pid -eq $lis.Id -and $null -eq $x.BE) 'el puerto del flujo no tocó externos.json'
    Remove-Term $beName2

    Write-Host 'C18 external: a dead pid is dropped from status and from the file'
    Stop-Process -Id $lis.Id -Force
    $lis.WaitForExit(10000) | Out-Null
    $r = Srv status -Root $root2
    Assert ($r.Code -eq 0 -and $r.Out -eq 'SIN SERVIDORES') "externo muerto no se lista -> '$($r.Out)'"
    $x = ReadExt
    Assert (@($x.PSObject.Properties).Count -eq 0) 'externos.json ya no tiene la entrada muerta'

    Write-Host 'C18 EADDRINUSE without -Port'
    $eaddr = "Write-Output 'Error: listen EADDRINUSE: address already in use :::3000'; Start-Sleep -Seconds 60"
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command $eaddr
    Assert ($r.Code -eq 1 -and $r.Err -eq 'ERROR: puerto ocupado por otro proceso; usa -Port <n> para detectarlo') "EADDRINUSE sin -Port -> exit $($r.Code) '$($r.Err)'"
    Assert ($r.Out -eq '' -or $r.Out -eq "INICIADO $feName2") "stdout: '$($r.Out)'"
    Assert ($null -ne (HcGet $feName2)) 'la terminal queda para inspección'
    Remove-Term $feName2
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command "Write-Output 'bind failed: Address already in use'; exit 1"
    Assert ($r.Code -eq 1 -and $r.Err -match 'puerto ocupado por otro proceso; usa -Port <n> para detectarlo') "'already in use' en una terminal terminada -> exit $($r.Code)"
    $tf = HcGet $feName2
    Assert ($null -ne $tf -and $tf.state -ne 'live') 'la terminal terminada queda para inspección'
    Remove-Term $feName2
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command "Write-Output 'listen: port busy'; exit 1"
    Assert ($r.Code -eq 0 -and $r.Out -eq "INICIADO $feName2") "un fallo sin esas frases no es EADDRINUSE -> '$($r.Out)' exit $($r.Code)"
    Remove-Term $feName2
    $r = Srv start -Role FE -Root $root2 -Cwd $root2 -Command "Write-Output 'bind: address in use'; Start-Sleep -Seconds 60"
    Assert ($r.Code -eq 1 -and $r.Err -match 'puerto ocupado por otro proceso') "'address in use' -> exit $($r.Code)"
    Remove-Term $feName2
}
catch {
    $script:Failures++
    Write-Host "  FAIL excepción: $($_.Exception.Message)" -ForegroundColor Red
}
finally {
    # Always clean up the test terminals, even after a failure.
    foreach ($n in @($beName, $feName, $beName2, $feName2, $nA, $nB, $legacyAB, $nF)) { if ($n) { Remove-Term $n } }
    foreach ($p in $script:Listeners) { try { if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force } } catch { } }
    Remove-Item -LiteralPath $extFile -Force -ErrorAction SilentlyContinue
    foreach ($e in @($legacyExt, $newExt)) { if ($e) { Remove-Item -LiteralPath $e -Force -ErrorAction SilentlyContinue; Get-ChildItem -LiteralPath (Split-Path -Parent $e) -Filter ((Split-Path -Leaf $e) + '.bak*') -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue } }
    foreach ($d in @($rA, $rB, $rF, $rE)) { if ($d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue } }
    foreach ($d in @($rA, $rB)) { if ($d) { Remove-Item -LiteralPath (Split-Path -Parent $d) -Recurse -Force -ErrorAction SilentlyContinue } }   # flujo-test-a|b-<id>, made by this test
    Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $root2 -Recurse -Force -ErrorAction SilentlyContinue
}

$left = @(& hc ls --all --json --label "flujo.root=$root" | ConvertFrom-Json | ForEach-Object { $_.terminals }).Count
$left += @(& hc ls --all --json --label "flujo.root=$root2" | ConvertFrom-Json | ForEach-Object { $_.terminals }).Count
Assert ($left -eq 0) 'no quedan terminales de prueba'
Assert (-not (Test-Path -LiteralPath $extFile)) 'no queda externos.json de prueba'
Write-Host ''
Write-Host "passed: $script:Passed  failed: $script:Failures"
if ($script:Failures -gt 0) { exit 1 }
exit 0
