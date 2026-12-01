# (gentle-unico T48, S22) Fuente JetBrains Mono por usuario y lanzador gentle-shell de WindowsApps con PI_OFFLINE.
# Lo cargan instalar.ps1 (usa sus Install-File / Install-Bytes / Write-Info) y desinstalar.ps1 (Remove-FuentesRegistradas).
# Windows PowerShell 5.1. La fuente es SIL OFL 1.1 (JetBrains); no viaja en este repositorio: sale de -FuenteOrigen o de su release oficial.

$script:FuenteUrl = 'https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip'
$script:FuentesRegUsuario = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\Fonts'

function Get-ClaveFuentes {
    # Clave de registro de las fuentes del usuario. GENTLE_HERDR_FUENTES_REG (solo pruebas) la cambia por una clave temporal.
    if ($env:GENTLE_HERDR_FUENTES_REG) { return $env:GENTLE_HERDR_FUENTES_REG }
    return $script:FuentesRegUsuario
}

function Get-NombreFuente {
    # JetBrainsMono-BoldItalic.ttf -> 'JetBrains Mono Bold Italic (TrueType)' (el nombre que Windows muestra en el registro).
    param([string]$Archivo)
    $estilo = [System.IO.Path]::GetFileNameWithoutExtension($Archivo) -replace '^JetBrainsMono-', ''
    $estilo = $estilo -creplace '(?<=[a-z])(?=Italic$)', ' '
    return "JetBrains Mono $estilo (TrueType)"
}

function Test-ValoresFuente {
    # $true si la clave tiene un valor 'JetBrains Mono*' cuyo archivo existe (ruta completa o nombre dentro de $DirSistema).
    param([string]$Clave, [string]$DirSistema)
    if (-not (Test-Path -LiteralPath $Clave)) { return $false }
    $p = Get-ItemProperty -LiteralPath $Clave -ErrorAction SilentlyContinue
    if (-not $p) { return $false }
    foreach ($prop in $p.PSObject.Properties) {
        if ($prop.Name -notlike 'JetBrains Mono*') { continue }
        $ruta = [string]$prop.Value
        if (-not $ruta) { continue }
        if (-not [System.IO.Path]::IsPathRooted($ruta) -and $DirSistema) { $ruta = Join-Path $DirSistema $ruta }
        if (Test-Path -LiteralPath $ruta -PathType Leaf) { return $true }
    }
    return $false
}

