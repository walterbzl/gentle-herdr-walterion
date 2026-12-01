# Funciones comunes de instalar.ps1 y desinstalar.ps1 (Windows PowerShell 5.1). Se cargan con ". scripts\comun.ps1".
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Web.Extensions

# ------------------------------------------------------------------ utilidades

function Get-Sha256 {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant() } finally { $sha.Dispose() }
}

function Get-FileSha256 {
    param([string]$Path)
    return (Get-Sha256 ([System.IO.File]::ReadAllBytes($Path)))
}

function ConvertTo-Barra {
    # Ruta con barras normales y sin barra final (para comparar).
    param([string]$P)
    return ([string]$P).Replace('\', '/').TrimEnd('/')
}

function New-Carpeta {
    param([string]$Path)
    if ($Path -and -not (Test-Path -LiteralPath $Path)) { [void](New-Item -ItemType Directory -Path $Path -Force) }
}

function Write-Bytes {
    param([string]$Path, [byte[]]$Bytes)
    New-Carpeta (Split-Path -Parent $Path)
    [System.IO.File]::WriteAllBytes($Path, $Bytes)
}

function Remove-CarpetasVacias {
    # Quita $Desde y sus padres si estan vacios, sin pasar de $Tope (que no se toca).
    param([string]$Desde, [string]$Tope)
    $tope = (ConvertTo-Barra $Tope).ToLowerInvariant()
    $dir = $Desde
    while ($dir) {
        $d = (ConvertTo-Barra $dir).ToLowerInvariant()
        if ($d -eq $tope -or -not $d.StartsWith($tope + '/')) { break }
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) { $dir = Split-Path -Parent $dir; continue }
        if (@(Get-ChildItem -LiteralPath $dir -Force).Count -gt 0) { break }
        Remove-Item -LiteralPath $dir -Force
        $dir = Split-Path -Parent $dir
    }
}

# ------------------------------------------------------------------ JSON (orden conservado)

function Read-JsonDict {
    # Texto JSON -> Dictionary / object[] / escalares. Lanza si no es JSON valido.
    param([string]$Text)
    $ser = New-Object System.Web.Script.Serialization.JavaScriptSerializer
    $ser.MaxJsonLength = [int]::MaxValue
    return $ser.DeserializeObject(([string]$Text).TrimStart([char]0xFEFF))
}

