<#
.SYNOPSIS
  Deshace instalar.ps1: restaura lo que reemplazo y quita solo lo que instalo.

.DESCRIPTION
  Windows PowerShell 5.1. Lee <Herdr>\gentle-herdr\instalacion.json (el manifiesto que dejo instalar.ps1).
  - Un archivo que instalamos y NO cambiaste: si reemplazo uno tuyo, se restaura tu copia; si era nuevo, se borra.
  - Un archivo que cambiaste despues de instalar: se conserva y se avisa (usa -Forzar para tratarlo igual).
  - keys.json: se quitan solo las teclas que anadimos y que siguen valiendo lo mismo; el resto queda como esta.
  - Nunca toca tus otros mods, layouts, temas, notas ni reglas que no instalamos.
  -HerdrHome  como en instalar.ps1.      -Forzar  tambien quita/restaura lo que cambiaste a mano.
  Paquete de equipo (instalar.ps1 -Equipo): se quitan sus skills, el archivo de reglas de Cumplimiento y sus teclas (se devuelve lo tuyo que reemplazaron),
  los perfiles de modelos que mezclo en el profiles.json de Gentle Shell (vuelve el tuyo; se quitan solo los perfiles del equipo, por nombre; tus otros cambios quedan, y los respaldos <archivo>.bak-before-gu7-<fecha> se quedan) y <Herdr>\equipo.
  -ConservarRespaldo  deja la carpeta gentle-herdr (respaldos y manifiesto) al terminar.
  Fuente JetBrains Mono (instalar.ps1 -Fuente): se quitan sus archivos y sus valores de registro de HKCU solo si los puso el instalador (una fuente que ya tenias se queda);
  settings.json vuelve a tu font_family. Lanzador (-Lanzador): vuelve tu gentle-shell.cmd de WindowsApps (o se quita si no habia).
  Tus versiones editadas (respaldo\NNNN-editado.bak) nunca se borran: se mueven a <Herdr>\gentle-herdr-editados\.
