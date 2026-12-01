<#
.SYNOPSIS
  Instala gentle-herdr-walterion en tu Herdr (mods, temas, layout, atajos y el panel de la sesion de Gentle Shell).

.DESCRIPTION
  Windows PowerShell 5.1. Es idempotente y reversible: guarda un respaldo de todo lo que reemplaza y un manifiesto de lo que
  instala en <Herdr>\gentle-herdr\, y desinstalar.ps1 lo deshace. No toca tus otros layouts, temas ni mods. keys.json se MEZCLA:
  solo se anaden las teclas que faltan (si una tecla ya es tuya con otra accion, se respeta y se avisa).

  Parametros
  -HerdrHome        carpeta de la app de Herdr (por omision $env:HERDR_APP_HOME o <usuario>\.config\herdr-app).
  -UserHome         carpeta de usuario (por omision $env:USERPROFILE): ahi van las skills y el tema de Gentle Shell.
  -ReglasDir        carpeta con tus reglas (queda anotada en flujo.json). Por omision: flujo\reglas, donde se instala la plantilla de tarea. Las reglas de equipo van con -Equipo.
  -OkfRoot          carpeta de tu repositorio OKF (opcional). Vacio = el nivel 2 de cumplimiento queda apagado.
  -Skills           copia las skills del producto (estandar-logs, auditar-pruebas, auditor, revisor, formato-odd y tester) a ~\.claude\skills y ~\.agents\skills.
  -TemaPi           copia el tema crimson-dark a ~\.gentle-shell\agent\themes.
  -Fuente           instala la fuente JetBrains Mono para tu usuario (<LocalAppData>\Microsoft\Windows\Fonts + registro HKCU; sin admin) y pone
                    font_family = JetBrains Mono en el settings.json de Herdr (respaldo). Sin -Fuente solo se comprueba y se avisa si falta.
  -FuenteOrigen <carpeta|.zip>  de donde salen los JetBrainsMono-*.ttf (por omision se descarga el .zip oficial de JetBrains, v2.304).
  -Lanzador         escribe <LocalAppData>\Microsoft\WindowsApps\gentle-shell.cmd: abre el Gentle Shell empaquetado (gentle-shell\bin) y pone
                    PI_OFFLINE=1 si no lo defines (arranque sin chequeos de red). Respalda el que hubiera; desinstalar.ps1 lo devuelve.
  -LocalAppData     carpeta LocalAppData (por omision $env:LOCALAPPDATA): ahi van la fuente y el lanzador.
  -Perfil <carpeta|.zip>  aplica DESPUES de instalar un perfil personal, publico y generico (ver docs\PERFIL.md): valores de flujo.json,
                    reglas, mapa de skills propio, ajustes, temas, notas y skills, con traduccion de rutas.
  -RaizProyectos    carpeta donde clonas tus proyectos en ESTE equipo (para traducir {{PROYECTOS}} y las rutas del perfil). Alias: -Proyectos.
                    Si falta, se pregunta (o se usa <usuario>\Proyectos con -NoInteractivo).
  -InstalarTerceros ejecuta los comandos de reinstalacion de las skills y plugins de otros autores que lista el perfil (npx skills add,
                    claude plugin install; nada mas). Sin esta opcion solo se muestra la lista.
  -EjecutarHooks    permite que el perfil ejecute su hooks\post-instalar.ps1 (por omision solo se avisa).
  -Equipo <carpeta|url-git>  ademas del producto, instala el paquete de equipo de tu empresa (ver docs\EQUIPO.md): lo copia o clona (con TUS credenciales
                    de git, que nunca se guardan) en <Herdr>\equipo, instala sus skills en ~\.agents\skills, mezcla su perfil de modelos en el profiles.json
                    de Gentle Shell (respaldo nuevo en cada instalacion: <archivo>.bak-before-gu7-<fecha>), apunta Cumplimiento a sus reglas (copia flujo\auditor-reglas.local.json) y
                    mezcla sus teclas extra. desinstalar.ps1 lo deshace todo segun el manifiesto.
  -ActualizarEquipo trae la ultima version del paquete ya instalado (git pull o volver a copiar la carpeta) y la vuelve a aplicar.
  -Forzar           con -Equipo: reemplaza un perfil de modelos tuyo con el mismo nombre y aparta una carpeta equipo\ que no es de este instalador.
  -NoInteractivo    no pregunta nada (usa los valores por omision y los parametros).
  -OmitirComprobaciones  no exige que Herdr y Gentle Shell esten instalados (pruebas y carpetas de prueba).
