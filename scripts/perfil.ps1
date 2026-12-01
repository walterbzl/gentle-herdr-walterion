# Perfil personal, publico y generico (instalar.ps1 -Perfil <carpeta|.zip>). Se carga con ". scripts\perfil.ps1" DESPUES de instalar el producto.
# Formato del perfil: docs\PERFIL.md. Este archivo no contiene datos personales: todo lo personal viaja en el perfil, que NO se publica.
# Usa las funciones de instalar.ps1 (Install-Bytes, Install-File, Add-Teclas, Set-JsonClave, Write-Info) y de scripts\comun.ps1.
# Un perfil trae rutas como variables (%USERPROFILE%, {{PROYECTOS}}, {{HERDR_HOME}}, {{HOME}}) o, en el formato antiguo, un perfil.json con
# origen/traducciones. Las notas (data\notas) NUNCA se aplican: son de cada equipo.

# Nunca se aplican desde un perfil, aunque vengan en el: secretos, sesiones y estado de Herdr.
$script:PerfilBloqueado = '(^|[\\/])(\.env[^\\/]*|auth\.json|shared\.json|[^\\/]*\.pem|[^\\/]*\.key|id_rsa[^\\/]*|telemetry[^\\/]*|tabs\.json|window[s]?\.json|view\.json)$'
$script:PerfilTmp = $null
$script:PerfilVars = @{}
# Los comandos que un perfil puede pedir ejecutar (solo con -InstalarTerceros) y la forma que deben tener sus argumentos.
$script:TercerosExe = @('npx', 'claude', 'git')
$script:TercerosArg = '^[A-Za-z0-9@/_.:#=+~,-]+$'

function Expand-Variables {
    # Cambia %USERPROFILE%, {{HOME}}, {{HERDR_HOME}} y {{PROYECTOS}} por las rutas de ESTE equipo (sin distinguir mayusculas).
    param([string]$Texto)
    foreach ($k in @($script:PerfilVars.Keys)) {
        $v = [string]$script:PerfilVars[$k]
        $Texto = [regex]::Replace($Texto, [regex]::Escape($k), { param($m) $v }, 'IgnoreCase')
    }
    return $Texto
}

