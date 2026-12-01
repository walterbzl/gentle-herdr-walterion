<#
.SYNOPSIS
  Copia el codigo de este repositorio (mods, temas, layouts, atajos y flujo) a tu carpeta de Herdr, respaldando lo que reemplaza.

.DESCRIPTION
  Windows PowerShell 5.1. Flujo de trabajo del autor: se edita en este repositorio y se sincroniza a Herdr (ver docs\DESARROLLO.md).
  - Copia herdr-app\mods\es-* y flujo-*, herdr-app\themes, herdr-app\layouts y herdr-app\flujo a la carpeta de Herdr.
  - Atajos: mezcla la seccion layout:herdr-funky-es de herdr-app\keys.herdr-funky-es.json en keys.json (manda el repositorio; las
    demas secciones y teclas tuyas no se tocan).
  - flujo\flujo.json: se copia conservando TUS valores de reglasDir y okfRoot.
  - Cada archivo que reemplaza se respalda en <Herdr>\respaldos\sincronizar-<fecha>\ (misma ruta relativa). Nunca borra nada: lo que
    solo existe en Herdr (pruebas con proyectos reales, evidencia de QA, mods de Herdr...) se queda.
  - NUNCA toca lo privado, aunque viniera en el repositorio: equipo\, data\ (notas), odd\, respaldos\, gentle-herdr\,
    flujo\metricas\datos\, flujo\sesiones|logs|api\, flujo\tests\qa-*, pruebas *.real/live.test.mjs y las pruebas locales que lista
    flujo\exportar.ps1, cualquier *.local.json (flujo\auditor-reglas.local.json...), windows.json, window.json, settings.json,
    shared.json, view.json, tabs.json y copias *.bak*.

  -HerdrHome  carpeta de Herdr (por omision $env:HERDR_APP_HOME o <usuario>\.config\herdr-app).
  -WhatIf     simulacion: lista lo que haria (NUEVO / ACTUALIZAR / PROTEGIDO) y el resumen, sin escribir nada.
  Codigos de salida: 0 bien, 1 error.