function ConvertTo-JsonString {
    param([string]$S)
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append('"')
    foreach ($ch in $S.ToCharArray()) {
        $c = [int]$ch
        if ($ch -eq '"') { [void]$sb.Append('\"') }
        elseif ($ch -eq '\') { [void]$sb.Append('\\') }
        elseif ($c -lt 32) { [void]$sb.Append(('\u{0:x4}' -f $c)) }
        else { [void]$sb.Append($ch) }
    }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function ConvertTo-JsonPretty {
    # Dictionary / lista / escalar -> JSON con sangria de 2 espacios (las listas de escalares van en una linea).
    param($Value, [int]$Nivel = 0)
    $pad = '  ' * ($Nivel + 1)
    $padEnd = '  ' * $Nivel
    if ($null -eq $Value) { return 'null' }
    if ($Value -is [string]) { return (ConvertTo-JsonString $Value) }
    if ($Value -is [bool]) { return $(if ($Value) { 'true' } else { 'false' }) }
    if ($Value -is [System.Collections.IDictionary]) {
        $keys = @($Value.Keys)
        if ($keys.Count -eq 0) { return '{}' }
        $rows = New-Object System.Collections.ArrayList
        foreach ($k in $keys) { [void]$rows.Add($pad + (ConvertTo-JsonString ([string]$k)) + ': ' + (ConvertTo-JsonPretty $Value[$k] ($Nivel + 1))) }
        return "{`n" + ($rows -join ",`n") + "`n$padEnd}"
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $items = @($Value)
        if ($items.Count -eq 0) { return '[]' }
        $simple = $true
        foreach ($i in $items) { if ($i -is [System.Collections.IDictionary] -or ($i -is [System.Collections.IEnumerable] -and $i -isnot [string])) { $simple = $false } }
        if ($simple) { return '[' + ((@($items | ForEach-Object { ConvertTo-JsonPretty $_ ($Nivel + 1) })) -join ', ') + ']' }
        $rows = New-Object System.Collections.ArrayList
        foreach ($i in $items) { [void]$rows.Add($pad + (ConvertTo-JsonPretty $i ($Nivel + 1))) }
        return "[`n" + ($rows -join ",`n") + "`n$padEnd]"
    }
    return ([string]([System.Convert]::ToString($Value, [System.Globalization.CultureInfo]::InvariantCulture)))
}

function Merge-JsonDict {
    # Mezcla recursiva: las claves de $Over mandan; dos diccionarios se mezclan, cualquier otro valor se reemplaza.
    param($Base, $Over)
    foreach ($k in @($Over.Keys)) {
        if ($Base.ContainsKey($k) -and ($Base[$k] -is [System.Collections.IDictionary]) -and ($Over[$k] -is [System.Collections.IDictionary])) { Merge-JsonDict $Base[$k] $Over[$k] }
        else { $Base[$k] = $Over[$k] }
    }
}

function Convert-Cadenas {
    # Recorre un valor JSON y aplica $Fn a cada cadena (valores, no claves).
    param($Value, [scriptblock]$Fn)
    if ($Value -is [string]) { return (& $Fn $Value) }
    if ($Value -is [System.Collections.IDictionary]) { foreach ($k in @($Value.Keys)) { $Value[$k] = Convert-Cadenas $Value[$k] $Fn }; return $Value }
    # la coma evita que PowerShell desenvuelva una lista de un solo elemento (quedaria como cadena)
    if ($Value -is [System.Collections.IEnumerable]) { return , @(@($Value) | ForEach-Object { Convert-Cadenas $_ $Fn }) }
    return $Value
}

# ------------------------------------------------------------------ manifiesto de la instalacion

function Get-ManifestPath { param([string]$HerdrHome) return (Join-Path $HerdrHome 'gentle-herdr\instalacion.json') }

function Read-Manifest {
    # -> Dictionary con archivos (lista de Dictionary) y claves (lista); uno vacio si no existe.
    param([string]$HerdrHome)
    $p = Get-ManifestPath $HerdrHome
    if (Test-Path -LiteralPath $p) {
        $m = Read-JsonDict ([System.IO.File]::ReadAllText($p, $script:Utf8))
        if (-not $m.ContainsKey('archivos')) { $m['archivos'] = @() }
        if (-not $m.ContainsKey('claves')) { $m['claves'] = @() }
        if (-not $m.ContainsKey('editados')) { $m['editados'] = @() }
        return $m
    }
    $m = New-Object 'System.Collections.Generic.Dictionary[string,object]'
    $m['version'] = '0'
    $m['instaladoEn'] = ''
    $m['archivos'] = @()
    $m['claves'] = @()
    $m['editados'] = @()
    $m['keysCreado'] = $false
    return $m
}

function Save-Manifest {
    param([string]$HerdrHome, $Manifest)
    $p = Get-ManifestPath $HerdrHome
    Write-Bytes $p ($script:Utf8.GetBytes((ConvertTo-JsonPretty $Manifest) + "`n"))
}

function Find-Entrada {
    param($Manifest, [string]$Ruta)
    $r = (ConvertTo-Barra $Ruta).ToLowerInvariant()
    foreach ($e in @($Manifest['archivos'])) { if ((ConvertTo-Barra ([string]$e['ruta'])).ToLowerInvariant() -eq $r) { return $e } }
    return $null
}

# ------------------------------------------------------------------ atajos (keys.json)

function Merge-Teclas {
    # Anade a keys.json las teclas de $Add ({ seccion: { tecla: accion } }) SIN pisar las del usuario.
    # Devuelve @{ Texto = nuevo contenido | $null si no hay cambios; Anadidas = [...]; Actualizadas = [...]; Conflictos = [...] }.
    # $Previas = las teclas que instalamos antes (manifiesto: { seccion, tecla, valor }): si una de ellas sigue valiendo lo que instalamos y la
    # version nueva trae otra accion, se ACTUALIZA (no es tuya); si la cambiaste tu, es un conflicto y se respeta.
    # $Retirar (opcional, subconjunto de $Previas que esta llamada administra): las teclas de esa lista que la version nueva ya no trae ($Add) se QUITAN si
    # siguen valiendo lo que instalamos; si las cambiaste tu se conservan y se avisa (Conservadas). En ambos casos salen del manifiesto (Olvidar).
    # Lanza si keys.json tiene una estructura que no es { seccion: { tecla: "accion" } } (entonces no se toca).
    param($KeysText, $Add, $Previas = @(), $Retirar = $null)
    $base = $null
    $creado = $false
    if ($null -eq $KeysText -or ([string]$KeysText).Trim() -eq '') { $base = New-Object 'System.Collections.Generic.Dictionary[string,object]'; $creado = $true }
    else {
        $base = Read-JsonDict $KeysText
        if ($base -isnot [System.Collections.IDictionary]) { throw 'keys.json no es un objeto' }
        foreach ($s in @($base.Keys)) {
            if ($base[$s] -isnot [System.Collections.IDictionary]) { throw "keys.json: la seccion '$s' no es un objeto de teclas" }
            foreach ($k in @($base[$s].Keys)) { if ($base[$s][$k] -isnot [string]) { throw "keys.json: '$s' / '$k' no es una cadena" } }
        }
    }
    $anadidas = New-Object System.Collections.ArrayList
    $conflictos = New-Object System.Collections.ArrayList
    $actualizadas = New-Object System.Collections.ArrayList
    foreach ($sec in @($Add.Keys)) {
        foreach ($k in @($Add[$sec].Keys)) {
            $v = [string]$Add[$sec][$k]
            if (-not $base.ContainsKey($sec)) { $base[$sec] = New-Object 'System.Collections.Generic.Dictionary[string,object]' }
            if ($base[$sec].ContainsKey($k)) {
                $actual = [string]$base[$sec][$k]
                if ($actual -ne $v) {
                    $nuestra = $false
                    foreach ($p in @($Previas)) { if ($p -and [string]$p['seccion'] -ceq $sec -and [string]$p['tecla'] -ceq $k -and [string]$p['valor'] -ceq $actual) { $nuestra = $true } }
                    if ($nuestra) { $base[$sec][$k] = $v; [void]$actualizadas.Add([pscustomobject]@{ seccion = $sec; tecla = $k; antes = $actual; nuevo = $v }); continue }
                    [void]$conflictos.Add([ordered]@{ seccion = $sec; tecla = $k; tuyo = $actual; nuestro = $v })
                }
                continue
            }
            $base[$sec][$k] = $v
            [void]$anadidas.Add([ordered]@{ seccion = $sec; tecla = $k; valor = $v })
        }
    }
    $retiradas = New-Object System.Collections.ArrayList
    $conservadas = New-Object System.Collections.ArrayList
    $olvidar = New-Object System.Collections.ArrayList
    foreach ($p in @($Retirar)) {
        if (-not $p) { continue }
        $sec = [string]$p['seccion']; $k = [string]$p['tecla']; $valor = [string]$p['valor']
        if ($Add.ContainsKey($sec) -and ($Add[$sec] -is [System.Collections.IDictionary]) -and $Add[$sec].ContainsKey($k)) { continue }   # la version nueva todavia la trae
        [void]$olvidar.Add([pscustomobject]@{ seccion = $sec; tecla = $k })
        if (-not ($base.ContainsKey($sec) -and ($base[$sec] -is [System.Collections.IDictionary]) -and $base[$sec].ContainsKey($k))) { continue }   # ya no esta en keys.json
        $actual = [string]$base[$sec][$k]
        if ($actual -ceq $valor) {
            [void]$base[$sec].Remove($k)
            if ($base[$sec].Count -eq 0) { [void]$base.Remove($sec) }
            [void]$retiradas.Add([pscustomobject]@{ seccion = $sec; tecla = $k; valor = $valor })
        }
        else { [void]$conservadas.Add([pscustomobject]@{ seccion = $sec; tecla = $k; tuyo = $actual }) }
    }
    $texto = $null
    if ($anadidas.Count -gt 0 -or $actualizadas.Count -gt 0 -or $retiradas.Count -gt 0 -or $creado) { $texto = (ConvertTo-JsonPretty $base) + "`n" }
    return @{ Texto = $texto; Anadidas = $anadidas; Actualizadas = $actualizadas; Conflictos = $conflictos; Creado = $creado; Retiradas = $retiradas; Conservadas = $conservadas; Olvidar = $olvidar }
}

function Remove-Teclas {
    # Quita de keys.json las teclas $Quitar (lista de { seccion, tecla, valor }) que sigan valiendo lo instalado.
    # -> @{ Texto; Quitadas; Vacio } (Vacio = no queda ninguna tecla).
    param([string]$KeysText, $Quitar)
    $base = Read-JsonDict $KeysText
    $quitadas = 0
    foreach ($q in @($Quitar)) {
        $sec = [string]$q['seccion']; $k = [string]$q['tecla']
        if ($base.ContainsKey($sec) -and ($base[$sec] -is [System.Collections.IDictionary]) -and $base[$sec].ContainsKey($k) -and ([string]$base[$sec][$k] -eq [string]$q['valor'])) {
            [void]$base[$sec].Remove($k)
            $quitadas++
            if ($base[$sec].Count -eq 0) { [void]$base.Remove($sec) }
        }
    }
    return @{ Texto = ((ConvertTo-JsonPretty $base) + "`n"); Quitadas = $quitadas; Vacio = ($base.Count -eq 0) }
}
