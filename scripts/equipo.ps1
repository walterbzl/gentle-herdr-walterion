# Paquete de equipo (instalar.ps1 -Equipo / -ActualizarEquipo, desinstalar.ps1). Se carga con ". scripts\equipo.ps1" DESPUES de scripts\comun.ps1.
# Formato del paquete y guia: docs\EQUIPO.md y equipo-plantilla\. Este archivo no contiene datos de ninguna empresa: todo lo privado viaja en el
# paquete (un repositorio o carpeta PRIVADA del equipo), que NO se publica.
# Usa las funciones de instalar.ps1 (Install-File, Add-Teclas, Remove-Obsoletos, Save-Estado, Write-Info) y de scripts\comun.ps1.
# Nada de credenciales: un git clone usa las que ya tienes (gestor de credenciales, ssh); el instalador no las pide, no las guarda y rechaza una URL que las lleve.

$script:EquipoSkillNombre = '^[A-Za-z0-9][A-Za-z0-9._-]*$'
# Nunca se instalan desde un paquete, aunque vengan: secretos, claves, estado de Herdr y la carpeta .git.
$script:EquipoBloqueado = '(^|[\\/])(\.git|\.env[^\\/]*|auth\.json|shared\.json|[^\\/]*\.pem|[^\\/]*\.key|id_rsa[^\\/]*|tabs\.json)([\\/]|$)'
$script:EquipoRespaldoSufijo = '.bak-before-gu7'

function Test-EsUrlGit {
    # URL de git (https, ssh, git o la forma scp user@host:ruta) que no sea una carpeta que existe.
    param([string]$S)
    if (Test-Path -LiteralPath $S -ErrorAction SilentlyContinue) { return $false }
    return ($S -match '^(https?|ssh|git)://\S+$' -or $S -match '^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:\S+$')
}

function Get-MotivoUrlConCredenciales {
    # $null si la URL no lleva secretos; si los lleva, el motivo (para el mensaje de error).
    # Se admite solo el usuario (https://usuario@host/..., la forma de Azure DevOps, y ssh://git@host/...). No se admite: usuario:clave@, un token como
    # "usuario" (ghp_..., glpat-..., github_pat_...) ni tokens o firmas en la consulta o el fragmento (?token=, access_token, private_token, sig=...).
    param([string]$S)
    $m = [regex]::Match($S, '^[A-Za-z][A-Za-z0-9+.-]*://(?<auth>[^/?#]*)(?<resto>.*)$')
    if (-not $m.Success) { return $null }   # forma scp (git@host:ruta): no puede llevar clave
    $auth = $m.Groups['auth'].Value
    $at = $auth.LastIndexOf('@')
    if ($at -ge 0) {
        $user = $auth.Substring(0, $at)
        if ($user.Contains(':')) { return 'la URL lleva credenciales (usuario:clave@host)' }
        if ($user -match '^(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{10,}|xox[bp]-[A-Za-z0-9-]{8,}|[A-Za-z0-9_-]{40,})$') { return 'el usuario de la URL parece un token: son credenciales' }
    }
    $resto = $m.Groups['resto'].Value
    $q = $resto.IndexOfAny([char[]]@('?', '#'))
    if ($q -ge 0 -and $resto.Substring($q) -match '(?i)[?&#;](access_token|private_token|auth_token|oauth_token|token|auth|api_key|apikey|key|secret|password|passwd|pwd|sig|signature|sas)=') { return 'la URL lleva credenciales en la consulta o el fragmento (token, clave o firma)' }
    return $null
}

function Test-UrlConCredenciales {
    param([string]$S)
    return ($null -ne (Get-MotivoUrlConCredenciales $S))
}

function Invoke-Git {
    # Ejecuta git con tus credenciales de siempre. Con -SinPreguntas nunca se queda esperando una clave.
    param([string[]]$Argumentos, [bool]$SinPreguntas)
    $g = Get-Command git -ErrorAction SilentlyContinue
    if (-not $g) { throw 'no se encontro git: instalalo (https://git-scm.com) para usar la URL de un repositorio.' }
    $ErrorActionPreference = 'Continue'
    $antes = $env:GIT_TERMINAL_PROMPT
    if ($SinPreguntas) { $env:GIT_TERMINAL_PROMPT = '0' }
    try {
        $out = & $g.Source @Argumentos 2>&1 | ForEach-Object { [string]$_ }
        $code = $LASTEXITCODE
    }
    finally { $env:GIT_TERMINAL_PROMPT = $antes }
    if ($code -ne 0) {
        $det = (@($out | Select-Object -First 3) -join ' | ')
        throw "git $($Argumentos -join ' ') fallo (codigo $code): $det"
    }
}