#>
[CmdletBinding()]
param(
    [string]$HerdrHome,
    [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$aqui = $PSScriptRoot
. (Join-Path $aqui 'scripts\comun.ps1')
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

if (-not $HerdrHome) { $HerdrHome = $env:HERDR_APP_HOME }
if (-not $HerdrHome) { $HerdrHome = Join-Path $env:USERPROFILE '.config\herdr-app' }
$HerdrHome = $HerdrHome.TrimEnd('\', '/')
if (-not (Test-Path -LiteralPath $HerdrHome -PathType Container)) { Write-Host "ERROR: no existe la carpeta de Herdr $HerdrHome"; exit 1 }
$carga = Join-Path $aqui 'herdr-app'
if (-not (Test-Path -LiteralPath $carga -PathType Container)) { Write-Host "ERROR: no se encuentra $carga"; exit 1 }

# ------------------------------------------------------------------ lo privado (rutas relativas a la carpeta de Herdr, con /)
$script:Privado = @(
    '^(equipo|data|odd|respaldos|gentle-herdr)/',
    '^flujo/metricas/datos/',
    '^flujo/(sesiones|logs|api)/',
    '^flujo/tests/(qa-[^/]*|export)/',
    '(^|/)(real|live)\.test\.mjs$',
    '\.(real|live)\.test\.mjs$',
    '(^|/)[^/]*\.local\.json$',
    '(^|/)(windows|window|settings|shared|view|tabs)\.json$',
    '\.bak'
)
# pruebas con datos de proyectos reales que solo viven en local (la lista la mantiene el exportador de la carpeta de Herdr, si esta)
$script:PruebasLocales = @()
$exportador = Join-Path $HerdrHome 'flujo\exportar.ps1'
if (Test-Path -LiteralPath $exportador -PathType Leaf) {
    try { $script:PruebasLocales = @(& { . $exportador -LibOnly; $script:PruebasLocales }) } catch { Write-Host "AVISO: no se pudo leer la lista de pruebas locales de $exportador ($($_.Exception.Message))" }
}

function Test-Privado {
    param([string]$Rel)
    foreach ($re in $script:Privado) { if ($Rel -match $re) { return $true } }
    if ($Rel -like 'flujo/tests/*' -and $script:PruebasLocales -contains $Rel.Substring('flujo/tests/'.Length)) { return $true }
    return $false
}

$sello = Get-Date -Format 'yyyyMMdd-HHmmss'
$respaldoDir = Join-Path $HerdrHome "respaldos\sincronizar-$sello"
$script:Cont = [ordered]@{ nuevos = 0; actualizados = 0; iguales = 0; protegidos = 0 }

function Sync-Bytes {
    # Escribe $Bytes en <Herdr>\$Rel si cambian (respaldo previo); con -WhatIf solo lo anuncia.
    param([string]$Rel, [byte[]]$Bytes)
    if (Test-Privado $Rel) { $script:Cont.protegidos++; Write-Host "PROTEGIDO  $Rel (privado: no se toca)"; return }
    $dest = Join-Path $HerdrHome $Rel.Replace('/', '\')
    if (Test-Path -LiteralPath $dest -PathType Leaf) {
        if ((Get-FileSha256 $dest) -eq (Get-Sha256 $Bytes)) { $script:Cont.iguales++; return }
        $script:Cont.actualizados++
        Write-Host "ACTUALIZAR $Rel"
        if ($WhatIf) { return }
        $bak = Join-Path $respaldoDir $Rel.Replace('/', '\')
        New-Carpeta (Split-Path -Parent $bak)
        Copy-Item -LiteralPath $dest -Destination $bak -Force
    }
    else {
        $script:Cont.nuevos++
        Write-Host "NUEVO      $Rel"
        if ($WhatIf) { return }
    }
    Write-Bytes $dest $Bytes
}

function Get-Archivos {
    # archivos de $Dir (recursivo) -> @{ Rel = <prefijo>/<ruta con />; Src }
    param([string]$Dir, [string]$Prefijo)
    if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { return }
    $base = (Resolve-Path -LiteralPath $Dir).ProviderPath.TrimEnd('\')
    foreach ($p in [System.IO.Directory]::EnumerateFiles($base, '*', [System.IO.SearchOption]::AllDirectories)) {
        [pscustomobject]@{ Rel = ($Prefijo + '/' + $p.Substring($base.Length + 1).Replace('\', '/')); Src = $p }
    }
}

if ($WhatIf) { Write-Host "SIMULACION (-WhatIf): no se escribe nada en $HerdrHome" } else { Write-Host "SINCRONIZAR repositorio -> $HerdrHome" }

# ------------------------------------------------------------------ mods, temas, layouts y flujo
$lista = New-Object System.Collections.ArrayList
foreach ($d in (Get-ChildItem -LiteralPath (Join-Path $carga 'mods') -Directory | Where-Object { $_.Name -match '^(es|flujo)-' } | Sort-Object Name)) {
    foreach ($a in (Get-Archivos $d.FullName "mods/$($d.Name)")) { [void]$lista.Add($a) }
}
foreach ($sub in 'themes', 'layouts', 'flujo') { foreach ($a in (Get-Archivos (Join-Path $carga $sub) $sub)) { [void]$lista.Add($a) } }
$flujoJsonRel = 'flujo/flujo.json'
foreach ($a in ($lista | Sort-Object Rel)) {
    if ($a.Rel -eq $flujoJsonRel) { continue }
    Sync-Bytes $a.Rel ([System.IO.File]::ReadAllBytes($a.Src))
}

# ------------------------------------------------------------------ flujo.json: el del repositorio con TUS reglasDir y okfRoot
$fjSrc = Join-Path $carga 'flujo\flujo.json'
if (Test-Path -LiteralPath $fjSrc) {
    $texto = [System.IO.File]::ReadAllText($fjSrc, $script:Utf8)
    $vivo = Join-Path $HerdrHome 'flujo\flujo.json'
    if (Test-Path -LiteralPath $vivo) {
        $textoVivo = [System.IO.File]::ReadAllText($vivo, $script:Utf8)
        foreach ($k in 'reglasDir', 'okfRoot') {
            $re = '(?m)^(\s*"' + $k + '"\s*:\s*)"(?:[^"\\]|\\.)*"'
            $m = [regex]::Match($textoVivo, $re)
            if ($m.Success -and [regex]::IsMatch($texto, $re)) {
                $valor = $m.Value.Substring($m.Groups[1].Length)
                $texto = ([regex]::new($re)).Replace($texto, { param($x) $x.Groups[1].Value + $valor }, 1)
            }
        }
    }
    Sync-Bytes $flujoJsonRel ($script:Utf8.GetBytes($texto))
}

# ------------------------------------------------------------------ atajos: seccion layout:herdr-funky-es (manda el repositorio)
$keysSrc = Join-Path $carga 'keys.herdr-funky-es.json'
if (Test-Path -LiteralPath $keysSrc) {
    $add = Read-JsonDict ([System.IO.File]::ReadAllText($keysSrc, $script:Utf8))
    $keysPath = Join-Path $HerdrHome 'keys.json'
    $keysTxt = $null
    if (Test-Path -LiteralPath $keysPath) { $keysTxt = [System.IO.File]::ReadAllText($keysPath, $script:Utf8) }
    # las teclas actuales de las secciones del repositorio cuentan como "nuestras": si el repositorio trae otra accion, se actualiza
    $previas = New-Object System.Collections.ArrayList
    if ($keysTxt) {
        $vivoKeys = Read-JsonDict $keysTxt
        foreach ($sec in @($add.Keys)) {
            if ($vivoKeys -is [System.Collections.IDictionary] -and $vivoKeys.ContainsKey($sec) -and $vivoKeys[$sec] -is [System.Collections.IDictionary]) {
                foreach ($k in @($vivoKeys[$sec].Keys)) { [void]$previas.Add(@{ seccion = $sec; tecla = $k; valor = [string]$vivoKeys[$sec][$k] }) }
            }
        }
    }
    $res = Merge-Teclas -KeysText $keysTxt -Add $add -Previas @($previas)
    if ($res.Texto) {
        Write-Host ("ATAJOS     keys.json: {0} anadidos, {1} actualizados" -f @($res.Anadidas).Count, @($res.Actualizadas).Count)
        Sync-Bytes 'keys.json' ($script:Utf8.GetBytes($res.Texto))
    }
    else { $script:Cont.iguales++ }
}

$c = $script:Cont
$resumen = "RESUMEN: {0} nuevos, {1} actualizados, {2} iguales, {3} protegidos (no se tocan); nada se borra" -f $c.nuevos, $c.actualizados, $c.iguales, $c.protegidos
if ($WhatIf) { Write-Host "$resumen. Simulacion: no se escribio nada." }
elseif (($c.actualizados) -gt 0) { Write-Host "$resumen. Respaldo de lo reemplazado: $respaldoDir" }
else { Write-Host "$resumen." }
exit 0