function Test-FuenteInstalada {
    # JetBrains Mono ya esta: registrada para tu usuario o para todo el equipo (HKLM o %WINDIR%\Fonts). Solo lectura.
    $winFonts = if ($env:WINDIR) { Join-Path $env:WINDIR 'Fonts' } else { $null }
    if (Test-ValoresFuente (Get-ClaveFuentes) $winFonts) { return $true }
    if ($env:GENTLE_HERDR_FUENTES_REG) { return $false }   # pruebas: solo la clave temporal
    if (Test-ValoresFuente 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts' $winFonts) { return $true }
    if ($winFonts -and @(Get-ChildItem -LiteralPath $winFonts -Filter 'JetBrainsMono-*.ttf' -ErrorAction SilentlyContinue).Count -gt 0) { return $true }
    return $false
}

function Get-ArchivosFuente {
    # Los JetBrainsMono-*.ttf estaticos de una carpeta (los de fonts\ttf primero; sin la variante NL ni las variables), uno por nombre.
    param([string]$Dir)
    $vistos = @{}
    $lista = New-Object System.Collections.ArrayList
    $todos = @(Get-ChildItem -LiteralPath $Dir -Recurse -File -Filter 'JetBrainsMono-*.ttf' -ErrorAction SilentlyContinue | Sort-Object @{ Expression = { if ($_.FullName -match '\\fonts\\ttf\\') { 0 } else { 1 } } }, FullName)
    foreach ($f in $todos) {
        if ($f.Name -match '\[') { continue }
        $k = $f.Name.ToLowerInvariant()
        if ($vistos.ContainsKey($k)) { continue }
        $vistos[$k] = $true
        [void]$lista.Add($f)
    }
    return , $lista
}

function Register-FuenteSesion {
    # Avisa a Windows de la fuente nueva en esta sesion (sin esto aparece al volver a iniciar sesion). Nunca en pruebas; un fallo solo avisa.
    param([string]$Ruta)
    if ($env:GENTLE_HERDR_FUENTES_REG) { return }
    try {
        if (-not ('GentleHerdr.Fuentes' -as [type])) {
            Add-Type -Namespace GentleHerdr -Name Fuentes -MemberDefinition '[DllImport("gdi32.dll", CharSet = CharSet.Unicode)] public static extern int AddFontResource(string f);'
        }
        [void][GentleHerdr.Fuentes]::AddFontResource($Ruta)
    }
    catch { Write-Info "AVISO: la fuente se vera tras reiniciar Herdr o volver a iniciar sesion ($($_.Exception.Message))." }
}

function Install-FuenteJetBrains {
    # Copia JetBrainsMono-*.ttf a <LocalAppData>\Microsoft\Windows\Fonts (manifiesto, origen 'fuente', solo si falta) y la registra en HKCU.
    # $Origen: carpeta o .zip; vacio = descarga el .zip oficial a una carpeta temporal. Devuelve cuantos archivos registro.
    param([string]$LocalAppData, [string]$Origen)
    $tmp = $null
    try {
        if (-not $Origen) {
            $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-fuente-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
            New-Carpeta $tmp
            $zip = Join-Path $tmp 'JetBrainsMono.zip'
            Write-Info "Descargando JetBrains Mono ($script:FuenteUrl)..."
            try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
            Invoke-WebRequest -Uri $script:FuenteUrl -OutFile $zip -UseBasicParsing
            $Origen = $zip
        }
        if (-not (Test-Path -LiteralPath $Origen)) { throw "no existe $Origen" }
        $dir = $Origen
        if ((Test-Path -LiteralPath $Origen -PathType Leaf) -and $Origen -match '\.zip$') {
            if (-not $tmp) { $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-fuente-' + [guid]::NewGuid().ToString('N').Substring(0, 8)); New-Carpeta $tmp }
            $dir = Join-Path $tmp 'x'
            Expand-Archive -LiteralPath $Origen -DestinationPath $dir -Force
        }
        $archivos = Get-ArchivosFuente $dir
        if ($archivos.Count -eq 0) { throw "no hay archivos JetBrainsMono-*.ttf en $Origen" }
        $destDir = Join-Path $LocalAppData 'Microsoft\Windows\Fonts'
        $clave = Get-ClaveFuentes
        if (-not (Test-Path -LiteralPath $clave)) { [void](New-Item -Path $clave -Force) }
        $n = 0
        foreach ($f in $archivos) {
            $dest = Join-Path $destDir $f.Name
            [void](Install-File -Src $f.FullName -Dest $dest -Origen 'fuente' -SoloSiFalta)
            $nombre = Get-NombreFuente $f.Name
            $actual = (Get-ItemProperty -LiteralPath $clave -Name $nombre -ErrorAction SilentlyContinue).$nombre
            if ([string]$actual -ne $dest) {
                [void](New-ItemProperty -LiteralPath $clave -Name $nombre -Value $dest -PropertyType String -Force)
                if (-not ($script:Fuentes | Where-Object { [string]$_['nombre'] -ceq $nombre -and [string]$_['clave'] -ceq $clave })) {
                    [void]$script:Fuentes.Add([ordered]@{ nombre = $nombre; ruta = $dest; clave = $clave })
                }
                Register-FuenteSesion $dest
            }
            $n++
        }
        return $n
    }
    finally {
        if ($tmp -and (Test-Path -LiteralPath $tmp) -and $tmp.StartsWith([System.IO.Path]::GetTempPath())) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

function Remove-FuentesRegistradas {
    # desinstalar.ps1: quita los valores de registro que puso el instalador si siguen apuntando a su archivo. Devuelve cuantos quito.
    param($Fuentes)
    $n = 0
    foreach ($e in @($Fuentes)) {
        if (-not $e) { continue }
        $clave = [string]$e['clave']; $nombre = [string]$e['nombre']
        if (-not $clave -or -not $nombre -or -not (Test-Path -LiteralPath $clave)) { continue }
        $actual = (Get-ItemProperty -LiteralPath $clave -Name $nombre -ErrorAction SilentlyContinue).$nombre
        if ([string]$actual -eq [string]$e['ruta']) { Remove-ItemProperty -LiteralPath $clave -Name $nombre -ErrorAction SilentlyContinue; $n++ }
    }
    return $n
}

function Get-TextoLanzador {
    # El gentle-shell.cmd de WindowsApps: abre el Gentle Shell empaquetado (version actual y tu configuracion) y, si no lo defines tu,
    # pone PI_OFFLINE=1 (sin los chequeos de red al arrancar: unos 14 s menos).
    $l = @(
        '@echo off',
        'rem gentle-herdr-walterion: lanzador de Gentle Shell (instalar.ps1 -Lanzador; desinstalar.ps1 devuelve el anterior).',
        'rem PI_OFFLINE=1 omite los chequeos de red al iniciar (npm view, version, catalogo de modelos). Define PI_OFFLINE=0 para tenerlos.',
        'if not defined PI_OFFLINE set "PI_OFFLINE=1"',
        'call "%LOCALAPPDATA%\gentle-shell\bin\gentle-shell.cmd" %*'
    )
    return (($l -join "`r`n") + "`r`n")
}

function Install-Lanzador {
    # Escribe <LocalAppData>\Microsoft\WindowsApps\gentle-shell.cmd (respaldo del que hubiera; origen 'lanzador') si existe el Gentle Shell empaquetado.
    param([string]$LocalAppData)
    $bin = Join-Path $LocalAppData 'gentle-shell\bin\gentle-shell.cmd'
    if (-not (Test-Path -LiteralPath $bin -PathType Leaf)) { Write-Info "AVISO: no existe $bin (Gentle Shell empaquetado): no se escribe el lanzador."; return $false }
    $dest = Join-Path $LocalAppData 'Microsoft\WindowsApps\gentle-shell.cmd'
    [void](Install-Bytes -Dest $dest -Bytes ([System.Text.Encoding]::ASCII.GetBytes((Get-TextoLanzador))) -Origen 'lanzador')
    Write-Info "OK lanzador gentle-shell en $dest (abre gentle-shell\bin; PI_OFFLINE=1 si no lo defines)"
    return $true
}