function Read-JsonEquipo {
    param([string]$Ruta, [string]$Etiqueta)
    try { $j = Read-JsonDict ([System.IO.File]::ReadAllText($Ruta, $script:Utf8)) }
    catch { throw "$Etiqueta no es un JSON valido: corrigelo en el paquete." }
    if ($j -isnot [System.Collections.IDictionary]) { throw "$Etiqueta debe ser un objeto JSON." }
    return $j
}

function Test-PaqueteEquipo {
    # Valida la carpeta de un paquete SIN tocar nada. Lanza con el motivo; si esta bien devuelve lo que trae.
    param([string]$Raiz)
    $info = @{ Nombre = ''; Version = ''; Skills = @(); Reglas = $null; Perfil = $null; Keys = $null; Avisos = @() }
    $ej = Join-Path $Raiz 'equipo.json'
    if (-not (Test-Path -LiteralPath $ej -PathType Leaf)) { throw "esa carpeta no es un paquete de equipo: falta equipo.json (mira equipo-plantilla\ y docs\EQUIPO.md)." }
    $e = Read-JsonEquipo $ej 'equipo.json'
    $nombre = if (@($e.Keys) -contains 'nombre') { [string]$e['nombre'] } else { '' }
    $ver = if (@($e.Keys) -contains 'version') { [string]$e['version'] } else { '' }
    if (-not $nombre.Trim() -or -not $ver.Trim()) { throw 'equipo.json debe traer "nombre" y "version".' }
    $info.Nombre = $nombre.Trim(); $info.Version = $ver.Trim()

    $rg = Join-Path $Raiz 'reglas\auditor-reglas.json'
    if (Test-Path -LiteralPath $rg -PathType Leaf) {
        if ((Get-Item -LiteralPath $rg).Length -gt 1MB) { throw 'reglas\auditor-reglas.json pesa mas de 1 MB.' }
        $j = Read-JsonEquipo $rg 'reglas\auditor-reglas.json'
        if (@($j.Keys) -notcontains 'reglas' -or $j['reglas'] -isnot [System.Collections.IEnumerable] -or $j['reglas'] -is [string] -or $j['reglas'] -is [System.Collections.IDictionary]) { throw 'reglas\auditor-reglas.json debe traer la lista "reglas".' }
        $info.Reglas = $rg
    }

    $pg = Join-Path $Raiz 'perfil-gentle.json'
    if (Test-Path -LiteralPath $pg -PathType Leaf) {
        $j = Read-JsonEquipo $pg 'perfil-gentle.json'
        if (@($j.Keys) -notcontains 'profiles' -or $j['profiles'] -isnot [System.Collections.IDictionary]) { throw 'perfil-gentle.json debe traer el objeto "profiles" (mismo formato que profiles.json de Gentle Shell).' }
        foreach ($n in @($j['profiles'].Keys)) {
            if ([string]$n -notmatch '^[A-Za-z0-9._ -]+$' -or $j['profiles'][$n] -isnot [System.Collections.IDictionary]) { throw "perfil-gentle.json: el perfil '$n' no es valido (nombre con letras, numeros, espacio, . _ - y un objeto de roles)." }
        }
        $info.Perfil = $j
    }

    $kx = Join-Path $Raiz 'herdr\keys.extra.json'
    if (Test-Path -LiteralPath $kx -PathType Leaf) { $info.Keys = Read-JsonEquipo $kx 'herdr\keys.extra.json' }

    $skills = New-Object System.Collections.ArrayList
    $avisos = New-Object System.Collections.ArrayList
    $sk = Join-Path $Raiz 'skills'
    if (Test-Path -LiteralPath $sk -PathType Container) {
        foreach ($d in (Get-ChildItem -LiteralPath $sk -Directory -Force | Sort-Object Name)) {
            if (-not (Test-Path -LiteralPath (Join-Path $d.FullName 'SKILL.md') -PathType Leaf)) { continue }   # LEEME u otra carpeta: no es una skill
            if ($d.Name -notmatch $script:EquipoSkillNombre -or ($d.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) { [void]$avisos.Add("la skill '$($d.Name)' tiene un nombre no valido (solo letras, numeros, . _ -) y se omite."); continue }
            [void]$skills.Add(@{ Nombre = $d.Name; Dir = $d.FullName })
        }
    }
    $info.Skills = @($skills); $info.Avisos = @($avisos)
    return $info
}

function Resolve-Equipo {
    # ANTES de instalar nada: de donde sale el paquete, que se puede (o no) hacer con la carpeta equipo\ y que el paquete es valido.
    # Con una URL se clona (o se hace git pull) con tus credenciales; con una carpeta se usa tal cual. Lanza si algo falla.
    param([string]$Equipo, [bool]$Actualizar, [string]$HerdrHome, $Previo, [bool]$Forzar, [bool]$SinPreguntas)
    $target = Join-Path $HerdrHome 'equipo'
    $pe = $null
    if ($Previo -is [System.Collections.IDictionary] -and @($Previo.Keys) -contains 'equipo' -and $Previo['equipo'] -is [System.Collections.IDictionary]) { $pe = $Previo['equipo'] }
    $origen = $Equipo
    if (-not $origen) {
        if (-not $pe -or -not [string]$pe['origen']) { throw '-ActualizarEquipo necesita un equipo ya instalado: usa antes instalar.ps1 -Equipo <ruta-o-url-git>.' }
        $origen = [string]$pe['origen']
    }
    $esUrl = Test-EsUrlGit $origen
    if ($esUrl) {
        $motivo = Get-MotivoUrlConCredenciales $origen
        if ($motivo) { throw "$motivo. No se admiten credenciales en la URL: usa solo el usuario (https://usuario@host/...), tu gestor de credenciales de git o una URL ssh." }
        $origen = $origen.TrimEnd('/')
    }
    else {
        if (-not (Test-Path -LiteralPath $origen -PathType Container)) { throw "no existe la carpeta del equipo: $origen" }
        $origen = (Resolve-Path -LiteralPath $origen).ProviderPath.TrimEnd('\')
    }
    $esNuestra = [bool]$pe
    $mismoOrigen = $esNuestra -and ([string]$pe['origen'] -ieq $origen)
    $moverAparte = $false
    if ((Test-Path -LiteralPath $target) -and -not $esNuestra) {
        $vacia = (Test-Path -LiteralPath $target -PathType Container) -and @(Get-ChildItem -LiteralPath $target -Force).Count -eq 0
        if (-not $vacia) {
            if (-not $Forzar) { throw "ya existe $target y no lo creo este instalador: usa -Forzar para guardarlo como equipo$($script:EquipoRespaldoSufijo) y seguir." }
            if (Test-Path -LiteralPath ($target + $script:EquipoRespaldoSufijo)) { throw "ya existe $target$($script:EquipoRespaldoSufijo): muevela a mano antes de usar -Forzar." }
            $moverAparte = $true
        }
    }
    $plan = @{ Origen = $origen; EsUrl = $esUrl; Target = $target; Stage = $null; Temp = $null; MoverAparte = $moverAparte; Previo = $pe; Info = $null; Accion = 'nuevo' }
    try {
        if ($esUrl) {
            if ($esNuestra -and $mismoOrigen -and (Test-Path -LiteralPath (Join-Path $target '.git'))) {
                # (T9, S11c) el pull se hace en una COPIA temporal de la copia viva: equipo\ no se toca hasta que el paquete nuevo es valido
                $plan.Temp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-equipo-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
                $copia = Join-Path $plan.Temp 'equipo'
                Write-Info "EQUIPO: git pull en una copia temporal de $target (la copia viva no se toca hasta validar el paquete)"
                New-Carpeta $plan.Temp
                Copy-Item -LiteralPath $target -Destination $copia -Recurse -Force
                Invoke-Git @('-C', $copia, 'pull', '--ff-only') $SinPreguntas
                $plan.Stage = $copia; $plan.Accion = 'actualizar'
            }
            else {
                $plan.Temp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-equipo-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
                Write-Info 'EQUIPO: git clone (con tus credenciales de git; no se guardan)'
                Invoke-Git @('clone', '--quiet', '--', $origen, $plan.Temp) $SinPreguntas
                $plan.Stage = $plan.Temp
                if ($esNuestra) { $plan.Accion = 'reemplazar' }
            }
        }
        else {
            $plan.Stage = $origen
            if ($esNuestra) { $plan.Accion = 'actualizar' }
        }
        $plan.Info = Test-PaqueteEquipo $plan.Stage
    }
    catch {
        Remove-EquipoTemp $plan
        throw
    }
    return $plan
}

function Remove-EquipoTemp {
    param($Plan)
    $t = if ($Plan) { $Plan.Temp } else { $null }
    if ($t -and (Test-Path -LiteralPath $t) -and $t.StartsWith([System.IO.Path]::GetTempPath())) {
        Get-ChildItem -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Attributes = 'Normal' } catch { } }
        Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Clear-Carpeta {
    # Vacia una carpeta (sin quitarla): los archivos de .git son de solo lectura.
    param([string]$Dir)
    foreach ($k in @(Get-ChildItem -LiteralPath $Dir -Force)) {
        Get-ChildItem -LiteralPath $k.FullName -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Attributes = 'Normal' } catch { } }
        try { $k.Attributes = 'Normal' } catch { }
        Remove-Item -LiteralPath $k.FullName -Recurse -Force
    }
}