#>
[CmdletBinding()]
param(
    [string]$HerdrHome,
    [string]$UserHome,
    [string]$ReglasDir,
    [string]$OkfRoot,
    [switch]$Skills,
    [switch]$TemaPi,
    [switch]$Fuente,
    [string]$FuenteOrigen,
    [switch]$Lanzador,
    [string]$LocalAppData,
    [string]$Perfil,
    [Alias('Proyectos')]
    [string]$RaizProyectos,
    [switch]$InstalarTerceros,
    [switch]$EjecutarHooks,
    [string]$Equipo,
    [switch]$ActualizarEquipo,
    [switch]$Forzar,
    [switch]$NoInteractivo,
    [switch]$OmitirComprobaciones
)

$ErrorActionPreference = 'Stop'
$Version = '1.2.0'
$aqui = $PSScriptRoot
. (Join-Path $aqui 'scripts\comun.ps1')
. (Join-Path $aqui 'scripts\fuente.ps1')
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

if (-not $UserHome) { $UserHome = $env:USERPROFILE }
if (-not $LocalAppData) { $LocalAppData = $env:LOCALAPPDATA }
if (-not $HerdrHome) { $HerdrHome = $env:HERDR_APP_HOME }
if (-not $HerdrHome) { $HerdrHome = Join-Path $UserHome '.config\herdr-app' }
$HerdrHome = $HerdrHome.TrimEnd('\', '/')
$carga = Join-Path $aqui 'herdr-app'
$interactivo = (-not $NoInteractivo) -and [Environment]::UserInteractive

$script:Entradas = New-Object System.Collections.ArrayList
$script:Claves = New-Object System.Collections.ArrayList
$script:Cont = @{ instalados = 0; iguales = 0; conservados = 0; respaldados = 0 }
$script:ManifestDir = Join-Path $HerdrHome 'gentle-herdr'
$script:RespaldoDir = Join-Path $script:ManifestDir 'respaldo'
$script:KeysCreado = $false
$script:Editados = New-Object System.Collections.ArrayList   # tus versiones editadas que quedaron en respaldo\NNNN-editado.bak
$script:Tocados = @{}                                          # rutas que ESTA ejecucion ha tratado (el resto de lo anotado es obsoleto)
$script:EquipoInst = $null                                         # paquete de equipo instalado (origen, perfil de modelos...), tal como lo recuerda el manifiesto
$script:PrevArchivos = @()                                     # lo que el manifiesto anotaba al empezar
$script:Fuentes = New-Object System.Collections.ArrayList       # (T48, S22) valores de registro de fuentes que puso el instalador: { nombre, ruta, clave }

function Write-Info { param([string]$T) Write-Host $T }
function Stop-Instalacion { param([string]$T) Write-Host "ERROR: $T"; exit 1 }

function Save-Estado {
    # Guarda el manifiesto con lo que se lleva hecho. Se llama antes de pisar un original, tras un perfil fallido y siempre al salir (finally):
    # una instalacion interrumpida nunca pierde los originales que ya reemplazo.
    $m = Read-Manifest $HerdrHome
    $m['version'] = $Version
    if (-not $m['instaladoEn']) { $m['instaladoEn'] = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss') }
    $m['archivos'] = @($script:Entradas)
    $m['claves'] = @($script:Claves)
    $m['keysCreado'] = $script:KeysCreado
    $m['editados'] = @($script:Editados)
    if ($script:EquipoInst) { $m['equipo'] = $script:EquipoInst }
    if ($script:Fuentes.Count -gt 0) { $m['fuentes'] = @($script:Fuentes) }
    Save-Manifest $HerdrHome $m
}

function Save-Editado {
    # Guarda tu version de un archivo nuestro que editaste antes de actualizarlo o quitarlo.
    param([string]$Dest)
    New-Carpeta $script:RespaldoDir
    $n = (@(Get-ChildItem -LiteralPath $script:RespaldoDir -File -ErrorAction SilentlyContinue).Count + 1).ToString('0000')
    Copy-Item -LiteralPath $Dest -Destination (Join-Path $script:RespaldoDir "$n-editado.bak") -Force
    [void]$script:Editados.Add([ordered]@{ ruta = $Dest; archivo = "respaldo\$n-editado.bak" })
    Write-Info "AVISO: habias editado $Dest; tu version quedo en respaldo\$n-editado.bak"
}

# ------------------------------------------------------------------ nucleo: copiar con respaldo y manifiesto

function Install-Bytes {
    # Escribe $Bytes en $Dest. Respalda (una sola vez) lo que habia y no era nuestro. $SoloSiFalta = configuracion del usuario.
    param([string]$Dest, [byte[]]$Bytes, [string]$Origen = 'producto', [switch]$SoloSiFalta)
    $hash = Get-Sha256 $Bytes
    $script:Tocados[(ConvertTo-Barra $Dest).ToLowerInvariant()] = $true
    $entrada = $script:Entradas | Where-Object { (ConvertTo-Barra ([string]$_['ruta'])) -ieq (ConvertTo-Barra $Dest) } | Select-Object -First 1
    if (Test-Path -LiteralPath $Dest -PathType Leaf) {
        if ((Get-FileSha256 $Dest) -eq $hash) {
            $script:Cont.iguales++
            if ($entrada) { $entrada['sha256'] = $hash }
            # ya estaba igual (p. ej. una instalacion anterior murio antes de guardar el manifiesto): se anota para que desinstalar.ps1 lo conozca.
            # La configuracion tuya (-SoloSiFalta) no: esa nunca se quita por haber coincidido con el ejemplo.
            elseif (-not $SoloSiFalta) { [void]$script:Entradas.Add([ordered]@{ ruta = $Dest; sha256 = $hash; respaldo = $null; origen = $Origen }) }
            return 'igual'
        }
        if ($SoloSiFalta -and -not $entrada) { $script:Cont.conservados++; return 'conservado' }
        if ($entrada) {
            $cambiado = ((Get-FileSha256 $Dest) -ne [string]$entrada['sha256'])
            # configuracion tuya que instalamos una vez (o que puso un perfil): no se vuelve a pisar
            if ($SoloSiFalta -and ($cambiado -or [string]$entrada['origen'] -ne 'producto')) { $script:Cont.conservados++; return 'conservado' }
            # un archivo nuestro que editaste despues de instalar: se guarda tu version antes de actualizarlo
            if ($cambiado -and @('producto', 'equipo') -contains [string]$entrada['origen']) { Save-Editado $Dest }
        }
        if (-not $entrada) {
            New-Carpeta $script:RespaldoDir
            $n = (@(Get-ChildItem -LiteralPath $script:RespaldoDir -File -ErrorAction SilentlyContinue).Count + 1).ToString('0000')
            $rel = "respaldo\$n.bak"
            Copy-Item -LiteralPath $Dest -Destination (Join-Path $script:ManifestDir $rel) -Force
            $entrada = [ordered]@{ ruta = $Dest; sha256 = $hash; respaldo = $rel; origen = $Origen }
            [void]$script:Entradas.Add($entrada)
            $script:Cont.respaldados++
            Save-Estado   # el original ya esta a salvo y anotado ANTES de pisarlo
        }
    }
    elseif (-not $entrada) {
        $entrada = [ordered]@{ ruta = $Dest; sha256 = $hash; respaldo = $null; origen = $Origen }
        [void]$script:Entradas.Add($entrada)
    }
    $entrada['sha256'] = $hash
    if ($Origen -eq 'perfil') { $entrada['origen'] = 'perfil' }
    Write-Bytes $Dest $Bytes
    $script:Cont.instalados++
    return 'instalado'
}

function Install-File {
    param([string]$Src, [string]$Dest, [string]$Origen = 'producto', [switch]$SoloSiFalta)
    return (Install-Bytes -Dest $Dest -Bytes ([System.IO.File]::ReadAllBytes($Src)) -Origen $Origen -SoloSiFalta:$SoloSiFalta)
}

function Get-TextoRender {
    # Los prompts del flujo traen {{HERDR_HOME}} / {{HERDR_HOME_FWD}}: se rellenan con TU carpeta de Herdr.
    param([byte[]]$Bytes)
    $bom = ($Bytes.Length -ge 3 -and $Bytes[0] -eq 0xEF -and $Bytes[1] -eq 0xBB -and $Bytes[2] -eq 0xBF)
    $t = $script:Utf8.GetString($Bytes, $(if ($bom) { 3 } else { 0 }), $Bytes.Length - $(if ($bom) { 3 } else { 0 }))
    $t = $t.Replace('{{HERDR_HOME}}', $HerdrHome.Replace('/', '\')).Replace('{{HERDR_HOME_FWD}}', $HerdrHome.Replace('\', '/'))
    return , $script:Utf8.GetBytes($t)
}

function Set-JsonClave {
    # Cambia (o anade tras reglasDir) una clave de primer nivel de texto JSON de flujo.json sin reformatear el resto.
    param([string]$Texto, [string]$Clave, [string]$Valor)
    $v = ConvertTo-JsonString $Valor
    $re = '(?m)^(\s*"' + [regex]::Escape($Clave) + '"\s*:\s*)"(?:[^"\\]|\\.)*"'
    if ([regex]::IsMatch($Texto, $re)) { return [regex]::Replace($Texto, $re, { param($m) $m.Groups[1].Value + $v }) }
    $reg = '(?m)^(\s*)"reglasDir"[^\r\n]*\r?\n'
    $nl = if ($Texto.Contains("`r`n")) { "`r`n" } else { "`n" }
    if ([regex]::IsMatch($Texto, $reg)) { return ([regex]::new($reg)).Replace($Texto, { param($m) $m.Value + $m.Groups[1].Value + '"' + $Clave + '": ' + $v + ',' + $nl }, 1) }
    return ([regex]::new('^\s*\{\s*')).Replace($Texto, { param($m) "{$nl  `"$Clave`": $v,$nl  " }, 1)
}

function Remove-Obsoletos {
    # Actualizar: lo que una version anterior instalo (manifiesto, origen producto) y esta ya no trae se quita. Si lo habias editado, tu version
    # se guarda antes; si reemplazo un archivo tuyo, vuelve tu original. La configuracion tuya (-SoloSiFalta) no se toca.
    param($Previos, [string]$UnaVez, [string]$Origen = 'producto', [string]$Motivo = 'esta version ya no lo instala')
    $quitados = 0
    foreach ($e in @($Previos)) {
        if ([string]$e['origen'] -ne $Origen) { continue }
        $ruta = [string]$e['ruta']
        if ($script:Tocados.ContainsKey((ConvertTo-Barra $ruta).ToLowerInvariant())) { continue }
        $b = ConvertTo-Barra $ruta
        $h = ConvertTo-Barra $HerdrHome
        if ($b.ToLowerInvariant().StartsWith($h.ToLowerInvariant() + '/') -and $b.Substring($h.Length + 1) -match $UnaVez) { continue }
        [void]$script:Entradas.Remove($e)
        if (Test-Path -LiteralPath $ruta -PathType Leaf) {
            if ((Get-FileSha256 $ruta) -ne [string]$e['sha256']) { Save-Editado $ruta }
            $bk = if ($e['respaldo']) { Join-Path $script:ManifestDir ([string]$e['respaldo']) } else { $null }
            if ($bk -and (Test-Path -LiteralPath $bk)) { Copy-Item -LiteralPath $bk -Destination $ruta -Force }
            else { Remove-Item -LiteralPath $ruta -Force; Remove-CarpetasVacias (Split-Path -Parent $ruta) $HerdrHome }
        }
        $quitados++
        Write-Info "OK quitado ($Motivo): $ruta"
    }
    return $quitados
}

# ------------------------------------------------------------------ comprobaciones
Write-Info "gentle-herdr-walterion $Version -> $HerdrHome"
if (-not (Test-Path -LiteralPath $carga -PathType Container)) { Stop-Instalacion "falta la carpeta herdr-app junto a instalar.ps1 ($carga): descarga el repositorio completo." }

if (-not $OmitirComprobaciones) {
    $herdrExe = Get-Command herdr-app.exe -ErrorAction SilentlyContinue
    if (-not $herdrExe -and $env:LOCALAPPDATA) { $loc = Join-Path $env:LOCALAPPDATA 'Programs\herdr-app\herdr-app.exe'; if (Test-Path -LiteralPath $loc) { $herdrExe = $loc } }
    if (-not $herdrExe) { Stop-Instalacion 'no se encontro Herdr (herdr-app.exe). Instala Herdr 0.1.15 o superior y abrelo una vez.' }
    if (-not (Test-Path -LiteralPath $HerdrHome -PathType Container)) { Stop-Instalacion "no existe ${HerdrHome}: abre Herdr una vez para que cree su carpeta, o indica -HerdrHome." }
    $gentle = Get-Command gentle-shell -ErrorAction SilentlyContinue
    if (-not $gentle -and -not (Test-Path -LiteralPath (Join-Path $UserHome '.gentle-shell'))) {
        Write-Info 'AVISO: no se encontro Gentle Shell (gentle-shell). El boton de Claude funciona sin el; el boton del bigote y las tarjetas de agentes lo necesitan.'
    }
}
New-Carpeta $HerdrHome

# ------------------------------------------------------------------ estado previo (reinstalar = actualizar)
$prev = Read-Manifest $HerdrHome
foreach ($e in @($prev['archivos'])) { [void]$script:Entradas.Add($e) }
foreach ($c in @($prev['claves'])) { [void]$script:Claves.Add($c) }
if ($prev['keysCreado'] -eq $true) { $script:KeysCreado = $true }
$script:PrevArchivos = @($prev['archivos'])
if (@($prev.Keys) -contains 'equipo' -and $prev['equipo'] -is [System.Collections.IDictionary]) { $script:EquipoInst = $prev['equipo'] }
foreach ($e in @($prev['editados'])) { if ($e) { [void]$script:Editados.Add($e) } }
foreach ($e in @($prev['fuentes'])) { if ($e) { [void]$script:Fuentes.Add($e) } }
$primera = $script:Entradas.Count -eq 0 -and $script:Claves.Count -eq 0

# paquete de equipo: se localiza y valida ANTES de instalar nada (un paquete roto o inexistente no deja la instalacion a medias)
$planEquipo = $null
if ($Equipo -or $ActualizarEquipo) {
    . (Join-Path $aqui 'scripts\equipo.ps1')
    try { $planEquipo = Resolve-Equipo -Equipo $Equipo -Actualizar ([bool]$ActualizarEquipo) -HerdrHome $HerdrHome -Previo $prev -Forzar ([bool]$Forzar) -SinPreguntas (-not $interactivo) }
    catch { Stop-Instalacion "el equipo no se pudo preparar: $($_.Exception.Message)" }
}

try {
# ------------------------------------------------------------------ 1. archivos del producto
$unaVez = '^(flujo/skills\.json|flujo/proyecto/skills-map\.json|flujo/reglas/.+)$'   # configuracion tuya: solo si falta
$cargaFull = (Resolve-Path -LiteralPath $carga).ProviderPath.TrimEnd('\')
$flujoJsonSrc = $null
foreach ($f in (Get-ChildItem -LiteralPath $cargaFull -Recurse -File -Force | Sort-Object FullName)) {
    $rel = $f.FullName.Substring($cargaFull.Length + 1).Replace('\', '/')
    if ($rel -eq 'keys.herdr-funky-es.json') { continue }
    if ($rel -eq 'flujo/flujo.json') { $flujoJsonSrc = $f.FullName; continue }
    $dest = Join-Path $HerdrHome $rel.Replace('/', '\')
    if ($rel -match '^flujo/prompts/.+\.md$') { [void](Install-Bytes -Dest $dest -Bytes (Get-TextoRender ([System.IO.File]::ReadAllBytes($f.FullName)))); continue }
    [void](Install-File -Src $f.FullName -Dest $dest -SoloSiFalta:($rel -match $unaVez))
}

# ------------------------------------------------------------------ 2. flujo.json (tus rutas)
$flujoDest = Join-Path $HerdrHome 'flujo\flujo.json'
if ($flujoJsonSrc) {
    if (-not (Test-Path -LiteralPath $flujoDest)) {
        if ($interactivo -and -not $PSBoundParameters.ContainsKey('ReglasDir')) {
            $r = Read-Host 'Carpeta de tus reglas (CLAUDE.md, PROMPT_*.md) [Enter = ejemplo incluido en flujo\reglas]'
            if ($r) { $ReglasDir = $r.Trim('"') }
        }
        if ($interactivo -and -not $PSBoundParameters.ContainsKey('OkfRoot')) {
            $o = Read-Host 'Carpeta de tu repositorio OKF (opcional) [Enter = sin nivel 2]'
            if ($o) { $OkfRoot = $o.Trim('"') }
        }
        $texto = [System.IO.File]::ReadAllText($flujoJsonSrc, $script:Utf8).TrimStart([char]0xFEFF)
        if ($ReglasDir) { $texto = Set-JsonClave $texto 'reglasDir' $ReglasDir }
        if ($OkfRoot) { $texto = Set-JsonClave $texto 'okfRoot' $OkfRoot }
        [void](Install-Bytes -Dest $flujoDest -Bytes ($script:Utf8.GetBytes($texto)))
    }
    else {
        # ya tienes flujo.json: se respeta; solo se cambian las claves que pediste y se anade okfRoot si falta
        $texto = [System.IO.File]::ReadAllText($flujoDest, $script:Utf8).TrimStart([char]0xFEFF)
        $orig = $texto
        $cur = Read-JsonDict $texto
        if ($ReglasDir) { $texto = Set-JsonClave $texto 'reglasDir' $ReglasDir }
        if ($OkfRoot) { $texto = Set-JsonClave $texto 'okfRoot' $OkfRoot }
        elseif (-not $cur.ContainsKey('okfRoot')) { $texto = Set-JsonClave $texto 'okfRoot' '' }
        if ($texto -ne $orig) { [void](Install-Bytes -Dest $flujoDest -Bytes ($script:Utf8.GetBytes($texto))) }
        else { $script:Cont.conservados++ }
    }
}

$script:Tocados[(ConvertTo-Barra $flujoDest).ToLowerInvariant()] = $true
$obsoletos = Remove-Obsoletos @($prev['archivos']) $unaVez

# ------------------------------------------------------------------ 3. atajos (mezcla, sin pisar los tuyos)
$keysSrc = Join-Path $cargaFull 'keys.herdr-funky-es.json'
$keysPath = Join-Path $HerdrHome 'keys.json'
function Add-Teclas {
    # $Origen: 'producto' o 'equipo'. Solo se retiran las teclas del mismo origen que la version nueva ya no trae (las del producto no tocan las del paquete de equipo).
    param($Add, [string]$Etiqueta, [string]$Origen = 'producto')
    $texto = $null
    if (Test-Path -LiteralPath $keysPath) { $texto = [System.IO.File]::ReadAllText($keysPath, $script:Utf8) }
    # las anotadas por una version anterior (sin campo origen) son del producto
    $propias = @($script:Claves | Where-Object { $o = if (@($_.Keys) -contains 'origen' -and [string]$_['origen']) { [string]$_['origen'] } else { 'producto' }; $o -eq $Origen })
    try { $res = Merge-Teclas -KeysText $texto -Add $Add -Previas @($script:Claves) -Retirar $propias }
    catch { Write-Info "AVISO: keys.json no se modifico ($($_.Exception.Message)). Anade a mano las teclas de keys.herdr-funky-es.json."; return }
    if ($res.Texto) {
        if ($texto -ne $null -and -not $script:KeysCreado) {
            # respaldo de keys.json (una vez), como cualquier otro archivo que cambiamos
            $ent = $script:Entradas | Where-Object { (ConvertTo-Barra ([string]$_['ruta'])) -ieq (ConvertTo-Barra $keysPath) } | Select-Object -First 1
            if (-not $ent) {
                New-Carpeta $script:RespaldoDir
                $n = (@(Get-ChildItem -LiteralPath $script:RespaldoDir -File -ErrorAction SilentlyContinue).Count + 1).ToString('0000')
                Copy-Item -LiteralPath $keysPath -Destination (Join-Path $script:ManifestDir "respaldo\$n.bak") -Force
                [void]$script:Entradas.Add([ordered]@{ ruta = $keysPath; sha256 = ''; respaldo = "respaldo\$n.bak"; origen = 'claves' })
                $script:Cont.respaldados++
            }
        }
        else { $script:KeysCreado = $true }
        Write-Bytes $keysPath ($script:Utf8.GetBytes($res.Texto))
        $ent2 = $script:Entradas | Where-Object { (ConvertTo-Barra ([string]$_['ruta'])) -ieq (ConvertTo-Barra $keysPath) } | Select-Object -First 1
        if ($ent2) { $ent2['sha256'] = '' }
    }
    foreach ($a in $res.Anadidas) { $a['origen'] = $Origen; [void]$script:Claves.Add($a) }
    foreach ($o in $res.Olvidar) {
        # retirada, ya no estaba, o cambiada por ti: deja de ser nuestra y sale del manifiesto
        foreach ($c in @($script:Claves)) { if ([string]$c['seccion'] -ceq [string]$o.seccion -and [string]$c['tecla'] -ceq [string]$o.tecla) { [void]$script:Claves.Remove($c) } }
    }
    foreach ($q in $res.Retiradas) { Write-Info "OK tecla retirada (esta version ya no la trae): '$($q.tecla)' en [$($q.seccion)]" }
    foreach ($q in $res.Conservadas) { Write-Info "AVISO: '$($q.tecla)' en [$($q.seccion)] ya no se instala, pero la cambiaste ($($q.tuyo)): se conserva y deja de ser nuestra." }
    foreach ($u in $res.Actualizadas) {
        # una tecla que pusimos nosotros (manifiesto) y no cambiaste: sigue la accion de la version nueva
        foreach ($c in @($script:Claves)) { if ([string]$c['seccion'] -ceq [string]$u.seccion -and [string]$c['tecla'] -ceq [string]$u.tecla) { $c['valor'] = $u.nuevo } }
    }
    Write-Info ("OK atajos ($Etiqueta): {0} anadidos, {1} actualizados" -f $res.Anadidas.Count, @($res.Actualizadas).Count)
    foreach ($c in $res.Conflictos) { Write-Info "AVISO: '$($c.tecla)' en [$($c.seccion)] ya es tuya ($($c.tuyo)); se respeta y no se anade '$($c.nuestro)'." }
}
if (Test-Path -LiteralPath $keysSrc) {
    $add = Read-JsonDict ([System.IO.File]::ReadAllText($keysSrc, $script:Utf8))
    Add-Teclas $add 'layout herdr-funky-es' 'producto'
}

# ------------------------------------------------------------------ 4. skills y tema de Gentle Shell (opcional)
if ($interactivo -and -not $PSBoundParameters.ContainsKey('Skills')) {
    $r = Read-Host 'Copiar las skills estandar-logs, auditar-pruebas, auditor, revisor, formato-odd y tester a ~\.claude\skills y ~\.agents\skills? [s/N]'
    if ($r -match '^[sSyY]') { $Skills = [switch]$true }
}
if ($Skills) {
    # (T9, S10) las skills del producto viajan en skills\<nombre>\SKILL.md; auditar-pruebas es la que invoca el boton "Auditar pruebas" de Herdr
    foreach ($sk in 'estandar-logs', 'auditar-pruebas', 'auditor', 'revisor', 'formato-odd', 'tester') {
        $skSrc = Join-Path $aqui "skills\$sk\SKILL.md"
        if (-not (Test-Path -LiteralPath $skSrc -PathType Leaf)) { Write-Info "AVISO: falta skills\$sk\SKILL.md en este repositorio; no se instala."; continue }
        foreach ($d in '.claude\skills', '.agents\skills') {
            [void](Install-File -Src $skSrc -Dest (Join-Path $UserHome "$d\$sk\SKILL.md") -Origen 'skill')
        }
        Write-Info "OK skill $sk copiada"
    }
}
if ($interactivo -and -not $PSBoundParameters.ContainsKey('TemaPi')) {
    $r = Read-Host 'Copiar el tema crimson-dark a Gentle Shell (~\.gentle-shell\agent\themes)? [s/N]'
    if ($r -match '^[sSyY]') { $TemaPi = [switch]$true }
}
if ($TemaPi) {
    [void](Install-File -Src (Join-Path $aqui 'pi\themes\crimson-dark.json') -Dest (Join-Path $UserHome '.gentle-shell\agent\themes\crimson-dark.json') -Origen 'tema-pi')
    Write-Info 'OK tema crimson-dark de Gentle Shell copiado'
}

# ------------------------------------------------------------------ 4b. fuente JetBrains Mono y lanzador de Gentle Shell (T48, S22)
$fuenteYa = Test-FuenteInstalada
if (-not $fuenteYa -and -not $Fuente -and $interactivo -and -not $PSBoundParameters.ContainsKey('Fuente')) {
    $r = Read-Host 'La terminal y los paneles usan la fuente JetBrains Mono y no esta instalada. Instalarla para tu usuario (descarga oficial)? [s/N]'
    if ($r -match '^[sSyY]') { $Fuente = [switch]$true }
}
if ($Fuente) {
    if ($fuenteYa) { Write-Info 'OK fuente JetBrains Mono ya instalada' }
    else {
        try {
            $nf = Install-FuenteJetBrains -LocalAppData $LocalAppData -Origen $FuenteOrigen
            Write-Info "OK fuente JetBrains Mono instalada para tu usuario ($nf archivos). Reinicia Herdr para verla."
        }
        catch { Write-Info "AVISO: la fuente JetBrains Mono no se pudo instalar ($($_.Exception.Message)). Instalala a mano desde https://www.jetbrains.com/lp/mono/." }
    }
    # la terminal de Herdr tambien: font_family en settings.json (respaldo; desinstalar.ps1 devuelve el tuyo si no lo cambias despues)
    $stPath = Join-Path $HerdrHome 'settings.json'
    if (Test-Path -LiteralPath $stPath -PathType Leaf) {
        $st = [System.IO.File]::ReadAllText($stPath, $script:Utf8).TrimStart([char]0xFEFF)
        if ($st -notmatch '(?m)^\s*"font_family"\s*:\s*"JetBrains Mono"') {
            [void](Install-Bytes -Dest $stPath -Bytes ($script:Utf8.GetBytes((Set-JsonClave $st 'font_family' 'JetBrains Mono'))) -Origen 'ajustes')
            Write-Info 'OK settings.json de Herdr: font_family = JetBrains Mono'
        }
    }
}
elseif (-not $fuenteYa) { Write-Info 'AVISO: no se encontro la fuente JetBrains Mono (la usan la terminal y los paneles; sin ella se ve otra). Instalala para tu usuario con -Fuente.' }
if ($Lanzador) { [void](Install-Lanzador -LocalAppData $LocalAppData) }

# ------------------------------------------------------------------ 5. perfil personal (opcional)
if ($Perfil) {
    try {
        . (Join-Path $aqui 'scripts\perfil.ps1')
        if (-not $RaizProyectos) {
            $porDefecto = Join-Path $UserHome 'Proyectos'
            if ($interactivo) {
                $r = Read-Host "Carpeta donde clonas tus proyectos en ESTE equipo [Enter = $porDefecto]"
                $RaizProyectos = if ($r) { $r.Trim('"') } else { $porDefecto }
            }
            else { $RaizProyectos = $porDefecto; Write-Info "AVISO: sin -RaizProyectos se usa $porDefecto para {{PROYECTOS}}." }
        }
        Invoke-Perfil -Perfil $Perfil -HerdrHome $HerdrHome -UserHome $UserHome -RaizProyectos $RaizProyectos -EjecutarHooks:$EjecutarHooks -InstalarTerceros:$InstalarTerceros
    }
    catch { Save-Estado; Stop-Instalacion "el perfil no se pudo aplicar: $($_.Exception.Message)" }
    finally {
        $pt = $script:PerfilTmp
        if ($pt -and (Test-Path -LiteralPath $pt) -and $pt.StartsWith([System.IO.Path]::GetTempPath())) { Remove-Item -LiteralPath $pt -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

# ------------------------------------------------------------------ 6. paquete de equipo (opcional)
if ($planEquipo) {
    try { Install-Equipo -Plan $planEquipo -HerdrHome $HerdrHome -UserHome $UserHome -Forzar ([bool]$Forzar) }
    catch { Save-Estado; Stop-Instalacion "el equipo no se pudo aplicar: $($_.Exception.Message)" }
}

}
catch {
    Save-Estado
    Stop-Instalacion "la instalacion se interrumpio: $($_.Exception.Message). Se guardo lo hecho: desinstalar.ps1 restaura tus originales."
}
finally { Save-Estado; if ($planEquipo) { Remove-EquipoTemp $planEquipo } }
if ($obsoletos -gt 0) { Write-Info "OK $obsoletos archivos de la version anterior ya no se instalan y se quitaron" }
Write-Info ''
Write-Info ("LISTO: {0} instalados, {1} sin cambios, {2} conservados (son tuyos), {3} respaldados en {4}" -f $script:Cont.instalados, $script:Cont.iguales, $script:Cont.conservados, $script:Cont.respaldados, $script:RespaldoDir)
Write-Info 'Siguiente paso: en Herdr usa el layout «herdr-funky-es» (Ctrl+Shift+L). Los mods se cargan solos; si algo no aparece, reinicia Herdr.'
Write-Info 'Para deshacerlo todo: desinstalar.ps1'
exit 0
