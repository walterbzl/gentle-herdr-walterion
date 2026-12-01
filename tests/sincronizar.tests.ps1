# Pruebas de sincronizar.ps1 (Windows PowerShell 5.1, sin Pester). Solo usan una carpeta de Herdr TEMPORAL: nunca tocan tu Herdr.
# Uso (desde la raiz del repositorio):  powershell -NoProfile -ExecutionPolicy Bypass -File tests\sincronizar.tests.ps1
# Codigo de salida 0 = todo bien, 1 = algun fallo.
$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$sincronizar = Join-Path $repo 'sincronizar.ps1'
$script:pass = 0
$script:fail = 0
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Assert-True([bool]$cond, [string]$name, [string]$detail = '') {
    if ($cond) { $script:pass++; Write-Host "  ok   $name" }
    else { $script:fail++; Write-Host "  FAIL $name $detail" -ForegroundColor Red }
}
function Assert-Equal($actual, $expected, [string]$name) {
    $a = (@($actual) | ForEach-Object { [string]$_ }) -join "`n"
    $e = (@($expected) | ForEach-Object { [string]$_ }) -join "`n"
    Assert-True ($a -ceq $e) $name "`n    esperado: [$e]`n    obtenido: [$a]"
}
function Section([string]$t) { Write-Host ''; Write-Host "== $t" }
function Put([string]$p, [string]$text) {
    $d = Split-Path -Parent $p
    if (-not (Test-Path -LiteralPath $d)) { [void](New-Item -ItemType Directory -Path $d -Force) }
    [System.IO.File]::WriteAllText($p, $text, $utf8)
}
function Get-Tree([string]$dir) {
    $base = $dir.TrimEnd('\')
    if (-not (Test-Path -LiteralPath $base)) { return @() }
    return @(foreach ($p in [System.IO.Directory]::EnumerateFiles($base, '*', [System.IO.SearchOption]::AllDirectories)) {
            $p.Substring($base.Length + 1).Replace('\', '/') + '|' + (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash
        }) | Sort-Object
}
function Invoke-Ps([string]$script, [string[]]$params) {
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $script @params 2>&1 | ForEach-Object { [string]$_ }
    return [pscustomobject]@{ Code = $LASTEXITCODE; Out = ($out -join "`n") }
}
function Read-Text([string]$p) { return [System.IO.File]::ReadAllText($p, $utf8) }

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-sinc-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
[void](New-Item -ItemType Directory -Path $tmp)
try {
    $h = Join-Path $tmp 'herdr'
    # lo privado y lo tuyo que ya estaba en tu Herdr
    $privados = @{
        'settings.json'                      = '{ "mio": true }'
        'windows.json'                       = '{ "ventanas": 1 }'
        'shared.json'                        = '{ "s": 1 }'
        'view.json'                          = '{ "v": 1 }'
        'data\notas\_global\nota.md'         = 'mi nota'
        'equipo\equipo.json'                 = '{ "nombre": "mi equipo" }'
        'odd\tasks\plan.md'                  = '# mi plan'
        'flujo\auditor-reglas.local.json'    = '{ "reglas": [] }'
        'flujo\proyecto\skills-map.local.json' = '{ "local": true }'
        'flujo\metricas\datos\m.jsonl'       = '{"t":1}'
        'flujo\tests\qa-t99\evidencia.txt'   = 'qa'
        'flujo\tests\api\real.test.mjs'      = '// prueba con proyecto real'
        'mods\es-tabs\solo-local.js'         = '// solo en mi Herdr'
        'mods\es-tabs\main.js.bak-before-x'  = '// copia'
    }
    foreach ($k in $privados.Keys) { Put (Join-Path $h $k) $privados[$k] }
    Put (Join-Path $h 'mods\es-tabs\main.js') '// version vieja'
    # flujo.json vivo = el del repositorio con MIS rutas
    $fjRepo = Read-Text (Join-Path $repo 'herdr-app\flujo\flujo.json')
    $fjMio = [regex]::Replace($fjRepo, '(?m)^(\s*"reglasDir"\s*:\s*)"[^"]*"', '$1"D:\\mis\\reglas"')
    $fjMio = [regex]::Replace($fjMio, '(?m)^(\s*"okfRoot"\s*:\s*)"[^"]*"', '$1"D:\\okf"')
    Put (Join-Path $h 'flujo\flujo.json') $fjMio
    Put (Join-Path $h 'keys.json') "{`n  `"global`": { `"ctrl-q`": `"app.quit`" },`n  `"layout:herdr-funky-es`": { `"ctrl-shift-g`": `"otra.cosa`", `"ctrl-alt-z`": `"mia.propia`" }`n}`n"

    Section 'simulacion (-WhatIf): lista y no escribe nada'
    $antes = Get-Tree $h
    $r = Invoke-Ps $sincronizar @('-HerdrHome', $h, '-WhatIf')
    Assert-Equal $r.Code 0 '-WhatIf: exit 0'
    Assert-True ($r.Out -match 'SIMULACION') '-WhatIf: anuncia la simulacion' $r.Out
    Assert-True ($r.Out -match 'ACTUALIZAR mods/es-tabs/main\.js') '-WhatIf: lista el mod que cambia' $r.Out
    Assert-True ($r.Out -match 'NUEVO\s+mods/flujo-api/main\.js') '-WhatIf: lista un archivo nuevo' $r.Out
    Assert-True ($r.Out -match 'RESUMEN: \d+ nuevos, \d+ actualizados, \d+ iguales, \d+ protegidos') '-WhatIf: resumen' $r.Out
    Assert-Equal (Get-Tree $h) $antes '-WhatIf: la carpeta de Herdr queda byte a byte igual'

    Section 'sincronizar: copia el codigo, respalda lo reemplazado y no toca lo privado'
    $r = Invoke-Ps $sincronizar @('-HerdrHome', $h)
    Assert-Equal $r.Code 0 'exit 0'
    Assert-Equal (Get-FileHash -LiteralPath (Join-Path $h 'mods\es-tabs\main.js')).Hash (Get-FileHash -LiteralPath (Join-Path $repo 'herdr-app\mods\es-tabs\main.js')).Hash 'el mod queda como en el repositorio'
    foreach ($f in 'mods\flujo-api\main.js', 'themes\crimson-dark.json', 'layouts\herdr-funky-es.json', 'flujo\flujo-server.ps1', 'flujo\reglas\PLANTILLA_TAREA.md') {
        Assert-True (Test-Path -LiteralPath (Join-Path $h $f)) "copiado: $f"
    }
    $bak = @(Get-ChildItem -LiteralPath (Join-Path $h 'respaldos') -Directory -Filter 'sincronizar-*' -ErrorAction SilentlyContinue)
    Assert-Equal $bak.Count 1 'una carpeta de respaldo respaldos\sincronizar-<fecha>'
    if ($bak.Count -eq 1) { Assert-Equal (Read-Text (Join-Path $bak[0].FullName 'mods\es-tabs\main.js')) '// version vieja' 'el respaldo guarda la version reemplazada' }
    foreach ($k in $privados.Keys) { Assert-Equal (Read-Text (Join-Path $h $k)) $privados[$k] "intacto: $k" }
    $fj = Get-Content -LiteralPath (Join-Path $h 'flujo\flujo.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert-Equal $fj.reglasDir 'D:\mis\reglas' 'flujo.json conserva tu reglasDir'
    Assert-Equal $fj.okfRoot 'D:\okf' 'flujo.json conserva tu okfRoot'
    $keys = Get-Content -LiteralPath (Join-Path $h 'keys.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    Assert-Equal $keys.'layout:herdr-funky-es'.'ctrl-shift-g' 'es-tabs.logs' 'atajos: manda el repositorio'
    Assert-Equal $keys.'layout:herdr-funky-es'.'ctrl-alt-z' 'mia.propia' 'atajos: tus teclas extra se quedan'
    Assert-Equal $keys.global.'ctrl-q' 'app.quit' 'atajos: las otras secciones no se tocan'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h 'keys.herdr-funky-es.json'))) 'keys.herdr-funky-es.json no se copia (se mezcla)'

    Section 'sincronizar dos veces no cambia nada'
    $tree = Get-Tree $h
    $r = Invoke-Ps $sincronizar @('-HerdrHome', $h)
    Assert-Equal $r.Code 0 'segunda vez: exit 0'
    Assert-True ($r.Out -match 'RESUMEN: 0 nuevos, 0 actualizados') 'segunda vez: 0 nuevos, 0 actualizados' $r.Out
    Assert-Equal (Get-Tree $h) $tree 'segunda vez: la carpeta queda igual'

    Section 'carpeta de Herdr inexistente'
    $r = Invoke-Ps $sincronizar @('-HerdrHome', (Join-Path $tmp 'no-existe'))
    Assert-Equal $r.Code 1 'sin carpeta de Herdr: exit 1'
    Assert-True ($r.Out -match 'ERROR: no existe la carpeta de Herdr') 'sin carpeta de Herdr: mensaje' $r.Out
}
finally {
    if ($tmp -and (Test-Path -LiteralPath $tmp) -and $tmp.StartsWith([System.IO.Path]::GetTempPath())) {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ''
Write-Host "Resultado: $($script:pass) ok, $($script:fail) fallos"
if ($script:fail -gt 0) { exit 1 }
exit 0