function Sync-Equipo {
    # Deja una copia del paquete en <Herdr>\equipo (con una URL, el clon entero con su .git; con una carpeta, sin su .git).
    param($Plan, [string]$HerdrHome)
    $target = Join-Path $HerdrHome 'equipo'
    if ($Plan.Target -ne $target) { throw 'ruta de equipo no permitida.' }
    if ($Plan.MoverAparte) { Move-Item -LiteralPath $target -Destination ($target + $script:EquipoRespaldoSufijo) -Force; Write-Info "AVISO: tu carpeta equipo\ quedo en equipo$($script:EquipoRespaldoSufijo)" }
    New-Carpeta $target
    $mismo = ((Resolve-Path -LiteralPath $Plan.Stage).ProviderPath.TrimEnd('\') -ieq (Resolve-Path -LiteralPath $target).ProviderPath.TrimEnd('\'))
    if ($mismo) { return }
    Clear-Carpeta $target
    foreach ($k in @(Get-ChildItem -LiteralPath $Plan.Stage -Force)) {
        if (-not $Plan.EsUrl -and $k.Name -eq '.git') { continue }
        Copy-Item -LiteralPath $k.FullName -Destination $target -Recurse -Force
    }
}

# ------------------------------------------------------------------ perfil de modelos de Gentle Shell

function Get-RutaPerfilesGentle {
    param([string]$UserHome)
    $local = if ($env:LOCALAPPDATA -and ($UserHome.TrimEnd('\', '/') -ieq ([string]$env:USERPROFILE).TrimEnd('\', '/'))) { $env:LOCALAPPDATA } else { Join-Path $UserHome 'AppData\Local' }
    return (Join-Path $local 'gentle-shell\config\gentle-ai\profiles.json')
}

function Sort-Claves {
    # Copia con las claves ordenadas: sirve para comparar dos perfiles sin que importe el orden.
    param($V)
    if ($V -is [System.Collections.IDictionary]) {
        $o = New-Object 'System.Collections.Generic.Dictionary[string,object]'
        $ks = [string[]]@($V.Keys)
        [Array]::Sort($ks, [StringComparer]::Ordinal)
        foreach ($k in $ks) { $o[$k] = Sort-Claves $V[$k] }
        return $o
    }
    if ($V -is [System.Collections.IEnumerable] -and $V -isnot [string]) { return , @(@($V) | ForEach-Object { Sort-Claves $_ }) }
    return $V
}

function Get-HashPerfil {
    param($D)
    return (Get-Sha256 ($script:Utf8.GetBytes((ConvertTo-JsonPretty (Sort-Claves $D)))))
}

function New-RespaldoPerfil {
    # (T9, S11a) copia NUEVA de profiles.json en cada escritura: <archivo>.bak-before-gu7-<yyyyMMddHHmmss> (nunca se reutiliza una anterior).
    param([string]$Ruta)
    $base = $Ruta + $script:EquipoRespaldoSufijo + '-' + (Get-Date).ToString('yyyyMMddHHmmss')
    $bak = $base
    $i = 1
    while (Test-Path -LiteralPath $bak) { $i++; $bak = "$base-$i" }
    Copy-Item -LiteralPath $Ruta -Destination $bak -Force
    return $bak
}

function Merge-PerfilGentle {
    # Mezcla los perfiles de perfil-gentle.json en el profiles.json VIVO de Gentle Shell: nunca toca "active" ni otros perfiles, y un perfil con el
    # mismo nombre que ya es distinto solo se reemplaza con -Forzar. Antes de escribir hace un respaldo NUEVO con marca de hora (<archivo>.bak-before-gu7-<fecha>).
    # Devuelve lo que el manifiesto debe recordar (o $null si no se anadio nada): "respaldo" = el de la primera escritura de esta instalacion (el estado
    # anterior al paquete), "respaldos" = todos.
    param($Perfil, [string]$Ruta, $Previo, [bool]$Forzar)
    $anadidos = New-Object System.Collections.ArrayList
    if ($Previo -is [System.Collections.IDictionary]) { foreach ($a in @($Previo['anadidos'])) { if ($a) { [void]$anadidos.Add($a) } } }
    if (-not (Test-Path -LiteralPath $Ruta -PathType Leaf)) {
        Write-Info "AVISO: no se encontro el perfil de modelos de Gentle Shell ($Ruta): abre Gentle Shell una vez y repite con -ActualizarEquipo para aplicar el perfil del equipo."
        return $Previo
    }
    try { $vivo = Read-JsonDict ([System.IO.File]::ReadAllText($Ruta, $script:Utf8)) }
    catch { Write-Info "AVISO: profiles.json de Gentle Shell no es un JSON valido; no se toca ($($_.Exception.Message))."; return $Previo }
    if ($vivo -isnot [System.Collections.IDictionary] -or @($vivo.Keys) -notcontains 'profiles' -or $vivo['profiles'] -isnot [System.Collections.IDictionary]) {
        Write-Info 'AVISO: profiles.json de Gentle Shell no tiene el formato esperado; no se toca.'
        return $Previo
    }
    $cambios = 0
    foreach ($n in @($Perfil['profiles'].Keys)) {
        $nuevo = $Perfil['profiles'][$n]
        $hNuevo = Get-HashPerfil $nuevo
        $mio = $anadidos | Where-Object { [string]$_['nombre'] -ceq [string]$n } | Select-Object -First 1
        if (@($vivo['profiles'].Keys) -contains $n) {
            $hActual = Get-HashPerfil $vivo['profiles'][$n]
            if ($hActual -eq $hNuevo) { if ($mio) { $mio['hash'] = $hNuevo }; continue }
            if ($mio -and $hActual -eq [string]$mio['hash']) { $vivo['profiles'][$n] = $nuevo; $mio['hash'] = $hNuevo; $cambios++; continue }
            if (-not $Forzar) { Write-Info "AVISO: el perfil «$n» ya existe en Gentle Shell y es distinto del del equipo: no se pisa (usa -Forzar para reemplazarlo; tu profiles.json queda respaldado)."; continue }
            $antes = if ($mio) { $mio['previo'] } else { $vivo['profiles'][$n] }
            $vivo['profiles'][$n] = $nuevo
            if ($mio) { [void]$anadidos.Remove($mio) }
            [void]$anadidos.Add([ordered]@{ nombre = [string]$n; hash = $hNuevo; previo = $antes })
            $cambios++
            continue
        }
        $vivo['profiles'][$n] = $nuevo
        if ($mio) { [void]$anadidos.Remove($mio) }
        [void]$anadidos.Add([ordered]@{ nombre = [string]$n; hash = $hNuevo; previo = $null })
        $cambios++
    }
    if ($cambios -eq 0) { return $Previo }
    $bak = New-RespaldoPerfil $Ruta
    $bytes = $script:Utf8.GetBytes((ConvertTo-JsonPretty $vivo) + "`n")
    Write-Bytes $Ruta $bytes
    Write-Info "OK perfil de modelos: $cambios perfil(es) mezclados en $Ruta (respaldo: $bak)"
    $respaldos = New-Object System.Collections.ArrayList
    if ($Previo -is [System.Collections.IDictionary] -and @($Previo.Keys) -contains 'respaldos') { foreach ($b in @($Previo['respaldos'])) { if ($b) { [void]$respaldos.Add([string]$b) } } }
    [void]$respaldos.Add($bak)
    $conRespaldo = if ($Previo -is [System.Collections.IDictionary] -and [string]$Previo['respaldo'] -and (Test-Path -LiteralPath ([string]$Previo['respaldo']) -PathType Leaf)) { [string]$Previo['respaldo'] } else { $bak }
    return [ordered]@{ ruta = $Ruta; sha256 = (Get-Sha256 $bytes); respaldo = $conRespaldo; respaldos = @($respaldos); anadidos = @($anadidos) }
}

function Remove-PerfilGentle {
    # Deshace Merge-PerfilGentle segun el manifiesto: quita SOLO los perfiles que pusimos (por nombre; los que cambiaste despues se conservan salvo -Forzar) y
    # devuelve el que habia antes si el paquete reemplazo uno tuyo. Nunca restaura un respaldo entero a ciegas (T9, S11a): solo si lo que queda es
    # EQUIVALENTE al respaldo de la instalacion (no cambiaste nada mas) se devuelve ese archivo tal cual, con sus mismos bytes.
    param($Perfil, [bool]$Forzar)
    $ruta = [string]$Perfil['ruta']
    if (-not $ruta -or -not (Test-Path -LiteralPath $ruta -PathType Leaf)) { return 0 }
    try { $vivo = Read-JsonDict ([System.IO.File]::ReadAllText($ruta, $script:Utf8)) } catch { Write-Host "AVISO: profiles.json de Gentle Shell no se pudo leer; quita a mano los perfiles del equipo."; return 0 }
    if ($vivo -isnot [System.Collections.IDictionary] -or $vivo['profiles'] -isnot [System.Collections.IDictionary]) { return 0 }
    $quitados = 0
    foreach ($a in @($Perfil['anadidos'])) {
        $n = [string]$a['nombre']
        if (@($vivo['profiles'].Keys) -notcontains $n) { continue }
        if ((Get-HashPerfil $vivo['profiles'][$n]) -ne [string]$a['hash'] -and -not $Forzar) { Write-Host "AVISO: cambiaste el perfil «$n» despues de instalar: se conserva (usa -Forzar para quitarlo)."; continue }
        if ($a['previo']) { $vivo['profiles'][$n] = $a['previo'] } else { [void]$vivo['profiles'].Remove($n) }
        $quitados++
    }
    if ($quitados -eq 0) { return 0 }
    if (@($vivo.Keys) -contains 'active' -and @($vivo['profiles'].Keys) -notcontains [string]$vivo['active'] -and @($vivo['profiles'].Keys) -contains 'current') { $vivo['active'] = 'current' }
    $bak = [string]$Perfil['respaldo']
    if ($bak -and (Test-Path -LiteralPath $bak -PathType Leaf)) {
        try {
            $orig = Read-JsonDict ([System.IO.File]::ReadAllText($bak, $script:Utf8))
            if ((Get-HashPerfil $orig) -eq (Get-HashPerfil $vivo)) { Copy-Item -LiteralPath $bak -Destination $ruta -Force; return $quitados }
        }
        catch { }
    }
    Write-Bytes $ruta ($script:Utf8.GetBytes((ConvertTo-JsonPretty $vivo) + "`n"))
    return $quitados
}

# ------------------------------------------------------------------ aplicar el paquete

function Get-ArchivosSkill {
    param([string]$Dir)
    $base = (Resolve-Path -LiteralPath $Dir).ProviderPath.TrimEnd('\')
    foreach ($f in (Get-ChildItem -LiteralPath $base -Recurse -File -Force | Sort-Object FullName)) {
        $rel = $f.FullName.Substring($base.Length + 1)
        if ($f.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { continue }
        if ($rel -match $script:EquipoBloqueado -or $f.Name -match '\.bak(-|$)') { Write-Info "AVISO: el paquete trae $rel y es un secreto, estado o copia: se omite."; continue }
        [pscustomobject]@{ Rel = $rel; Ruta = $f.FullName }
    }
}

function Install-Equipo {
    # Aplica un paquete ya validado (Resolve-Equipo): copia en equipo\, skills, reglas de Cumplimiento, perfil de modelos y teclas extra.
    param($Plan, [string]$HerdrHome, [string]$UserHome, [bool]$Forzar)
    $info = $Plan.Info
    Sync-Equipo $Plan $HerdrHome
    $previo = $Plan.Previo
    $script:EquipoInst = [ordered]@{
        origen = $Plan.Origen
        tipo = $(if ($Plan.EsUrl) { 'git' } else { 'copia' })
        nombre = $info.Nombre
        version = $info.Version
        instaladoEn = $(if ($previo -and [string]$previo['instaladoEn']) { [string]$previo['instaladoEn'] } else { (Get-Date).ToString('yyyy-MM-ddTHH:mm:ss') })
        respaldo = $(if ($Plan.MoverAparte) { 'equipo' + $script:EquipoRespaldoSufijo } elseif ($previo) { [string]$previo['respaldo'] } else { '' })
        perfil = $(if ($previo) { $previo['perfil'] } else { $null })
    }
    Save-Estado   # la carpeta equipo\ ya existe: queda anotada antes de seguir
    foreach ($a in $info.Avisos) { Write-Info "AVISO: $a" }

    # skills de la empresa -> ~\.agents\skills (con respaldo y manifiesto, como cualquier archivo que instalamos)
    $nSkills = 0
    foreach ($s in $info.Skills) {
        foreach ($f in (Get-ArchivosSkill $s.Dir)) { [void](Install-File -Src $f.Ruta -Dest (Join-Path $UserHome (Join-Path '.agents\skills' (Join-Path $s.Nombre $f.Rel))) -Origen 'equipo') }
        $nSkills++
    }

    # reglas de la organizacion -> el archivo local que lee Cumplimiento (se copia: el inspector solo lee flujo\auditor-reglas.local.json)
    $reglasDest = Join-Path $HerdrHome 'flujo\auditor-reglas.local.json'
    if ($info.Reglas) { [void](Install-File -Src $info.Reglas -Dest $reglasDest -Origen 'equipo') }

    # teclas extra de Herdr
    $teniaTeclas = @($script:Claves | Where-Object { @($_.Keys) -contains 'origen' -and [string]$_['origen'] -eq 'equipo' }).Count -gt 0
    if ($info.Keys) { Add-Teclas $info.Keys 'equipo' 'equipo' }
    elseif ($teniaTeclas) { Add-Teclas (New-Object 'System.Collections.Generic.Dictionary[string,object]') 'equipo' 'equipo' }   # el paquete ya no trae teclas: se retiran las que puso

    # perfil de modelos de Gentle Shell
    $perfiles = @()
    if ($info.Perfil) {
        $rutaPerfiles = Get-RutaPerfilesGentle $UserHome
        $script:EquipoInst['perfil'] = Merge-PerfilGentle $info.Perfil $rutaPerfiles $script:EquipoInst['perfil'] $Forzar
        $perfiles = @($info.Perfil['profiles'].Keys)
    }

    # lo que una version anterior del paquete instalo y esta ya no trae
    $quitados = Remove-Obsoletos @($script:PrevArchivos) '^$' 'equipo' 'el paquete ya no lo trae'
    $texto = "EQUIPO «$($info.Nombre)» $($info.Version) ($($script:EquipoInst['tipo']): $($Plan.Origen)): $nSkills skills en ~\.agents\skills"
    if ($perfiles.Count -gt 0) { $texto += ", perfil de modelos: $($perfiles -join ', ')" }
    $texto += $(if ($info.Reglas) { ", reglas de Cumplimiento en $reglasDest" } else { ', sin reglas de Cumplimiento' })
    Write-Info $texto
    if ($quitados -gt 0) { Write-Info "OK $quitados archivos que el paquete ya no trae se quitaron" }
}