function Convert-Ruta {
    # Cambia, dentro de un texto, cada ruta que empieza por un "de" de $Pares por su "a" (sin distinguir mayusculas ni el tipo de barra).
    param([string]$Texto, $Pares)
    foreach ($p in $Pares) {
        if (-not $p.de) { continue }
        $pat = ([regex]::Escape($p.de.Replace('/', '\'))).Replace('\\', '[\\/]') + '(?![A-Za-z0-9_.\-])'
        $a = [string]$p.a
        $Texto = [regex]::Replace($Texto, $pat, { param($m) if ($m.Value.Contains('/') -and -not $m.Value.Contains('\')) { $a.Replace('\', '/') } else { $a.Replace('/', '\') } }, 'IgnoreCase')
    }
    return $Texto
}

function Get-ParesPerfil {
    # perfil.json -> lista ordenada (de mas larga a mas corta) de @{ de; a } con los tokens {HOME} {HERDR_HOME} {PROYECTOS} resueltos.
    param($PerfilJson, [string]$HerdrHome, [string]$UserHome, [string]$RaizProyectos)
    $proy = if ($RaizProyectos) { $RaizProyectos } else { $UserHome }
    $tok = { param([string]$s) $s.Replace('{HOME}', $UserHome).Replace('{HERDR_HOME}', $HerdrHome).Replace('{PROYECTOS}', $proy) }
    $pares = New-Object System.Collections.ArrayList
    if ($PerfilJson -and $PerfilJson.ContainsKey('traducciones')) {
        foreach ($t in @($PerfilJson['traducciones'])) { if ($t['de'] -and $t['a']) { [void]$pares.Add(@{ de = [string]$t['de']; a = (& $tok ([string]$t['a'])) }) } }
    }
    $o = if ($PerfilJson -and $PerfilJson.ContainsKey('origen')) { $PerfilJson['origen'] } else { $null }
    if ($o) {
        if ($o['herdrHome']) { [void]$pares.Add(@{ de = [string]$o['herdrHome']; a = $HerdrHome }) }
        if ($o['proyectos'] -and $RaizProyectos) { [void]$pares.Add(@{ de = [string]$o['proyectos']; a = $RaizProyectos }) }
        if ($o['home']) { [void]$pares.Add(@{ de = [string]$o['home']; a = $UserHome }) }
    }
    return , @($pares | Sort-Object { $_.de.Length } -Descending)
}

function Test-Bloqueado { param([string]$Rel) return ($Rel -match $script:PerfilBloqueado) }

function Install-PerfilJson {
    # Mezcla un JSON del perfil (con rutas traducidas) sobre el que ya hay en $Dest (o lo crea).
    param([string]$Dest, [string]$OverPath, $Pares)
    $over = Read-JsonDict ([System.IO.File]::ReadAllText($OverPath, $script:Utf8))
    $over = Convert-Cadenas $over { param($s) Convert-Ruta (Expand-Variables $s) $Pares }
    if (Test-Path -LiteralPath $Dest) { $base = Read-JsonDict ([System.IO.File]::ReadAllText($Dest, $script:Utf8)) }
    else { $base = New-Object 'System.Collections.Generic.Dictionary[string,object]' }
    Merge-JsonDict $base $over
    [void](Install-Bytes -Dest $Dest -Bytes ($script:Utf8.GetBytes((ConvertTo-JsonPretty $base) + "`n")) -Origen 'perfil')
}

function Install-TemaGentleShell {
    # Solo la clave theme de Gentle Shell: nunca modelos, proveedores ni credenciales. Si ya hay settings.json se cambia esa linea y se conserva el resto.
    param([string]$OverPath, [string]$UserHome)
    $ov = Read-JsonDict ([System.IO.File]::ReadAllText($OverPath, $script:Utf8))
    $tema = if ($ov -is [System.Collections.IDictionary] -and @($ov.Keys) -contains 'theme') { [string]$ov['theme'] } else { '' }
    if ($tema -notmatch '^[A-Za-z0-9._ -]+$') { Write-Info 'AVISO: gentle-shell\settings.json no trae un tema valido; se omite.'; return $false }
    $dest = Join-Path $UserHome '.gentle-shell\agent\settings.json'
    if (Test-Path -LiteralPath $dest) { $nuevo = Set-JsonClave ([System.IO.File]::ReadAllText($dest, $script:Utf8).TrimStart([char]0xFEFF)) 'theme' $tema }
    else { $nuevo = "{`n  `"theme`": $(ConvertTo-JsonString $tema)`n}`n" }
    [void](Install-Bytes -Dest $dest -Bytes ($script:Utf8.GetBytes($nuevo)) -Origen 'perfil')
    return $true
}

function Get-JsonVal {
    # Valor de una clave de un diccionario JSON ($null si falta: el indexador de Dictionary lanzaria).
    param($D, [string]$K)
    if ($D -is [System.Collections.IDictionary] -and (@($D.Keys) -contains $K)) { return $D[$K] }
    return $null
}

function Test-SkillInstalada {
    param([string]$Nombre, [string]$UserHome)
    foreach ($d in '.claude\skills', '.agents\skills') { if (Test-Path -LiteralPath (Join-Path $UserHome "$d\$Nombre\SKILL.md")) { return $true } }
    return $false
}

function Invoke-Terceros {
    # Lista las skills y plugins de otros autores que el perfil NO trae (solo su origen) y, con -Instalar, ejecuta sus comandos de instalacion.
    param([string]$Archivo, [string]$UserHome, [switch]$Instalar)
    $j = Read-JsonDict ([System.IO.File]::ReadAllText($Archivo, $script:Utf8))
    $els = @(Get-JsonVal $j 'elementos')
    Write-Info "SKILLS DE TERCEROS ($($els.Count)): su contenido no viaja en el perfil; reinstalalas con estas pistas (o con -InstalarTerceros)"
    $cmds = New-Object System.Collections.ArrayList
    foreach ($e in $els) {
        $nombre = [string](Get-JsonVal $e 'nombre'); $tipo = [string](Get-JsonVal $e 'tipo')
        if (-not $nombre) { continue }
        $ya = ($tipo -eq 'skill' -and (Test-SkillInstalada $nombre $UserHome))
        $inst = Get-JsonVal $e 'instalar'
        $pista = if (Get-JsonVal $inst 'pista') { [string](Get-JsonVal $inst 'pista') } else { 'manual' }
        Write-Info ("  {0,-6} {1}: {2}{3}" -f $tipo, $nombre, $pista, $(if ($ya) { '  [ya instalada]' } else { '' }))
        if ($ya -or -not (Get-JsonVal $inst 'comandos')) { continue }
        foreach ($c in @(Get-JsonVal $inst 'comandos')) { [void]$cmds.Add(@($c | ForEach-Object { [string]$_ })) }
    }
    if (-not $Instalar) {
        if ($cmds.Count -gt 0) { Write-Info "Para instalarlas ahora: .\instalar.ps1 -Perfil <perfil> -InstalarTerceros ($($cmds.Count) comandos con npx / claude)" }
        return
    }
    Write-Info "INSTALANDO TERCEROS: $($cmds.Count) comandos"
    $hechos = @{}
    $ok = 0; $fallos = 0
    foreach ($c in $cmds) {
        $linea = $c -join ' '
        if ($hechos.ContainsKey($linea)) { continue }
        $hechos[$linea] = $true
        $exe = $c[0]
        $args_ = @($c | Select-Object -Skip 1)
        $bad = @($args_ | Where-Object { $_ -notmatch $script:TercerosArg })
        if ($script:TercerosExe -notcontains $exe -or $bad.Count -gt 0) { Write-Info "AVISO: comando rechazado (solo npx, claude y git con argumentos simples): $linea"; $fallos++; continue }
        if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { Write-Info "AVISO: no se encontro '$exe' en este equipo; instala eso a mano: $linea"; $fallos++; continue }
        Write-Info "  > $linea"
        try {
            $out = & $exe @args_ 2>&1 | ForEach-Object { [string]$_ }
            $code = $LASTEXITCODE
        }
        catch { $out = @($_.Exception.Message); $code = 1 }
        if ($code -eq 0) { $ok++ } else { $fallos++; Write-Info "AVISO: '$linea' termino con codigo $code; sigue con el resto."; foreach ($o in @($out | Select-Object -First 3)) { Write-Info "    $o" } }
    }
    Write-Info "TERCEROS: $ok comandos bien, $fallos con aviso"
}

function Assert-ZipSeguro {
    # Zip-slip: un .zip con entradas ..\ o con ruta absoluta escribiria fuera de la carpeta temporal. Se rechaza ANTES de extraer nada.
    param([string]$Zip)
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $z = [System.IO.Compression.ZipFile]::OpenRead($Zip)
    try {
        foreach ($e in $z.Entries) {
            $n = ([string]$e.FullName).Replace('\', '/')
            if ($n.StartsWith('/') -or $n -match '^[A-Za-z]:' -or (@($n.Split('/')) -contains '..')) { throw "el .zip trae una ruta peligrosa ($($e.FullName)): no se extrae nada" }
        }
    }
    finally { $z.Dispose() }
}

function Invoke-Perfil {
    param([string]$Perfil, [string]$HerdrHome, [string]$UserHome, [string]$RaizProyectos, [switch]$EjecutarHooks, [switch]$InstalarTerceros)
    if (-not (Test-Path -LiteralPath $Perfil)) { throw "no existe el perfil $Perfil" }
    $root = $Perfil
    if (Test-Path -LiteralPath $Perfil -PathType Leaf) {
        if ($Perfil -notmatch '\.zip$') { throw 'el perfil debe ser una carpeta o un .zip' }
        Assert-ZipSeguro $Perfil
        $script:PerfilTmp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-perfil-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        Expand-Archive -LiteralPath $Perfil -DestinationPath $script:PerfilTmp -Force
        $root = $script:PerfilTmp
    }
    # un zip suele traer una sola carpeta: se entra en ella
    if (-not (Test-Path -LiteralPath (Join-Path $root 'perfil.json'))) {
        $dirs = @(Get-ChildItem -LiteralPath $root -Directory)
        if ($dirs.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $dirs[0].FullName 'perfil.json'))) { $root = $dirs[0].FullName }
    }
    $root = (Resolve-Path -LiteralPath $root).ProviderPath.TrimEnd('\')
    $pj = $null
    $pjPath = Join-Path $root 'perfil.json'
    if (Test-Path -LiteralPath $pjPath) { $pj = Read-JsonDict ([System.IO.File]::ReadAllText($pjPath, $script:Utf8)) }
    $nombre = if ($pj -and $pj['nombre']) { [string]$pj['nombre'] } else { (Split-Path -Leaf $root) }
    Write-Info "PERFIL «$nombre»: aplicando sobre la instalacion"
    $pares = Get-ParesPerfil $pj $HerdrHome $UserHome $RaizProyectos
    $proy = if ($RaizProyectos) { $RaizProyectos } else { Join-Path $UserHome 'Proyectos' }
    $script:PerfilVars = [ordered]@{ '%USERPROFILE%' = $UserHome; '{{HOME}}' = $UserHome; '{{HERDR_HOME}}' = $HerdrHome; '{{PROYECTOS}}' = $proy }
    foreach ($k in @($script:PerfilVars.Keys | Where-Object { $_ -ne '{{HOME}}' })) { Write-Info "  variable: $k -> $($script:PerfilVars[$k])" }
    foreach ($p in $pares) { Write-Info "  traduccion: $($p.de) -> $($p.a)" }
    $n = 0
    $omitidos = 0

    $aplicar = {
        param([string]$rel)
        if (Test-Bloqueado $rel) { Write-Info "AVISO: el perfil trae $rel y es un secreto o estado de Herdr: se omite."; $script:omitidosPerfil++; return $false }
        return $true
    }
    $script:omitidosPerfil = 0

    # flujo.json / skills.json: mezcla por claves, con rutas traducidas
    foreach ($j in 'flujo/flujo.json', 'flujo/skills.json') {
        $src = Join-Path $root $j.Replace('/', '\')
        if (Test-Path -LiteralPath $src) { Install-PerfilJson -Dest (Join-Path $HerdrHome $j.Replace('/', '\')) -OverPath $src -Pares $pares; $n++ }
    }
    # ajustes de Herdr (apariencia, fuentes, zoom...): mezcla clave a clave
    $st = Join-Path $root 'settings.json'
    if (Test-Path -LiteralPath $st) { Install-PerfilJson -Dest (Join-Path $HerdrHome 'settings.json') -OverPath $st -Pares $pares; $n++ }

    # carpetas de archivos: (origen en el perfil, destino, solo-si-falta)
    $mapas = @(
        @{ De = 'flujo\reglas'; A = (Join-Path $HerdrHome 'flujo\reglas'); Falta = $false; Filtro = '*' },
        @{ De = 'flujo\proyecto'; A = (Join-Path $HerdrHome 'flujo\proyecto'); Falta = $false; Filtro = '*.json' },
        @{ De = 'themes'; A = (Join-Path $HerdrHome 'themes'); Falta = $false; Filtro = '*.json' },
        @{ De = 'gentle-shell\themes'; A = (Join-Path $UserHome '.gentle-shell\agent\themes'); Falta = $false; Filtro = '*.json' },
        @{ De = 'skills\claude'; A = (Join-Path $UserHome '.claude\skills'); Falta = $false; Filtro = '*' },
        @{ De = 'skills\agents'; A = (Join-Path $UserHome '.agents\skills'); Falta = $false; Filtro = '*' }
    )
    foreach ($m in $mapas) {
        $dir = Join-Path $root $m.De
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
        $base = (Resolve-Path -LiteralPath $dir).ProviderPath.TrimEnd('\')
        foreach ($f in (Get-ChildItem -LiteralPath $base -Recurse -File -Force -Filter $m.Filtro | Sort-Object FullName)) {
            $rel = $f.FullName.Substring($base.Length + 1)
            if (-not (& $aplicar $rel)) { continue }
            if ($f.Name -match '\.bak(-|$)') { continue }
            $dest = Join-Path $m.A $rel
            if ($m.Falta -and (Test-Path -LiteralPath $dest)) { $script:Cont.conservados++; continue }   # tus notas nunca se pisan
            [void](Install-File -Src $f.FullName -Dest $dest -Origen 'perfil')
            $n++
        }
    }
    # tema de Gentle Shell (solo la clave theme)
    $gs = Join-Path $root 'gentle-shell\settings.json'
    if (Test-Path -LiteralPath $gs) { if (Install-TemaGentleShell -OverPath $gs -UserHome $UserHome) { $n++ } }
    # skills del perfil: perfil\skills\<nombre>\ va a ~\.claude\skills y a ~\.agents\skills
    $sk = Join-Path $root 'skills'
    $nSkills = 0
    if (Test-Path -LiteralPath $sk -PathType Container) {
        foreach ($d in (Get-ChildItem -LiteralPath $sk -Directory | Where-Object { @('claude', 'agents') -notcontains $_.Name } | Sort-Object Name)) {
            $dBase = (Resolve-Path -LiteralPath $d.FullName).ProviderPath.TrimEnd('\')
            foreach ($f in (Get-ChildItem -LiteralPath $dBase -Recurse -File -Force | Sort-Object FullName)) {
                $rel = $d.Name + '\' + $f.FullName.Substring($dBase.Length + 1)
                if (-not (& $aplicar $rel)) { continue }
                if ($f.Name -match '\.bak(-|$)') { continue }
                foreach ($dst in '.claude\skills', '.agents\skills') { [void](Install-File -Src $f.FullName -Dest (Join-Path $UserHome (Join-Path $dst $rel)) -Origen 'perfil') }
                $n++
            }
            $nSkills++
        }
        if ($nSkills -gt 0) { Write-Info "OK skills del perfil: $nSkills en ~\.claude\skills y ~\.agents\skills" }
    }
    # las notas son personales de cada equipo: jamas se aplican
    if (Test-Path -LiteralPath (Join-Path $root 'data\notas')) { Write-Info 'AVISO: el perfil trae data\notas y se ignora: las notas son de cada equipo y nunca se aplican.' }
    # teclas extra del perfil
    $kx = Join-Path $root 'keys.extra.json'
    if (Test-Path -LiteralPath $kx) { Add-Teclas (Read-JsonDict ([System.IO.File]::ReadAllText($kx, $script:Utf8))) 'perfil'; $n++ }

    Write-Info "OK perfil: $n elementos aplicados ($($script:omitidosPerfil) omitidos por seguridad)"
    # rutas del flujo que aun no existen en este equipo
    $fjPath = Join-Path $HerdrHome 'flujo\flujo.json'
    if (Test-Path -LiteralPath $fjPath) {
        try {
            $fj = Read-JsonDict ([System.IO.File]::ReadAllText($fjPath, $script:Utf8))
            foreach ($k in 'reglasDir', 'okfRoot') {
                if (@($fj.Keys) -contains $k -and $fj[$k] -is [string] -and $fj[$k] -and -not (Test-Path -LiteralPath $fj[$k])) { Write-Info "AVISO: flujo.json $k = $($fj[$k]) todavia no existe en este equipo (clona o copia esa carpeta)." }
            }
        }
        catch { }
    }
    # skills y plugins de otros autores: lista (y reinstalacion opcional)
    $terc = Join-Path $root 'skills-terceros.json'
    if (Test-Path -LiteralPath $terc) { Invoke-Terceros -Archivo $terc -UserHome $UserHome -Instalar:$InstalarTerceros }
    # gancho opcional
    $hook = Join-Path $root 'hooks\post-instalar.ps1'
    if (Test-Path -LiteralPath $hook) {
        if ($EjecutarHooks) {
            Write-Info 'PERFIL: ejecutando hooks\post-instalar.ps1'
            & powershell -NoProfile -ExecutionPolicy Bypass -File $hook -HerdrHome $HerdrHome -UserHome $UserHome -RaizProyectos $RaizProyectos
            if ($LASTEXITCODE -ne 0) { Write-Info "AVISO: el hook termino con codigo $LASTEXITCODE" }
        }
        else { Write-Info 'AVISO: el perfil trae hooks\post-instalar.ps1; no se ejecuta sin -EjecutarHooks (revisalo antes).' }
    }
}
