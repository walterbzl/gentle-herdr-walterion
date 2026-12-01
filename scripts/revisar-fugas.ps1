<#
.SYNOPSIS
  Revision de fugas de lo que git va a versionar en este repositorio. Ejecutala antes de cada commit.

.DESCRIPTION
  Windows PowerShell 5.1. Revisa los archivos versionados y los nuevos que git NO ignora (git ls-files -co --exclude-standard), incluida
  la carpeta perfil\, con las MISMAS reglas estrictas que la revision de fugas del exportador (flujo\exportar.ps1 de tu carpeta de
  Herdr): usuario real, rutas de usuario, correos, redes privadas, secretos, contenido de un paquete de equipo y nombres de empresa,
  proyectos y personas. Esos nombres son privados: NO estan en este repositorio; se leen de tu carpeta de Herdr al ejecutar.
  Ademas falla si git versiona algo de local\ (privado).

  -HerdrHome  carpeta de Herdr (por omision $env:HERDR_APP_HOME o <usuario>\.config\herdr-app).
  -Reglas     ruta del exportador con las reglas (por omision <Herdr>\flujo\exportar.ps1).
  Codigos de salida: 0 limpio, 1 fugas, 2 no se pudo revisar (faltan las reglas o git).
#>
[CmdletBinding()]
param(
    [string]$HerdrHome,
    [string]$Reglas
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$repo = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).ProviderPath.TrimEnd('\')

if (-not $HerdrHome) { $HerdrHome = $env:HERDR_APP_HOME }
if (-not $HerdrHome) { $HerdrHome = Join-Path $env:USERPROFILE '.config\herdr-app' }
if (-not $Reglas) { $Reglas = Join-Path $HerdrHome 'flujo\exportar.ps1' }
if (-not (Test-Path -LiteralPath $Reglas -PathType Leaf)) { Write-Host "ERROR: no se encuentran las reglas de la revision ($Reglas). Usa -Reglas <ruta de exportar.ps1>."; exit 2 }

# las reglas (Test-Fugas y sus listas) salen del exportador, sin ejecutar la exportacion
. $Reglas -LibOnly
if (-not (Get-Command Test-Fugas -ErrorAction SilentlyContinue)) { Write-Host "ERROR: $Reglas no define Test-Fugas."; exit 2 }

try { $salida = & git -C $repo -c core.quotepath=false ls-files -z -co --exclude-standard } catch { $salida = $null }
if ($LASTEXITCODE -ne 0 -or $null -eq $salida) { Write-Host "ERROR: git ls-files fallo en $repo"; exit 2 }
$rutas = @((($salida | ForEach-Object { [string]$_ }) -join "`n").Split([char]0) | Where-Object { $_ -and $_.Trim() } | ForEach-Object { $_.Trim("`n") } | Sort-Object -Unique)

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('revisar-fugas-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$fugas = New-Object System.Collections.ArrayList
$n = 0
try {
    foreach ($r in $rutas) {
        if ($r -match '^local/') { [void]$fugas.Add("${r}: local/ es privado y nunca se versiona") }
        $src = Join-Path $repo $r.Replace('/', '\')
        if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { continue }   # borrado en la copia de trabajo
        $dst = Join-Path $tmp $r.Replace('/', '\')
        $dir = Split-Path -Parent $dst
        if (-not (Test-Path -LiteralPath $dir)) { [void](New-Item -ItemType Directory -Path $dir -Force) }
        Copy-Item -LiteralPath $src -Destination $dst -Force
        $n++
    }
    if ($n -gt 0) { foreach ($l in (Test-Fugas $tmp)) { [void]$fugas.Add($l) } }
}
finally {
    if ((Test-Path -LiteralPath $tmp) -and $tmp.StartsWith([System.IO.Path]::GetTempPath())) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

if ($fugas.Count -gt 0) {
    Write-Host "REVISION DE FUGAS: $n archivos, $($fugas.Count) coincidencia(s). NO hagas commit hasta corregirlas:"
    foreach ($l in $fugas) { Write-Host "FUGA $l" }
    exit 1
}
Write-Host "REVISION DE FUGAS limpia: $n archivos, 0 coincidencias"
exit 0