#>
[CmdletBinding()]
param(
    [string]$HerdrHome,
    [string]$UserHome,
    [switch]$Forzar,
    [switch]$ConservarRespaldo
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\comun.ps1')
. (Join-Path $PSScriptRoot 'scripts\equipo.ps1')
. (Join-Path $PSScriptRoot 'scripts\fuente.ps1')
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
if (-not $UserHome) { $UserHome = $env:USERPROFILE }
if (-not $HerdrHome) { $HerdrHome = $env:HERDR_APP_HOME }
if (-not $HerdrHome) { $HerdrHome = Join-Path $UserHome '.config\herdr-app' }
$HerdrHome = $HerdrHome.TrimEnd('\', '/')

$mp = Get-ManifestPath $HerdrHome
if (-not (Test-Path -LiteralPath $mp)) { Write-Host "No hay instalacion que deshacer en $HerdrHome (falta $mp)."; exit 0 }
$m = Read-Manifest $HerdrHome
$base = Join-Path $HerdrHome 'gentle-herdr'
Write-Host "Desinstalando gentle-herdr-walterion $($m['version']) de $HerdrHome"

$restaurados = 0; $quitados = 0; $conservados = 0
$restan = New-Object System.Collections.ArrayList
$entradas = @($m['archivos'])
[array]::Reverse($entradas)

# (T48, S22) fuente JetBrains Mono: primero sus valores de registro (solo los que puso el instalador y siguen apuntando a su archivo)
if (@($m.Keys) -contains 'fuentes') {
    $nfq = Remove-FuentesRegistradas @($m['fuentes'])
    if ($nfq -gt 0) { Write-Host "OK fuente JetBrains Mono: $nfq valores de registro quitados" }
    [void]$m.Remove('fuentes')
}

foreach ($e in $entradas) {
    $ruta = [string]$e['ruta']
    $resp = $e['respaldo']
    # keys.json se trata aparte (solo nuestras teclas)
    if ([string]$e['origen'] -eq 'claves') { continue }
    if (-not (Test-Path -LiteralPath $ruta -PathType Leaf)) {
        if ($resp -and (Test-Path -LiteralPath (Join-Path $base $resp))) { Copy-Item -LiteralPath (Join-Path $base $resp) -Destination $ruta -Force; $restaurados++ }
        continue
    }
    $igual = ((Get-FileSha256 $ruta) -eq [string]$e['sha256'])
    if (-not $igual -and -not $Forzar) {
        Write-Host "AVISO: lo cambiaste despues de instalar, se conserva: $ruta (usa -Forzar para quitarlo)"
        $conservados++
        [void]$restan.Add($e)
        continue
    }
    if ($resp) {
        $bk = Join-Path $base $resp
        if (Test-Path -LiteralPath $bk) { Copy-Item -LiteralPath $bk -Destination $ruta -Force; $restaurados++ }
        else { Write-Host "AVISO: falta el respaldo $bk; se conserva $ruta"; $conservados++; [void]$restan.Add($e) }
    }
    else {
        # una fuente en uso (Windows la tiene abierta) no se puede borrar hasta cerrar sesion: se avisa y se conserva
        try { Remove-Item -LiteralPath $ruta -Force }
        catch {
            if ([string]$e['origen'] -ne 'fuente') { throw }
            Write-Host "AVISO: la fuente $ruta esta en uso; se conserva (borrala tras cerrar sesion)."; $conservados++; [void]$restan.Add($e); continue
        }
        $quitados++
        $tope = if ($ruta.ToLowerInvariant().StartsWith($HerdrHome.ToLowerInvariant())) { $HerdrHome } else { $UserHome }
        Remove-CarpetasVacias (Split-Path -Parent $ruta) $tope
    }
}

# keys.json: quitar solo lo nuestro
$keysPath = Join-Path $HerdrHome 'keys.json'
$teclasQuitadas = 0
if (@($m['claves']).Count -gt 0 -and (Test-Path -LiteralPath $keysPath)) {
    try {
        $r = Remove-Teclas ([System.IO.File]::ReadAllText($keysPath, $script:Utf8)) @($m['claves'])
        $teclasQuitadas = $r.Quitadas
        if ($r.Vacio -and $m['keysCreado'] -eq $true) { Remove-Item -LiteralPath $keysPath -Force }
        elseif ($r.Quitadas -gt 0) { Write-Bytes $keysPath ($script:Utf8.GetBytes($r.Texto)) }
    }
    catch { Write-Host "AVISO: keys.json no se pudo editar ($($_.Exception.Message)): quita a mano las teclas de keys.herdr-funky-es.json." }
}
elseif ($m['keysCreado'] -eq $true -and (Test-Path -LiteralPath $keysPath)) { Remove-Item -LiteralPath $keysPath -Force }

# paquete de equipo: perfil de modelos de Gentle Shell y la carpeta <Herdr>\equipo (sus skills, reglas y teclas ya se trataron arriba)
if (@($m.Keys) -contains 'equipo' -and $m['equipo'] -is [System.Collections.IDictionary]) {
    $eq = $m['equipo']
    if ($eq['perfil'] -is [System.Collections.IDictionary]) {
        $np = Remove-PerfilGentle $eq['perfil'] ([bool]$Forzar)
        if ($np -gt 0) { Write-Host "OK perfil de modelos del equipo quitado de Gentle Shell ($np)" }
    }
    $eqDir = Join-Path $HerdrHome 'equipo'
    if (Test-Path -LiteralPath $eqDir) { Clear-Carpeta $eqDir; Remove-Item -LiteralPath $eqDir -Force }
    $eqBak = $eqDir + $script:EquipoRespaldoSufijo
    if ([string]$eq['respaldo'] -and (Test-Path -LiteralPath $eqBak)) { Move-Item -LiteralPath $eqBak -Destination $eqDir -Force; Write-Host "Tu carpeta equipo\ original volvio a $eqDir" }
    [void]$m.Remove('equipo')
}

if ($restan.Count -gt 0) {
    # quedan archivos tuyos: el manifiesto conserva solo esas entradas
    $m['archivos'] = @($restan); $m['claves'] = @()
    Save-Manifest $HerdrHome $m
}
elseif (-not $ConservarRespaldo) {
    if (Test-Path -LiteralPath $base) {
        # tus versiones editadas (respaldo\NNNN-editado.bak) son TUYAS: nunca se borran con la carpeta de respaldos
        $editadosDir = Join-Path $HerdrHome 'gentle-herdr-editados'
        $movidos = 0
        foreach ($bak in @(Get-ChildItem -LiteralPath (Join-Path $base 'respaldo') -File -Filter '*-editado.bak' -ErrorAction SilentlyContinue | Sort-Object Name)) {
            $orig = $null
            foreach ($ed in @($m['editados'])) { if ($ed -and ([string]$ed['archivo']).Replace('/', '\') -ieq ('respaldo\' + $bak.Name)) { $orig = [string]$ed['ruta'] } }
            $nombre = if ($orig) { (Split-Path -Leaf $orig) + '.' + $bak.Name } else { $bak.Name }
            New-Carpeta $editadosDir
            $dest = Join-Path $editadosDir $nombre
            $i = 1
            while (Test-Path -LiteralPath $dest) { $i++; $dest = Join-Path $editadosDir ($nombre + ".$i") }
            Move-Item -LiteralPath $bak.FullName -Destination $dest -Force
            $movidos++
            Write-Host ("AVISO: tu version editada de {0} quedo en {1}" -f $(if ($orig) { $orig } else { '(archivo desconocido)' }), $dest)
        }
        if ($movidos -gt 0) { Write-Host "Tus $movidos versiones editadas estan en $editadosDir (desinstalar no las borra)." }
        Remove-Item -LiteralPath $base -Recurse -Force
    }
}
else { Write-Host "Respaldos y manifiesto conservados en $base" }

Write-Host ("LISTO: {0} restaurados, {1} quitados, {2} teclas quitadas, {3} conservados (cambiados por ti)" -f $restaurados, $quitados, $teclasQuitadas, $conservados)
exit 0
