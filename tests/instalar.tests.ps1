# Pruebas de instalar.ps1 / desinstalar.ps1 (Windows PowerShell 5.1, sin Pester). Solo usan carpetas TEMPORALES: nunca tocan tu Herdr.
# Uso (desde la raiz del repositorio):  powershell -NoProfile -ExecutionPolicy Bypass -File tests\instalar.tests.ps1
# Codigo de salida 0 = todo bien, 1 = algun fallo.
$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
$instalar = Join-Path $repo 'instalar.ps1'
$desinstalar = Join-Path $repo 'desinstalar.ps1'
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
    # "ruta|hash" de cada archivo, ordenado: sirve para comparar un antes y un despues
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
function Read-Json([string]$p) { return (Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json) }
function Get-Baks([string]$p) {
    # (T9, S11) respaldos con marca de hora de un profiles.json: <archivo>.bak-before-gu7-<yyyyMMddHHmmss>, mas antiguo primero
    return @(Get-ChildItem -LiteralPath (Split-Path -Parent $p) -File -Filter ((Split-Path -Leaf $p) + '.bak-before-gu7*') -ErrorAction SilentlyContinue | Sort-Object Name)
}

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('gh-inst-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
[void](New-Item -ItemType Directory -Path $tmp)
try {
    Assert-True (Test-Path -LiteralPath (Join-Path $repo 'herdr-app\mods\es-tabs\main.js')) 'el repositorio trae herdr-app\mods\es-tabs'
    $payloadFiles = @(Get-ChildItem -LiteralPath (Join-Path $repo 'herdr-app') -Recurse -File).Count

    # ------------------------------------------------------------------ instalacion limpia
    Section 'instalacion limpia'
    $h1 = Join-Path $tmp 'h1'; $u1 = Join-Path $tmp 'u1'
    [void](New-Item -ItemType Directory -Path $h1); [void](New-Item -ItemType Directory -Path $u1)
    $base1 = @('-HerdrHome', $h1, '-UserHome', $u1, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instalar $base1
    Assert-Equal $r.Code 0 'exit 0'
    Assert-True ($r.Out -match 'LISTO: \d+ instalados') 'resumen LISTO' $r.Out
    foreach ($f in 'mods\es-tabs\main.js', 'mods\flujo-api\main.js', 'themes\crimson-dark.json', 'layouts\herdr-funky-es.json', 'flujo\flujo-server.ps1', 'flujo\reglas\PLANTILLA_TAREA.md', 'gentle-herdr\instalacion.json') {
        Assert-True (Test-Path -LiteralPath (Join-Path $h1 $f)) "instalado: $f"
    }
    $cfg = Read-Json (Join-Path $h1 'flujo\flujo.json')
    Assert-Equal $cfg.reglasDir '<herdr home>/flujo/reglas' 'flujo.json: reglasDir por omision portable'
    Assert-Equal $cfg.okfRoot '' 'flujo.json: okfRoot vacio (nivel 2 apagado)'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h1 'flujo\prompts'))) 'sin prompts del flujo retirado (gentle-unico T1)'
    $keys = Read-Json (Join-Path $h1 'keys.json')
    Assert-Equal $keys.'layout:herdr-funky-es'.'ctrl-shift-g' 'es-tabs.logs' 'keys.json creado con el atajo del flujo'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h1 'keys.herdr-funky-es.json'))) 'keys.herdr-funky-es.json no se copia (se mezcla)'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $u1 '.claude'))) 'sin -Skills no se toca la carpeta de usuario'
    $tree1 = Get-Tree $h1

    # ------------------------------------------------------------------ idempotencia
    Section 'idempotencia'
    $r = Invoke-Ps $instalar $base1
    Assert-Equal $r.Code 0 'segunda ejecucion: exit 0'
    Assert-True ($r.Out -match 'LISTO: 0 instalados') 'segunda ejecucion: 0 instalados' $r.Out
    Assert-Equal (Get-Tree $h1) $tree1 'el arbol queda byte a byte igual'

    # ------------------------------------------------------------------ desinstalar (limpia)
    Section 'desinstalar la instalacion limpia'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h1, '-UserHome', $u1)
    Assert-Equal $r.Code 0 'exit 0'
    Assert-Equal @(Get-Tree $h1).Count 0 'no queda ningun archivo (ni keys.json, ni gentle-herdr)'

    # ------------------------------------------------------------------ instalacion sobre una configuracion existente
    Section 'configuracion existente: respeta lo tuyo y se restaura al desinstalar'
    $h2 = Join-Path $tmp 'h2'; $u2 = Join-Path $tmp 'u2'
    [void](New-Item -ItemType Directory -Path $u2)
    $keysOrig = "{`n  `"global`": {`n    `"alt-1`": `"space.select:1`",`n    `"ctrl-shift-g`": `"tab.new`"`n  },`n  `"layout:herdr-funky-es`": {`n    `"ctrl-shift-g`": `"mi.accion`",`n    `"ctrl-shift-z`": `"mi.otra`"`n  }`n}`n"
    Put (Join-Path $h2 'keys.json') $keysOrig
    Put (Join-Path $h2 'mods\es-tabs\main.js') '// version del usuario'
    Put (Join-Path $h2 'mods\mi-mod\main.js') '// mod del usuario'
    Put (Join-Path $h2 'themes\mio.json') '{"mio":true}'
    Put (Join-Path $h2 'layouts\mio.json') '{"id":"mio"}'
    Put (Join-Path $h2 'settings.json') '{"zoom": 1.0}'
    Put (Join-Path $h2 'flujo\flujo.json') ("{`n  `"reglasDir`": `"D:\\mis reglas`",`n  `"provider`": `"anthropic`"`n}`n")
    Put (Join-Path $h2 'flujo\reglas\CLAUDE.md') '# mis reglas'
    $before = Get-Tree $h2
    $base2 = @('-HerdrHome', $h2, '-UserHome', $u2, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instalar $base2
    Assert-Equal $r.Code 0 'exit 0' 
    Assert-True ($r.Out -match "AVISO: 'ctrl-shift-g'") 'avisa del conflicto de tecla' $r.Out
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h2 'mods\mi-mod\main.js') -Raw) '// mod del usuario' 'tu mod no se toca'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h2 'themes\mio.json') -Raw) '{"mio":true}' 'tu tema no se toca'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h2 'layouts\mio.json') -Raw) '{"id":"mio"}' 'tu layout no se toca'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h2 'flujo\reglas\CLAUDE.md') -Raw) '# mis reglas' 'tus reglas no se pisan'
    Assert-True ((Get-Content -LiteralPath (Join-Path $h2 'mods\es-tabs\main.js') -Raw) -ne '// version del usuario') 'es-tabs actualizado'
    $k2 = Read-Json (Join-Path $h2 'keys.json')
    Assert-Equal $k2.global.'ctrl-shift-g' 'tab.new' 'keys: tu tecla global intacta'
    Assert-Equal $k2.'layout:herdr-funky-es'.'ctrl-shift-g' 'mi.accion' 'keys: tu tecla con otra accion se respeta'
    Assert-Equal $k2.'layout:herdr-funky-es'.'ctrl-shift-z' 'mi.otra' 'keys: tu tecla extra se conserva'
    Assert-Equal $k2.'layout:herdr-funky-es'.'ctrl-shift-r' 'es-tabs.api' 'keys: las teclas que faltaban se anaden'
    $c2 = Read-Json (Join-Path $h2 'flujo\flujo.json')
    Assert-Equal $c2.reglasDir 'D:\mis reglas' 'flujo.json: tu reglasDir se respeta'
    Assert-Equal $c2.okfRoot '' 'flujo.json: se anade okfRoot'
    Assert-True (@(Get-ChildItem -LiteralPath (Join-Path $h2 'gentle-herdr\respaldo') -File).Count -ge 3) 'hay respaldos de lo reemplazado (es-tabs, keys, flujo.json)'
    $r = Invoke-Ps $instalar $base2
    Assert-True ($r.Out -match 'LISTO: 0 instalados') 'reinstalar sobre lo instalado: 0 instalados' $r.Out
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h2, '-UserHome', $u2)
    Assert-Equal $r.Code 0 'desinstalar: exit 0'
    $after = Get-Tree $h2
    Assert-Equal ($after | Where-Object { $_ -notlike 'keys.json|*' }) ($before | Where-Object { $_ -notlike 'keys.json|*' }) 'todo vuelve a su estado anterior (salvo keys.json, que se compara aparte)'
    $k3 = Read-Json (Join-Path $h2 'keys.json')
    Assert-Equal (($k3.'layout:herdr-funky-es'.PSObject.Properties | ForEach-Object { $_.Name + '=' + $_.Value }) -join ';') 'ctrl-shift-g=mi.accion;ctrl-shift-z=mi.otra' 'keys: solo quedan tus teclas del layout'
    Assert-Equal $k3.global.'alt-1' 'space.select:1' 'keys: tus teclas globales siguen'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h2 'keys.json') -Raw) $keysOrig 'keys.json queda igual que antes'

    # lo que cambias a mano despues de instalar se conserva
    Section 'desinstalar conserva lo que cambiaste a mano'
    $h3 = Join-Path $tmp 'h3'; $u3 = Join-Path $tmp 'u3'
    [void](New-Item -ItemType Directory -Path $h3); [void](New-Item -ItemType Directory -Path $u3)
    $base3 = @('-HerdrHome', $h3, '-UserHome', $u3, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar $base3)
    Put (Join-Path $h3 'mods\es-tabs\single.js') '// editado por mi'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h3, '-UserHome', $u3)
    Assert-True ($r.Out -match 'lo cambiaste despues de instalar') 'avisa del archivo cambiado' $r.Out
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h3 'mods\es-tabs\single.js') -Raw) '// editado por mi' 'el archivo cambiado se conserva'
    Assert-Equal @(Get-Tree $h3).Count 2 'solo quedan el archivo cambiado y el manifiesto que lo recuerda'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h3, '-UserHome', $u3, '-Forzar')
    Assert-Equal @(Get-Tree $h3).Count 0 '-Forzar lo quita todo'

    # reinstalar no pisa tu configuracion editada, y guarda tu version de un archivo nuestro que editaste
    Section 'reinstalar sobre ediciones tuyas'
    $h8 = Join-Path $tmp 'h8'; $u8 = Join-Path $tmp 'u8'
    [void](New-Item -ItemType Directory -Path $h8); [void](New-Item -ItemType Directory -Path $u8)
    $base8 = @('-HerdrHome', $h8, '-UserHome', $u8, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar $base8)
    Put (Join-Path $h8 'flujo\reglas\PLANTILLA_TAREA.md') '# editadas por mi tras instalar'
    Put (Join-Path $h8 'mods\es-tabs\single.js') '// editado por mi'
    $r = Invoke-Ps $instalar $base8
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h8 'flujo\reglas\PLANTILLA_TAREA.md') -Raw) '# editadas por mi tras instalar' 'tus reglas editadas no se vuelven a pisar'
    Assert-True ((Get-Content -LiteralPath (Join-Path $h8 'mods\es-tabs\single.js') -Raw) -ne '// editado por mi') 'un archivo del producto vuelve a su version'
    Assert-True ($r.Out -match 'tu version quedo en respaldo') 'avisa de donde quedo tu version' $r.Out
    Assert-Equal @(Get-ChildItem -LiteralPath (Join-Path $h8 'gentle-herdr\respaldo') -Filter '*-editado.bak').Count 1 'tu version del archivo editado esta en respaldo'
    [void](Invoke-Ps $desinstalar @('-HerdrHome', $h8, '-UserHome', $u8, '-Forzar'))

    # la carpeta de Herdr tambien se elige con la variable HERDR_APP_HOME
    Section 'HERDR_APP_HOME'
    $h9 = Join-Path $tmp 'h9'; $u9 = Join-Path $tmp 'u9'
    [void](New-Item -ItemType Directory -Path $h9); [void](New-Item -ItemType Directory -Path $u9)
    $savedHome = $env:HERDR_APP_HOME
    $env:HERDR_APP_HOME = $h9
    try {
        $r = Invoke-Ps $instalar @('-UserHome', $u9, '-NoInteractivo', '-OmitirComprobaciones')
        Assert-Equal $r.Code 0 'instalar con HERDR_APP_HOME: exit 0'
        Assert-True (Test-Path -LiteralPath (Join-Path $h9 'mods\es-tabs\main.js')) 'instala en la carpeta de la variable'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $u9 '.config'))) 'y no en <usuario>\.config'
        $r = Invoke-Ps $desinstalar @('-UserHome', $u9)
        Assert-Equal @(Get-Tree $h9).Count 0 'desinstalar con HERDR_APP_HOME: limpio'
    }
    finally { $env:HERDR_APP_HOME = $savedHome }

    # ------------------------------------------------------------------ comprobaciones previas
    Section 'comprobaciones previas'
    $r = Invoke-Ps $instalar @('-HerdrHome', (Join-Path $tmp 'no-existe'), '-UserHome', $u3, '-NoInteractivo')
    Assert-Equal $r.Code 1 'sin Herdr / sin su carpeta: exit 1'
    Assert-True ($r.Out -match '^ERROR|\nERROR:') 'mensaje ERROR en espanol' $r.Out
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $tmp 'no-existe'))) 'no crea nada si falla una comprobacion'

    # ------------------------------------------------------------------ opciones: skills, tema, rutas
    Section 'opciones -Skills -TemaPi -ReglasDir -OkfRoot'
    $h4 = Join-Path $tmp 'h4'; $u4 = Join-Path $tmp 'u4'
    [void](New-Item -ItemType Directory -Path $h4); [void](New-Item -ItemType Directory -Path $u4)
    $r = Invoke-Ps $instalar @('-HerdrHome', $h4, '-UserHome', $u4, '-NoInteractivo', '-OmitirComprobaciones', '-Skills', '-TemaPi', '-ReglasDir', 'D:\mis reglas\v2', '-OkfRoot', 'D:\okf')
    Assert-Equal $r.Code 0 'exit 0'
    Assert-True (Test-Path -LiteralPath (Join-Path $u4 '.claude\skills\estandar-logs\SKILL.md')) 'skill en ~\.claude\skills'
    Assert-True (Test-Path -LiteralPath (Join-Path $u4 '.agents\skills\estandar-logs\SKILL.md')) 'skill en ~\.agents\skills'
    # (T9, S10) la skill del boton «Auditar pruebas» viaja con el producto y se instala como las demas
    foreach ($d in '.claude\skills', '.agents\skills') {
        Assert-True (Test-Path -LiteralPath (Join-Path $u4 "$d\auditar-pruebas\SKILL.md")) "skill auditar-pruebas en ~\$d"
    }
    $skRepo = Join-Path $repo 'skills\auditar-pruebas\SKILL.md'; $skInst = Join-Path $u4 '.agents\skills\auditar-pruebas\SKILL.md'
    Assert-True ((Test-Path -LiteralPath $skRepo) -and (Test-Path -LiteralPath $skInst) -and ((Get-FileHash -LiteralPath $skInst -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $skRepo -Algorithm SHA256).Hash)) 'la skill instalada es la del repositorio'
    $skTxt = if (Test-Path -LiteralPath $skRepo) { [System.IO.File]::ReadAllText($skRepo, $utf8) } else { '' }
    Assert-True ($skTxt -match '(?m)^name: auditar-pruebas' -and $skTxt -notmatch '(?i)preselecciona') 'SKILL.md: frontmatter y sin promesa de archivos preseleccionados (el boton copia el prompt)'
    Assert-True ($skTxt -match '(?i)copia el prompt') 'SKILL.md: dice que el boton de Herdr copia el prompt'
    Assert-True (Test-Path -LiteralPath (Join-Path $u4 '.gentle-shell\agent\themes\crimson-dark.json')) 'tema crimson-dark de Gentle Shell'
    $c4 = Read-Json (Join-Path $h4 'flujo\flujo.json')
    Assert-Equal $c4.reglasDir 'D:\mis reglas\v2' 'flujo.json: -ReglasDir (con espacios y barras escapadas)'
    Assert-Equal $c4.okfRoot 'D:\okf' 'flujo.json: -OkfRoot'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h4, '-UserHome', $u4)
    Assert-Equal @(Get-Tree $h4).Count 0 'desinstalar: Herdr limpio'
    Assert-Equal @(Get-Tree $u4).Count 0 'desinstalar: la carpeta de usuario queda limpia (skills y tema)'

    # ------------------------------------------------------------------ perfil personal
    Section 'perfil personal (-Perfil): carpeta y .zip'
    $pf = Join-Path $tmp 'perfil'
    Put (Join-Path $pf 'perfil.json') '{ "version": 1, "nombre": "equipo viejo", "origen": { "home": "C:\\Users\\viejo", "proyectos": "C:\\Users\\viejo\\Desktop\\Proyectos" }, "traducciones": [ { "de": "D:\\trabajo\\okf", "a": "{PROYECTOS}\\conocimiento" } ] }'
    Put (Join-Path $pf 'flujo\flujo.json') '{ "okfRoot": "C:\\Users\\viejo\\Desktop\\Proyectos\\okf", "reglasDir": "D:/trabajo/okf/reglas", "models": { "orquestador": "otro-modelo" }, "notas": "C:/Users/VIEJO/notas" }'
    Put (Join-Path $pf 'flujo\reglas\CLAUDE.md') '# reglas del perfil'
    Put (Join-Path $pf 'flujo\reglas\auth.json') '{"secreto":1}'
    Put (Join-Path $pf 'flujo\proyecto\skills-map.local.json') '{"map":{"postgres":["mi-skill"]},"siempre":["mi-skill"]}'
    Put (Join-Path $pf 'settings.json') '{ "appearance": "light", "font_size": 13.5 }'
    Put (Join-Path $pf 'themes\extra.json') '{"colors":{}}'
    Put (Join-Path $pf 'data\notas\_global\nueva.md') 'nota del perfil'
    Put (Join-Path $pf 'data\notas\_global\existente.md') 'nota del perfil (NO debe pisar)'
    Put (Join-Path $pf 'data\shared.json') '{"estado":1}'
    Put (Join-Path $pf 'skills\claude\mi-skill\SKILL.md') '# mi skill'
    Put (Join-Path $pf 'keys.extra.json') '{ "layout:herdr-funky-es": { "ctrl-shift-u": "mi.cosa" } }'
    $marca = Join-Path $tmp 'hook-ejecutado.txt'
    Put (Join-Path $pf 'hooks\post-instalar.ps1') ('param($HerdrHome, $UserHome, $RaizProyectos)' + "`n" + 'Set-Content -LiteralPath ''' + $marca + ''' -Value "$HerdrHome|$RaizProyectos"')

    $h5 = Join-Path $tmp 'h5'; $u5 = Join-Path $tmp 'u5'; $proy = Join-Path $tmp 'proyectos'
    [void](New-Item -ItemType Directory -Path $h5); [void](New-Item -ItemType Directory -Path $u5)
    Put (Join-Path $h5 'data\notas\_global\existente.md') 'mi nota local'
    $solo = Get-Tree $h5
    $base5 = @('-HerdrHome', $h5, '-UserHome', $u5, '-NoInteractivo', '-OmitirComprobaciones', '-RaizProyectos', $proy)
    $r = Invoke-Ps $instalar ($base5 + @('-Perfil', $pf))
    Assert-Equal $r.Code 0 'exit 0' 
    Assert-True ($r.Out -match 'PERFIL .+equipo viejo.+: aplicando') 'anuncia el perfil' $r.Out
    $c5 = Read-Json (Join-Path $h5 'flujo\flujo.json')
    Assert-Equal $c5.okfRoot ($proy + '\okf') 'traduce origen.proyectos -> -RaizProyectos'
    Assert-Equal $c5.reglasDir ($proy.Replace('\', '/') + '/conocimiento/reglas') 'traduce una regla propia ({PROYECTOS}); el valor conserva la barra / del original'
    Assert-Equal $c5.notas ($u5.Replace('\', '/') + '/notas') 'traduce origen.home -> carpeta de usuario nueva (sin distinguir mayusculas, conserva la barra /)'
    Assert-Equal $c5.models.orquestador 'otro-modelo' 'mezcla por claves: el valor del perfil manda'
    Assert-True (@('okfRoot', 'reglasDir', 'models', 'notas' | Where-Object { @($c5.PSObject.Properties.Name) -contains $_ }).Count -eq 4) 'mezcla por claves: el resto se conserva'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h5 'flujo\reglas\CLAUDE.md') -Raw) '# reglas del perfil' 'reglas del perfil'
    Assert-True (Test-Path -LiteralPath (Join-Path $h5 'flujo\proyecto\skills-map.local.json')) 'mapa de skills propio'
    $s5 = Read-Json (Join-Path $h5 'settings.json')
    Assert-Equal $s5.appearance 'light' 'ajustes del perfil'
    Assert-True (Test-Path -LiteralPath (Join-Path $h5 'themes\extra.json')) 'tema extra'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h5 'data\notas\_global\nueva.md'))) 'las notas del perfil NO se aplican (son de cada equipo)'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h5 'data\notas\_global\existente.md') -Raw) 'mi nota local' 'tus notas nunca se tocan'
    Assert-True ($r.Out -match 'data\\notas y se ignora') 'avisa de que las notas se ignoran' $r.Out
    Assert-True (Test-Path -LiteralPath (Join-Path $u5 '.claude\skills\mi-skill\SKILL.md')) 'skill del perfil en ~\.claude\skills'
    Assert-Equal (Read-Json (Join-Path $h5 'keys.json')).'layout:herdr-funky-es'.'ctrl-shift-u' 'mi.cosa' 'teclas extra del perfil'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h5 'flujo\reglas\auth.json'))) 'seguridad: auth.json del perfil no se aplica'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h5 'data\shared.json'))) 'seguridad: shared.json del perfil no se aplica'
    Assert-True ($r.Out -match 'se omite') 'avisa de lo omitido' $r.Out
    Assert-True (-not (Test-Path -LiteralPath $marca)) 'el gancho NO se ejecuta sin -EjecutarHooks'
    Assert-True ($r.Out -match 'no se ejecuta sin -EjecutarHooks') 'avisa del gancho' $r.Out
    $r = Invoke-Ps $instalar ($base5 + @('-Perfil', $pf, '-EjecutarHooks'))
    Assert-True (Test-Path -LiteralPath $marca) 'con -EjecutarHooks el gancho recibe -HerdrHome y -RaizProyectos'
    Assert-Equal (Get-Content -LiteralPath $marca) ($h5 + '|' + $proy) 'argumentos del gancho'
    Assert-True ($r.Out -match 'LISTO: 0 instalados') 'aplicar el perfil dos veces no cambia nada' $r.Out
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h5, '-UserHome', $u5)
    Assert-Equal $r.Code 0 'desinstalar con perfil: exit 0'
    Assert-Equal (Get-Tree $h5) $solo 'Herdr vuelve a tener solo tu nota (todo lo del producto y del perfil se quita)'
    Assert-Equal @(Get-Tree $u5).Count 0 'la carpeta de usuario queda limpia'

    # el mismo perfil como .zip, sobre otra carpeta
    $zip = Join-Path $tmp 'perfil.zip'
    Compress-Archive -Path (Join-Path $pf '*') -DestinationPath $zip -Force
    $h6 = Join-Path $tmp 'h6'; $u6 = Join-Path $tmp 'u6'
    [void](New-Item -ItemType Directory -Path $h6); [void](New-Item -ItemType Directory -Path $u6)
    $r = Invoke-Ps $instalar @('-HerdrHome', $h6, '-UserHome', $u6, '-NoInteractivo', '-OmitirComprobaciones', '-RaizProyectos', $proy, '-Perfil', $zip)
    Assert-Equal $r.Code 0 '.zip: exit 0'
    Assert-Equal (Read-Json (Join-Path $h6 'flujo\flujo.json')).okfRoot ($proy + '\okf') '.zip: mismas rutas traducidas'
    Assert-True (-not (Get-ChildItem -LiteralPath ([System.IO.Path]::GetTempPath()) -Directory -Filter 'gh-perfil-*' -ErrorAction SilentlyContinue)) '.zip: la carpeta temporal se limpia'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h6, '-UserHome', $u6)
    Assert-Equal @(Get-Tree $h6).Count 0 '.zip: desinstalar deja Herdr limpio'

    # ------------------------------------------------------------------ perfil en el formato de exportar-perfil.ps1 (variables)
    Section 'perfil con variables, skills propias, temas y skills de terceros'
    $pv = Join-Path $tmp 'perfil-vars'
    Put (Join-Path $pv 'perfil.json') '{ "version": 1, "nombre": "portatil" }'
    Put (Join-Path $pv 'flujo\flujo.json') '{ "reglasDir": "{{HERDR_HOME}}\\flujo\\reglas", "okfRoot": "{{PROYECTOS}}\\empresa\\okf", "extra": "%USERPROFILE%\\Downloads\\x", "modelos": ["uno"] }'
    Put (Join-Path $pv 'flujo\reglas\CLAUDE.md') '# reglas vivas del perfil'
    Put (Join-Path $pv 'settings.json') '{ "appearance": "light" }'
    Put (Join-Path $pv 'gentle-shell\settings.json') '{ "theme": "mi-tema", "defaultProvider": "NO-DEBE-APLICARSE" }'
    Put (Join-Path $pv 'gentle-shell\themes\mi-tema.json') '{"name":"mi-tema"}'
    Put (Join-Path $pv 'skills\mi-skill-propia\SKILL.md') '# skill propia'
    Put (Join-Path $pv 'skills\mi-skill-propia\references\a.md') 'referencia'
    Put (Join-Path $pv 'skills\mi-skill-propia\.env') 'SECRETO=1'
    Put (Join-Path $pv 'data\notas\_global\n.md') 'nota personal'
    $terceros = '{ "version": 1, "elementos": [' +
    '{ "tipo": "skill", "nombre": "tercero-a", "donde": ["~/.claude/skills"], "origen": { "fuente": "skill-lock", "repo": "owner/repo" }, "instalar": { "pista": "npx skills add owner/repo --skill tercero-a", "comandos": [["npx", "skills", "add", "owner/repo", "--skill", "tercero-a"]] } },' +
    '{ "tipo": "skill", "nombre": "ya-esta", "donde": ["~/.agents/skills"], "origen": { "fuente": "skill-lock", "repo": "owner/repo" }, "instalar": { "pista": "npx skills add owner/repo --skill ya-esta", "comandos": [["npx", "skills", "add", "owner/repo", "--skill", "ya-esta"]] } },' +
    '{ "tipo": "plugin", "nombre": "plug", "donde": ["~/.claude/plugins"], "origen": { "fuente": "plugin" }, "instalar": { "pista": "/plugin marketplace add o/m ; /plugin install plug@m", "comandos": [["claude", "plugin", "marketplace", "add", "o/m"], ["claude", "plugin", "install", "plug@m"]] } },' +
    '{ "tipo": "skill", "nombre": "mala", "donde": ["~/.claude/skills"], "origen": { "fuente": "x" }, "instalar": { "pista": "x", "comandos": [["npx", "x&calc"], ["powershell", "-c", "calc"]] } },' +
    '{ "tipo": "skill", "nombre": "solo-manual", "donde": ["~/.claude/skills"], "origen": { "fuente": "frontmatter" }, "instalar": { "pista": "manual", "comandos": [] } }' +
    '] }'
    Put (Join-Path $pv 'skills-terceros.json') $terceros

    $h10 = Join-Path $tmp 'h10'; $u10 = Join-Path $tmp 'u10'; $proy10 = Join-Path $tmp 'mis proyectos'
    [void](New-Item -ItemType Directory -Path $h10); [void](New-Item -ItemType Directory -Path $u10)
    Put (Join-Path $u10 '.claude\skills\ya-esta\SKILL.md') '# ya instalada'
    $antes10 = Get-Tree $u10
    $base10 = @('-HerdrHome', $h10, '-UserHome', $u10, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instalar ($base10 + @('-Proyectos', $proy10, '-Perfil', $pv))
    Assert-Equal $r.Code 0 'exit 0'
    $c10 = Read-Json (Join-Path $h10 'flujo\flujo.json')
    Assert-Equal $c10.reglasDir ($h10 + '\flujo\reglas') 'variable {{HERDR_HOME}} -> la carpeta de Herdr de este equipo'
    Assert-Equal $c10.okfRoot ($proy10 + '\empresa\okf') 'variable {{PROYECTOS}} -> la raiz indicada con -Proyectos (alias de -RaizProyectos)'
    Assert-Equal $c10.extra ($u10 + '\Downloads\x') 'variable %USERPROFILE% -> la carpeta de usuario de este equipo'
    Assert-True (-not ($c10.modelos -is [string]) -and @($c10.modelos).Count -eq 1 -and $c10.modelos[0] -eq 'uno') 'una lista de un solo elemento sigue siendo lista'
    Assert-True (-not (Get-Content -LiteralPath (Join-Path $h10 'flujo\flujo.json') -Raw).Contains('{{')) 'flujo.json sin variables sin resolver'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h10 'flujo\reglas\CLAUDE.md') -Raw) '# reglas vivas del perfil' 'reglas vivas del perfil'
    Assert-Equal (Read-Json (Join-Path $h10 'settings.json')).appearance 'light' 'apariencia de Herdr'
    foreach ($d in '.claude\skills', '.agents\skills') {
        Assert-Equal (Get-Content -LiteralPath (Join-Path $u10 "$d\mi-skill-propia\SKILL.md") -Raw) '# skill propia' "skill propia en ~\$d"
        Assert-Equal (Get-Content -LiteralPath (Join-Path $u10 "$d\mi-skill-propia\references\a.md") -Raw) 'referencia' "referencias de la skill en ~\$d"
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $u10 "$d\mi-skill-propia\.env"))) "seguridad: .env de la skill no se aplica en ~\$d"
    }
    $gs10 = Read-Json (Join-Path $u10 '.gentle-shell\agent\settings.json')
    Assert-Equal $gs10.theme 'mi-tema' 'tema de Gentle Shell (settings.json creado)'
    Assert-True (-not $gs10.PSObject.Properties['defaultProvider']) 'de Gentle Shell solo se aplica la clave theme'
    Assert-True (Test-Path -LiteralPath (Join-Path $u10 '.gentle-shell\agent\themes\mi-tema.json')) 'tema personalizado de Gentle Shell'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h10 'data'))) 'las notas del perfil no se aplican'
    Assert-True ($r.Out -match 'AVISO: flujo.json okfRoot = .+ todavia no existe') 'avisa de la ruta del OKF que aun no existe' $r.Out
    Assert-True ($r.Out -match 'SKILLS DE TERCEROS \(5\)') 'lista las skills de terceros' $r.Out
    Assert-True ($r.Out -match 'tercero-a: npx skills add owner/repo --skill tercero-a') 'pista de reinstalacion con npx' $r.Out
    Assert-True ($r.Out -match 'ya-esta: .+\[ya instalada\]') 'marca la que ya esta instalada' $r.Out
    Assert-True ($r.Out -match 'plug: /plugin marketplace add o/m ; /plugin install plug@m') 'pista de plugin' $r.Out
    Assert-True ($r.Out -match 'solo-manual: manual') 'pista manual' $r.Out
    Assert-True ($r.Out -match 'Para instalarlas ahora: .+-InstalarTerceros') 'indica como instalarlas' $r.Out
    $r = Invoke-Ps $instalar ($base10 + @('-Proyectos', $proy10, '-Perfil', $pv))
    Assert-True ($r.Out -match 'LISTO: 0 instalados') 'aplicar el perfil con variables dos veces no cambia nada' $r.Out

    # -InstalarTerceros ejecuta solo npx / claude / git, con argumentos simples (aqui con "programas" falsos que anotan lo que reciben)
    $shim = Join-Path $tmp 'shim'; $shimLog = Join-Path $tmp 'shim.log'
    Put (Join-Path $shim 'npx.cmd') ('@echo npx %* >> "' + $shimLog + '"' + "`r`n" + '@exit /b 0')
    Put (Join-Path $shim 'claude.cmd') ('@echo claude %* >> "' + $shimLog + '"' + "`r`n" + '@exit /b 0')
    $pathAntes = $env:PATH
    $env:PATH = $shim + ';' + $env:PATH
    try { $r = Invoke-Ps $instalar ($base10 + @('-Proyectos', $proy10, '-Perfil', $pv, '-InstalarTerceros')) }
    finally { $env:PATH = $pathAntes }
    Assert-Equal $r.Code 0 '-InstalarTerceros: exit 0'
    $log = if (Test-Path -LiteralPath $shimLog) { Get-Content -LiteralPath $shimLog -Raw } else { '' }
    Assert-True ($log -match 'npx skills add owner/repo --skill tercero-a') 'ejecuta el comando de la skill de terceros' $log
    Assert-True ($log -match 'claude plugin marketplace add o/m' -and $log -match 'claude plugin install plug@m') 'ejecuta los comandos del plugin' $log
    Assert-True ($log -notmatch 'ya-esta') 'no reinstala la que ya estaba' $log
    Assert-True ($log -notmatch 'calc') 'nunca ejecuta comandos fuera de npx / claude / git ni argumentos con caracteres de shell' $log
    Assert-True ($r.Out -match 'comando rechazado') 'avisa de los comandos rechazados' $r.Out
    Assert-True ($r.Out -match 'TERCEROS: 3 comandos bien, 2 con aviso') 'resumen de terceros' $r.Out
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h10, '-UserHome', $u10)
    Assert-Equal $r.Code 0 'desinstalar con perfil con variables: exit 0'
    Assert-Equal @(Get-Tree $h10).Count 0 'Herdr queda limpio'
    Assert-Equal (Get-Tree $u10) $antes10 'la carpeta de usuario vuelve a su estado (skills propias y tema de Gentle Shell quitados)'

    # un settings.json de Gentle Shell que ya existe: solo cambia la linea del tema y se restaura al desinstalar
    $h11 = Join-Path $tmp 'h11'; $u11 = Join-Path $tmp 'u11'
    [void](New-Item -ItemType Directory -Path $h11); [void](New-Item -ItemType Directory -Path $u11)
    $gsOrig = "{`n  `"defaultProvider`": `"mio`",`n  `"theme`": `"viejo`",`n  `"quietStartup`": true`n}`n"
    Put (Join-Path $u11 '.gentle-shell\agent\settings.json') $gsOrig
    $r = Invoke-Ps $instalar @('-HerdrHome', $h11, '-UserHome', $u11, '-NoInteractivo', '-OmitirComprobaciones', '-Perfil', $pv)
    Assert-Equal $r.Code 0 'settings.json de Gentle Shell existente: exit 0'
    Assert-True ($r.Out -match 'AVISO: sin -RaizProyectos se usa .*Proyectos') 'sin -RaizProyectos y sin preguntar: usa <usuario>\Proyectos y avisa' $r.Out
    Assert-Equal (Read-Json (Join-Path $h11 'flujo\flujo.json')).okfRoot ($u11 + '\Proyectos\empresa\okf') '{{PROYECTOS}} por omision = <usuario>\Proyectos'
    $gs11 = Read-Json (Join-Path $u11 '.gentle-shell\agent\settings.json')
    Assert-Equal $gs11.theme 'mi-tema' 'cambia el tema'
    Assert-Equal $gs11.defaultProvider 'mio' 'conserva tus otras claves de Gentle Shell'
    Assert-Equal $gs11.quietStartup $true 'conserva el resto'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h11, '-UserHome', $u11)
    Assert-Equal (Get-Content -LiteralPath (Join-Path $u11 '.gentle-shell\agent\settings.json') -Raw) $gsOrig 'desinstalar restaura tu settings.json de Gentle Shell tal cual'

    # un perfil que no existe falla sin dejar a medias lo que no se pudo aplicar
    $r = Invoke-Ps $instalar @('-HerdrHome', (Join-Path $tmp 'h7'), '-UserHome', $u6, '-NoInteractivo', '-OmitirComprobaciones', '-Perfil', (Join-Path $tmp 'no-hay-perfil'))
    Assert-Equal $r.Code 1 'perfil inexistente: exit 1'
    Assert-True ($r.Out -match 'ERROR: el perfil no se pudo aplicar') 'perfil inexistente: mensaje' $r.Out
    $r = Invoke-Ps $desinstalar @('-HerdrHome', (Join-Path $tmp 'h7'), '-UserHome', $u6)
    Assert-Equal @(Get-Tree (Join-Path $tmp 'h7')).Count 0 'tras un perfil fallido, desinstalar deja todo limpio'

    # ---- RB4 begin
    # ------------------------------------------------------------------ C-M1: una instalacion fallida no pierde tus originales
    Section 'instalacion interrumpida por un error de escritura (C-M1)'
    $h12 = Join-Path $tmp 'h12'; $u12 = Join-Path $tmp 'u12'
    [void](New-Item -ItemType Directory -Path $u12)
    Put (Join-Path $h12 'mods\es-tabs\main.js') '// version del usuario'
    Put (Join-Path $h12 'themes') 'soy un archivo, no una carpeta'   # themes\crimson-dark.json no se podra escribir
    $before12 = Get-Tree $h12
    $base12 = @('-HerdrHome', $h12, '-UserHome', $u12, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instalar $base12
    Assert-True ($r.Code -ne 0) 'el error de escritura hace fallar la instalacion (exit distinto de 0)' $r.Out
    Assert-True (Test-Path -LiteralPath (Join-Path $h12 'gentle-herdr\instalacion.json')) 'el manifiesto se guarda aunque falle una escritura'
    Assert-True ((Get-Content -LiteralPath (Join-Path $h12 'mods\es-tabs\main.js') -Raw) -ne '// version del usuario') 'es-tabs ya se habia reemplazado antes del error'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h12, '-UserHome', $u12)
    Assert-Equal $r.Code 0 'desinstalar tras la instalacion fallida: exit 0'
    Assert-Equal (Get-Tree $h12) $before12 'tras un fallo a medias, desinstalar devuelve tu original y no deja nada nuestro'

    Section 'archivos ya identicos tambien se anotan (C-M1)'
    $h13 = Join-Path $tmp 'h13'; $u13 = Join-Path $tmp 'u13'
    [void](New-Item -ItemType Directory -Path $h13); [void](New-Item -ItemType Directory -Path $u13)
    $base13 = @('-HerdrHome', $h13, '-UserHome', $u13, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar $base13)
    [System.IO.File]::Delete((Join-Path $h13 'gentle-herdr\instalacion.json'))   # como si la instalacion anterior hubiera muerto antes de guardar
    $r = Invoke-Ps $instalar $base13
    Assert-True ($r.Out -match 'LISTO: 0 instalados') 'los archivos ya estaban: 0 instalados' $r.Out
    Assert-True (Test-Path -LiteralPath (Join-Path $h13 'gentle-herdr\instalacion.json')) 'el manifiesto se vuelve a crear'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h13, '-UserHome', $u13)
    Assert-Equal $r.Code 0 'desinstalar: exit 0'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h13 'mods\es-tabs\main.js'))) 'un archivo identico que ya estaba tambien se quita al desinstalar'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h13 'themes\crimson-dark.json'))) 'otro archivo identico tambien se quita'

    # ------------------------------------------------------------------ C-M2: desinstalar no borra tus *-editado.bak
    Section 'desinstalar conserva tus versiones editadas (C-M2)'
    $h14 = Join-Path $tmp 'h14'; $u14 = Join-Path $tmp 'u14'
    [void](New-Item -ItemType Directory -Path $h14); [void](New-Item -ItemType Directory -Path $u14)
    $base14 = @('-HerdrHome', $h14, '-UserHome', $u14, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar $base14)
    Put (Join-Path $h14 'mods\es-tabs\single.js') '// editado por mi (C-M2)'
    [void](Invoke-Ps $instalar $base14)   # reinstalar guarda tu version en respaldo\NNNN-editado.bak
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h14, '-UserHome', $u14)
    Assert-Equal $r.Code 0 'exit 0'
    $ed14 = Join-Path $h14 'gentle-herdr-editados'
    $bak14 = @(Get-ChildItem -LiteralPath $ed14 -File -ErrorAction SilentlyContinue)
    Assert-Equal $bak14.Count 1 'tu version editada queda en gentle-herdr-editados'
    Assert-True (($bak14.Count -eq 1) -and ((Get-Content -LiteralPath $bak14[0].FullName -Raw) -eq '// editado por mi (C-M2)')) 'con el contenido que habias escrito'
    Assert-True ($r.Out.Contains($ed14)) 'avisa de donde quedo' $r.Out
    Assert-True ($r.Out -match 'single.js') 'dice de que archivo era' $r.Out
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h14 'gentle-herdr'))) 'gentle-herdr se quita'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h14 'mods\es-tabs\single.js'))) 'y el archivo del producto tambien'

    # ------------------------------------------------------------------ C-L5: una tecla que pusimos nosotros y cambia de accion se actualiza
    Section 'tecla anotada en el manifiesto cuya accion cambia en una version nueva (C-L5)'
    $h15 = Join-Path $tmp 'h15'; $u15 = Join-Path $tmp 'u15'
    [void](New-Item -ItemType Directory -Path $h15); [void](New-Item -ItemType Directory -Path $u15)
    $base15 = @('-HerdrHome', $h15, '-UserHome', $u15, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar $base15)
    $kp15 = Join-Path $h15 'keys.json'; $mp15 = Join-Path $h15 'gentle-herdr\instalacion.json'
    $kt = [System.IO.File]::ReadAllText($kp15, $utf8); $mt = [System.IO.File]::ReadAllText($mp15, $utf8)
    # la version "anterior" instalo ctrl-shift-r con otra accion; ctrl-shift-g es una tecla que cambiaste TU a mano
    Assert-True ($kt.Contains('"ctrl-shift-r": "es-tabs.api"')) 'precondicion: keys.json trae ctrl-shift-r'
    [System.IO.File]::WriteAllText($kp15, $kt.Replace('"ctrl-shift-r": "es-tabs.api"', '"ctrl-shift-r": "es-tabs.accion-vieja"').Replace('"ctrl-shift-g": "es-tabs.logs"', '"ctrl-shift-g": "mi.accion"'), $utf8)
    [System.IO.File]::WriteAllText($mp15, [regex]::Replace($mt, '("tecla": "ctrl-shift-r",\s*"valor": )"[^"]*"', '$1"es-tabs.accion-vieja"'), $utf8)
    $r = Invoke-Ps $instalar $base15
    Assert-Equal $r.Code 0 'exit 0'
    $k15 = Read-Json $kp15
    Assert-Equal $k15.'layout:herdr-funky-es'.'ctrl-shift-r' 'es-tabs.api' 'la tecla que pusimos nosotros se actualiza a la accion nueva'
    Assert-True ($r.Out -notmatch "AVISO: 'ctrl-shift-r'") 'y no se dice que "ya es tuya"' $r.Out
    Assert-Equal $k15.'layout:herdr-funky-es'.'ctrl-shift-g' 'mi.accion' 'una tecla que cambiaste tu se sigue respetando'
    Assert-True ($r.Out -match "AVISO: 'ctrl-shift-g'") 'y se avisa' $r.Out
    Assert-True (([System.IO.File]::ReadAllText($mp15, $utf8)) -match '"tecla": "ctrl-shift-r",\s*"valor": "es-tabs.api"') 'el manifiesto recuerda la accion nueva'
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h15, '-UserHome', $u15)
    $k15b = Read-Json $kp15
    Assert-True (-not $k15b.'layout:herdr-funky-es'.PSObject.Properties['ctrl-shift-r']) 'desinstalar quita la tecla actualizada'
    Assert-Equal $k15b.'layout:herdr-funky-es'.'ctrl-shift-g' 'mi.accion' 'y deja la tuya'

    # ------------------------------------------------------------------ C-L6: zip-slip
    Section 'perfil .zip con rutas peligrosas (C-L6)'
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $marcaZip = 'gh-rb4-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
    foreach ($caso in @(@('puntos', '../' + $marcaZip + '.txt'), @('absoluta', 'C:/' + $marcaZip + '.txt'), @('contrabarra', '..\..\' + $marcaZip + '.txt'))) {
        $zp = Join-Path $tmp ('mal-' + $caso[0] + '.zip')
        $zf = [System.IO.Compression.ZipFile]::Open($zp, 'Create')
        foreach ($nom in 'perfil.json', $caso[1]) {
            $en = $zf.CreateEntry($nom)
            $sw = New-Object System.IO.StreamWriter($en.Open())
            $sw.Write('{}'); $sw.Dispose()
        }
        $zf.Dispose()
        $h16 = Join-Path $tmp ('h16-' + $caso[0]); $u16 = Join-Path $tmp ('u16-' + $caso[0])
        [void](New-Item -ItemType Directory -Path $h16); [void](New-Item -ItemType Directory -Path $u16)
        $r = Invoke-Ps $instalar @('-HerdrHome', $h16, '-UserHome', $u16, '-NoInteractivo', '-OmitirComprobaciones', '-RaizProyectos', $tmp, '-Perfil', $zp)
        Assert-Equal $r.Code 1 "zip-slip ($($caso[0])): exit 1"
        Assert-True ($r.Out -match 'ruta peligrosa') "zip-slip ($($caso[0])): mensaje" $r.Out
        Assert-True (-not (Test-Path -LiteralPath (Join-Path ([System.IO.Path]::GetTempPath()) ($marcaZip + '.txt')))) "zip-slip ($($caso[0])): nada se extrae fuera de la carpeta temporal"
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $tmp ($marcaZip + '.txt')))) "zip-slip ($($caso[0])): nada se extrae junto al zip"
        Assert-True (-not (Test-Path -LiteralPath ('C:\' + $marcaZip + '.txt'))) "zip-slip ($($caso[0])): nada en la raiz de C:"
    }

    # ------------------------------------------------------------------ C-L7: archivos que la version anterior instalaba y la nueva ya no trae
    Section 'actualizar quita lo que la version nueva ya no instala (C-L7)'
    $mini = Join-Path $tmp 'mini'
    [void](New-Item -ItemType Directory -Path $mini)
    Copy-Item -LiteralPath $instalar -Destination $mini
    Copy-Item -LiteralPath $desinstalar -Destination $mini
    Copy-Item -LiteralPath (Join-Path $repo 'scripts') -Destination $mini -Recurse
    Put (Join-Path $mini 'herdr-app\mods\m\a.js') '// a'
    Put (Join-Path $mini 'herdr-app\mods\m\viejo.js') '// viejo'
    Put (Join-Path $mini 'herdr-app\mods\m\editado.js') '// editado: version del producto'
    Put (Join-Path $mini 'herdr-app\mods\m\pisado.js') '// pisado: version del producto'
    Put (Join-Path $mini 'herdr-app\mods\viejos\x.js') '// x'
    $h17 = Join-Path $tmp 'h17'; $u17 = Join-Path $tmp 'u17'
    [void](New-Item -ItemType Directory -Path $u17)
    Put (Join-Path $h17 'mods\m\pisado.js') '// original del usuario'
    Put (Join-Path $h17 'mods\mio\main.js') '// mod del usuario'
    $base17 = @('-HerdrHome', $h17, '-UserHome', $u17, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps (Join-Path $mini 'instalar.ps1') $base17
    Assert-Equal $r.Code 0 'v1: exit 0'
    Assert-True (Test-Path -LiteralPath (Join-Path $h17 'mods\m\viejo.js')) 'v1 instala viejo.js'
    Put (Join-Path $h17 'mods\m\editado.js') '// editado por el usuario'
    # la version nueva ya no trae viejo.js, editado.js, pisado.js ni mods\viejos\x.js
    foreach ($q in 'mods\m\viejo.js', 'mods\m\editado.js', 'mods\m\pisado.js', 'mods\viejos\x.js') { [System.IO.File]::Delete((Join-Path $mini ('herdr-app\' + $q))) }
    [void][System.IO.Directory]::Delete((Join-Path $mini 'herdr-app\mods\viejos'))
    $r = Invoke-Ps (Join-Path $mini 'instalar.ps1') $base17
    Assert-Equal $r.Code 0 'v2: exit 0'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h17 'mods\m\viejo.js'))) 'v2 quita el archivo que ya no trae'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h17 'mods\viejos'))) 'y la carpeta que queda vacia'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $h17 'mods\m\editado.js'))) 'quita tambien el que habias editado...'
    $ed17 = @(Get-ChildItem -LiteralPath (Join-Path $h17 'gentle-herdr\respaldo') -Filter '*-editado.bak' -ErrorAction SilentlyContinue)
    Assert-True (($ed17.Count -eq 1) -and ((Get-Content -LiteralPath $ed17[0].FullName -Raw) -eq '// editado por el usuario')) '...pero antes guarda tu version en respaldo' ($ed17.Count)
    Assert-True ($r.Out -match 'habias editado .*editado\.js') 'y avisa' $r.Out
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h17 'mods\m\pisado.js') -Raw) '// original del usuario' 'si el archivo habia reemplazado uno tuyo, vuelve tu original'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h17 'mods\m\a.js') -Raw) '// a' 'lo que sigue en la version nueva se conserva'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $h17 'mods\mio\main.js') -Raw) '// mod del usuario' 'tus mods no se tocan'
    $m17 = [System.IO.File]::ReadAllText((Join-Path $h17 'gentle-herdr\instalacion.json'), $utf8)
    Assert-True (-not $m17.Contains('viejo.js') -and -not $m17.Contains('x.js')) 'el manifiesto ya no lista lo quitado'
    $r = Invoke-Ps (Join-Path $mini 'desinstalar.ps1') @('-HerdrHome', $h17, '-UserHome', $u17)
    Assert-Equal $r.Code 0 'desinstalar tras actualizar: exit 0'

    # ------------------------------------------------------------------ gentle-unico T7 (S11): paquete de equipo
    Section 'equipo: la plantilla publica va vacia y con el formato'
    $plant = Join-Path $repo 'equipo-plantilla'
    Assert-True (Test-Path -LiteralPath (Join-Path $plant 'equipo.json')) 'plantilla: equipo.json'
    if (Test-Path -LiteralPath (Join-Path $plant 'equipo.json')) {
        $pe = Read-Json (Join-Path $plant 'equipo.json')
        Assert-True ([bool]$pe.nombre -and [bool]$pe.version) 'plantilla: equipo.json trae nombre y version'
    }
    Assert-True (Test-Path -LiteralPath (Join-Path $plant 'reglas\auditor-reglas.json')) 'plantilla: reglas\auditor-reglas.json'
    if (Test-Path -LiteralPath (Join-Path $plant 'reglas\auditor-reglas.json')) {
        $pr = Read-Json (Join-Path $plant 'reglas\auditor-reglas.json')
        Assert-True (@($pr.reglas).Count -ge 1 -and -not (@($pr.reglas | Where-Object { -not $_.id -or -not $_.tipo -or -not $_.ruta -or [string]$_.ruta -match '\.\.|^/|^[A-Za-z]:|\.env' })).Count) 'plantilla: reglas de ejemplo genericas y validas para Cumplimiento'
    }
    Assert-True (Test-Path -LiteralPath (Join-Path $plant 'perfil-gentle.json')) 'plantilla: perfil-gentle.json'
    if (Test-Path -LiteralPath (Join-Path $plant 'perfil-gentle.json')) {
        $pp = (Read-Json (Join-Path $plant 'perfil-gentle.json')).profiles.Flujo
        Assert-Equal ($pp.orchestrator.model + '/' + $pp.orchestrator.thinking) 'anthropic/claude-opus-5-5/high' 'plantilla: orquestador opus high'
        Assert-Equal ($pp.'gentle-ai-worker'.model + '/' + $pp.'gentle-ai-worker'.thinking) 'anthropic/claude-sonnet-5-5/high' 'plantilla: workers sonnet high'
        Assert-Equal ($pp.'gentle-ai-explore'.model + '/' + $pp.'gentle-ai-explore'.thinking) 'anthropic/claude-haiku-5-5/low' 'plantilla: explore haiku low'
        Assert-Equal ($pp.'gentle-ai-verify'.model + '/' + $pp.'gentle-ai-verify'.thinking) 'anthropic/claude-sonnet-5-5/medium' 'plantilla: verify sonnet medium'
    }
    Assert-Equal @(Get-ChildItem -LiteralPath (Join-Path $plant 'skills') -Recurse -File -Filter 'SKILL.md' -ErrorAction SilentlyContinue).Count 0 'plantilla: sin skills de empresa (SKILL.md)'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $repo 'equipo'))) 'el repositorio no trae una carpeta equipo\ (el paquete real es privado)'

    Section 'equipo: -Equipo con un paquete de prueba'
    $miniE = Join-Path $tmp 'miniE'
    [void](New-Item -ItemType Directory -Path $miniE)
    Copy-Item -LiteralPath $instalar -Destination $miniE
    Copy-Item -LiteralPath $desinstalar -Destination $miniE
    Copy-Item -LiteralPath (Join-Path $repo 'scripts') -Destination $miniE -Recurse
    Put (Join-Path $miniE 'herdr-app\mods\m\a.js') '// a'
    $instE = Join-Path $miniE 'instalar.ps1'; $desE = Join-Path $miniE 'desinstalar.ps1'
    function New-Pack([string]$dir, [string]$regla = 'Reglas Demo') {
        Put (Join-Path $dir 'equipo.json') '{ "nombre": "Equipo Demo", "version": "1.0.0" }'
        Put (Join-Path $dir 'reglas\auditor-reglas.json') ('{ "nombre": "' + $regla + '", "version": "1", "reglas": [ { "id": "readme", "titulo": "README", "tipo": "existe", "ruta": "README.md" } ] }')
        Put (Join-Path $dir 'skills\demo-skill\SKILL.md') '# skill de la empresa'
        Put (Join-Path $dir 'skills\demo-skill\ref\notas.md') 'notas de la skill'
        Put (Join-Path $dir 'skills\demo-skill\.env') 'SECRETO=1'
        Put (Join-Path $dir 'skills\LEEME.md') 'no es una skill'
        Put (Join-Path $dir 'perfil-gentle.json') '{ "kind": "gentle-pi.agent_model_profiles", "version": 1, "profiles": { "Flujo": { "orchestrator": { "model": "anthropic/claude-opus-5-5", "thinking": "high" }, "gentle-ai-worker": { "model": "anthropic/claude-sonnet-5-5", "thinking": "high" } } } }'
        Put (Join-Path $dir 'herdr\keys.extra.json') '{ "layout:herdr-funky-es": { "ctrl-shift-u": "equipo.accion" } }'
    }
    $gsRel = 'AppData\Local\gentle-shell\config\gentle-ai\profiles.json'
    $gsOrig = "{`n  `"kind`": `"gentle-pi.agent_model_profiles`",`n  `"version`": 1,`n  `"profiles`": {`n    `"current`": {`n      `"orchestrator`": { `"model`": `"anthropic/m-a`", `"thinking`": `"high`" }`n    }`n  },`n  `"active`": `"current`"`n}`n"
    $pk = Join-Path $tmp 'pack'
    New-Pack $pk
    $hE = Join-Path $tmp 'hE'; $uE = Join-Path $tmp 'uE'
    [void](New-Item -ItemType Directory -Path $hE); [void](New-Item -ItemType Directory -Path $uE)
    Put (Join-Path $uE $gsRel) $gsOrig
    $gsHash = (Get-FileHash -LiteralPath (Join-Path $uE $gsRel) -Algorithm SHA256).Hash
    $baseE = @('-HerdrHome', $hE, '-UserHome', $uE, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instE ($baseE + @('-Equipo', $pk))
    Assert-Equal $r.Code 0 'exit 0'
    Assert-True ($r.Out -match 'EQUIPO .+Equipo Demo.+ 1.0.0') 'anuncia el paquete (nombre y version)' $r.Out
    Assert-Equal (Get-Content -LiteralPath (Join-Path $hE 'equipo\equipo.json') -Raw -ErrorAction SilentlyContinue) (Get-Content -LiteralPath (Join-Path $pk 'equipo.json') -Raw) 'el paquete queda copiado en <Herdr>\equipo'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $uE '.agents\skills\demo-skill\SKILL.md') -Raw -ErrorAction SilentlyContinue) '# skill de la empresa' 'la skill de empresa se instala en ~\.agents\skills'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $uE '.agents\skills\demo-skill\ref\notas.md') -Raw -ErrorAction SilentlyContinue) 'notas de la skill' 'y sus archivos de apoyo'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $uE '.agents\skills\demo-skill\.env'))) 'un .env dentro de una skill nunca se instala'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $uE '.agents\skills\LEEME.md'))) 'lo que no es una skill (sin SKILL.md) no se instala'
    $gs = Read-Json (Join-Path $uE $gsRel)
    Assert-Equal ($gs.profiles.Flujo.orchestrator.model + '/' + $gs.profiles.Flujo.orchestrator.thinking) 'anthropic/claude-opus-5-5/high' 'el perfil «Flujo» se mezcla en profiles.json'
    Assert-Equal $gs.profiles.current.orchestrator.model 'anthropic/m-a' 'el perfil que ya tenias sigue igual'
    Assert-Equal $gs.active 'current' 'el perfil activo no cambia'
    $bakE = @(Get-Baks (Join-Path $uE $gsRel))
    Assert-Equal $bakE.Count 1 'un respaldo profiles.json.bak-before-gu7-<fecha> (T9: con marca de hora)'
    Assert-Equal $(if ($bakE.Count) { Get-Content -LiteralPath $bakE[0].FullName -Raw } else { '' }) $gsOrig 'el respaldo de profiles.json trae el original'
    Assert-True ([System.IO.File]::ReadAllText((Join-Path $hE 'gentle-herdr\instalacion.json'), $utf8) -match 'bak-before-gu7-\d{14}') 'el manifiesto recuerda el respaldo con marca de hora'
    Assert-Equal (Read-Json (Join-Path $hE 'flujo\auditor-reglas.local.json')).nombre 'Reglas Demo' 'Cumplimiento: flujo\auditor-reglas.local.json = reglas del paquete'
    Assert-True ($r.Out -match 'auditor-reglas\.local\.json') 'el informe dice donde quedaron las reglas' $r.Out
    Assert-Equal (Read-Json (Join-Path $hE 'keys.json')).'layout:herdr-funky-es'.'ctrl-shift-u' 'equipo.accion' 'herdr\keys.extra.json se mezcla en keys.json'
    $treeH = Get-Tree $hE; $treeU = Get-Tree $uE

    Section 'equipo: idempotente'
    $r = Invoke-Ps $instE ($baseE + @('-Equipo', $pk))
    Assert-Equal $r.Code 0 'segunda ejecucion: exit 0'
    Assert-True ($r.Out -match 'LISTO: 0 instalados') 'segunda ejecucion: 0 instalados' $r.Out
    Assert-Equal (Get-Tree $hE) $treeH 'carpeta de Herdr byte a byte igual'
    Assert-Equal (Get-Tree $uE) $treeU 'carpeta de usuario byte a byte igual (perfil y respaldo incluidos)'

    Section 'equipo: -ActualizarEquipo'
    New-Pack $pk 'Reglas Demo v2'
    Put (Join-Path $pk 'skills\otra-skill\SKILL.md') '# otra'
    $r = Invoke-Ps $instE ($baseE + @('-ActualizarEquipo'))
    Assert-Equal $r.Code 0 'actualizar: exit 0'
    Assert-Equal (Read-Json (Join-Path $hE 'flujo\auditor-reglas.local.json')).nombre 'Reglas Demo v2' 'actualizar: las reglas nuevas llegan a Cumplimiento'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $uE '.agents\skills\otra-skill\SKILL.md') -Raw -ErrorAction SilentlyContinue) '# otra' 'actualizar: la skill nueva se instala'
    [System.IO.File]::Delete((Join-Path $pk 'skills\otra-skill\SKILL.md'))
    $r = Invoke-Ps $instE ($baseE + @('-ActualizarEquipo'))
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $uE '.agents\skills\otra-skill\SKILL.md'))) 'actualizar: la skill que el paquete ya no trae se quita'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $hE 'equipo\skills\otra-skill\SKILL.md'))) 'actualizar: la copia en equipo\ sigue al paquete'
    New-Pack $pk

    Section 'equipo: desinstalar limpia lo que dice el manifiesto'
    $r = Invoke-Ps $desE @('-HerdrHome', $hE, '-UserHome', $uE)
    Assert-Equal $r.Code 0 'exit 0'
    Assert-Equal @(Get-Tree $hE).Count 0 'Herdr: no queda nada (ni equipo\, ni reglas, ni teclas, ni manifiesto)'
    Assert-Equal @(@(Get-Tree $uE | ForEach-Object { $_.Split('|')[0] }) | Sort-Object) @(@(((Split-Path -Parent $gsRel).Replace('\', '/') + '/' + $bakE[0].Name), $gsRel.Replace('\', '/')) | Sort-Object) 'usuario: solo queda profiles.json y su respaldo (sin skills)'
    Assert-Equal (Get-FileHash -LiteralPath (Join-Path $uE $gsRel) -Algorithm SHA256).Hash $gsHash 'profiles.json vuelve byte a byte al original'

    Section 'equipo: un perfil con el mismo nombre no se pisa sin -Forzar'
    $hF = Join-Path $tmp 'hF'; $uF = Join-Path $tmp 'uF'
    [void](New-Item -ItemType Directory -Path $hF); [void](New-Item -ItemType Directory -Path $uF)
    $gsMio = $gsOrig.Replace('"current": {', '"Flujo": { "orchestrator": { "model": "anthropic/mio", "thinking": "low" } },' + "`n    `"current`": {")
    Put (Join-Path $uF $gsRel) $gsMio
    $hashMio = (Get-FileHash -LiteralPath (Join-Path $uF $gsRel) -Algorithm SHA256).Hash
    $baseF = @('-HerdrHome', $hF, '-UserHome', $uF, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instE ($baseF + @('-Equipo', $pk))
    Assert-Equal $r.Code 0 'exit 0 (el resto del paquete se aplica)'
    Assert-True ($r.Out -match 'AVISO: .*Flujo.*-Forzar') 'avisa que «Flujo» ya existe y como forzarlo' $r.Out
    Assert-Equal (Get-FileHash -LiteralPath (Join-Path $uF $gsRel) -Algorithm SHA256).Hash $hashMio 'profiles.json no se toca'
    Assert-True (Test-Path -LiteralPath (Join-Path $uF '.agents\skills\demo-skill\SKILL.md')) 'las skills si se instalan'
    $r = Invoke-Ps $instE ($baseF + @('-Equipo', $pk, '-Forzar'))
    Assert-Equal $r.Code 0 '-Forzar: exit 0'
    Assert-Equal (Read-Json (Join-Path $uF $gsRel)).profiles.Flujo.orchestrator.model 'anthropic/claude-opus-5-5' '-Forzar: el perfil del paquete reemplaza al tuyo'
    Assert-Equal (@(Get-Baks (Join-Path $uF $gsRel)) | Select-Object -First 1 | ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw }) $gsMio 'y tu profiles.json queda respaldado'
    $r = Invoke-Ps $desE @('-HerdrHome', $hF, '-UserHome', $uF)
    Assert-Equal $r.Code 0 'desinstalar: exit 0'
    Assert-Equal (Get-FileHash -LiteralPath (Join-Path $uF $gsRel) -Algorithm SHA256).Hash $hashMio 'desinstalar devuelve tu perfil «Flujo» original'

    Section 'equipo: respeta tus skills, reglas y carpeta equipo\ y las devuelve al desinstalar'
    $hG = Join-Path $tmp 'hG'; $uG = Join-Path $tmp 'uG'
    [void](New-Item -ItemType Directory -Path $hG); [void](New-Item -ItemType Directory -Path $uG)
    Put (Join-Path $uG '.agents\skills\demo-skill\SKILL.md') '# mia'
    Put (Join-Path $hG 'flujo\auditor-reglas.local.json') '{ "nombre": "mias", "reglas": [] }'
    Put (Join-Path $hG 'equipo\mio.txt') 'mi carpeta'
    $baseG = @('-HerdrHome', $hG, '-UserHome', $uG, '-NoInteractivo', '-OmitirComprobaciones')
    $r = Invoke-Ps $instE ($baseG + @('-Equipo', $pk))
    Assert-Equal $r.Code 1 'una carpeta equipo\ ajena sin -Forzar: exit 1'
    Assert-True ($r.Out -match 'ERROR: .*equipo.*-Forzar') 'dice que usar -Forzar' $r.Out
    Assert-Equal (Get-Content -LiteralPath (Join-Path $hG 'equipo\mio.txt') -Raw) 'mi carpeta' 'tu carpeta no se toca'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $uG '.agents\skills\demo-skill\SKILL.md') -Raw) '# mia' 'ni tu skill (no se instalo nada)'
    $r = Invoke-Ps $instE ($baseG + @('-Equipo', $pk, '-Forzar'))
    Assert-Equal $r.Code 0 '-Forzar: exit 0'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $hG 'equipo.bak-before-gu7\mio.txt') -Raw -ErrorAction SilentlyContinue) 'mi carpeta' 'tu carpeta queda en equipo.bak-before-gu7'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $uG '.agents\skills\demo-skill\SKILL.md') -Raw) '# skill de la empresa' 'la skill del paquete reemplaza a la tuya (con respaldo)'
    Assert-Equal (Read-Json (Join-Path $hG 'flujo\auditor-reglas.local.json')).nombre 'Reglas Demo' 'las reglas del paquete reemplazan a las tuyas (con respaldo)'
    Assert-True ($r.Out -match 'AVISO: .*perfil.*profiles\.json') 'sin profiles.json de Gentle Shell: avisa y sigue' $r.Out
    $r = Invoke-Ps $desE @('-HerdrHome', $hG, '-UserHome', $uG)
    Assert-Equal $r.Code 0 'desinstalar: exit 0'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $uG '.agents\skills\demo-skill\SKILL.md') -Raw) '# mia' 'vuelve tu skill'
    Assert-Equal (Read-Json (Join-Path $hG 'flujo\auditor-reglas.local.json')).nombre 'mias' 'vuelven tus reglas'
    Assert-Equal (Get-Content -LiteralPath (Join-Path $hG 'equipo\mio.txt') -Raw -ErrorAction SilentlyContinue) 'mi carpeta' 'vuelve tu carpeta equipo\'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $hG 'equipo.bak-before-gu7'))) 'y no queda equipo.bak-before-gu7'

    Section 'equipo: un paquete no valido no toca nada'
    $hH = Join-Path $tmp 'hH'; $uH = Join-Path $tmp 'uH'
    [void](New-Item -ItemType Directory -Path $hH); [void](New-Item -ItemType Directory -Path $uH)
    $baseH = @('-HerdrHome', $hH, '-UserHome', $uH, '-NoInteractivo', '-OmitirComprobaciones')
    $vacio = Join-Path $tmp 'pack-vacio'
    Put (Join-Path $vacio 'LEEME.md') 'x'
    $r = Invoke-Ps $instE ($baseH + @('-Equipo', $vacio))
    Assert-Equal $r.Code 1 'sin equipo.json: exit 1'
    Assert-True ($r.Out -match 'ERROR: .*equipo\.json') 'dice que falta equipo.json' $r.Out
    $malo = Join-Path $tmp 'pack-malo'
    New-Pack $malo
    Put (Join-Path $malo 'reglas\auditor-reglas.json') '{oops'
    $r = Invoke-Ps $instE ($baseH + @('-Equipo', $malo))
    Assert-Equal $r.Code 1 'reglas con JSON roto: exit 1'
    Assert-True ($r.Out -match 'ERROR: .*auditor-reglas\.json') 'dice cual archivo esta roto' $r.Out
    $r = Invoke-Ps $instE ($baseH + @('-Equipo', (Join-Path $tmp 'no-existe')))
    Assert-Equal $r.Code 1 'ruta que no existe: exit 1'
    $r = Invoke-Ps $instE ($baseH + @('-ActualizarEquipo'))
    Assert-Equal $r.Code 1 '-ActualizarEquipo sin equipo instalado: exit 1'
    Assert-True ($r.Out -match 'ERROR: .*-Equipo') 'dice que hace falta -Equipo' $r.Out
    Assert-Equal @(Get-Tree $hH).Count 0 'ninguno de los intentos fallidos dejo nada instalado'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $uH '.agents'))) 'ni skills'

    Section 'equipo: URL git (git simulado, sin red)'
    $fakeGit = Join-Path $tmp 'fakegit'
    [void](New-Item -ItemType Directory -Path $fakeGit)
    $gitLog = Join-Path $tmp 'git.log'
    $cmdTxt = "@echo off`r`necho %*>>`"%GH_FAKE_LOG%`"`r`nif `"%1`"==`"clone`" (xcopy /e /i /q /y `"%GH_FAKE_PACK%`" `"%5`" >nul & mkdir `"%5\.git`" >nul 2>&1 & exit /b 0)`r`nif `"%1`"==`"-C`" if `"%3`"==`"pull`" (xcopy /e /i /q /y `"%GH_FAKE_PACK%`" `"%2`" >nul & exit /b 0)`r`nexit /b 1`r"
    [System.IO.File]::WriteAllText((Join-Path $fakeGit 'git.cmd'), $cmdTxt, $utf8)
    $pathAntes = $env:PATH
    $env:PATH = $fakeGit + ';' + $env:PATH
    $env:GH_FAKE_LOG = $gitLog; $env:GH_FAKE_PACK = $pk
    try {
        $hU = Join-Path $tmp 'hU'; $uU = Join-Path $tmp 'uU'
        [void](New-Item -ItemType Directory -Path $hU); [void](New-Item -ItemType Directory -Path $uU)
        $baseU = @('-HerdrHome', $hU, '-UserHome', $uU, '-NoInteractivo', '-OmitirComprobaciones')
        $url = 'https://git.example.invalid/org/equipo.git'
        $r = Invoke-Ps $instE ($baseU + @('-Equipo', ('https://usuario:secreto' + '@git.example.invalid/org/equipo.git')))
        Assert-Equal $r.Code 1 'una URL con usuario y clave dentro se rechaza: exit 1'
        Assert-True ($r.Out -match 'ERROR: .*credenciales') 'dice que use tu gestor de credenciales' $r.Out
        Assert-True (-not (Test-Path -LiteralPath $gitLog)) 'y no se llamo a git'
        $r = Invoke-Ps $instE ($baseU + @('-Equipo', $url))
        Assert-Equal $r.Code 0 'URL: exit 0'
        $log = if (Test-Path -LiteralPath $gitLog) { Get-Content -LiteralPath $gitLog -Raw } else { '' }
        Assert-True ($log -match "clone .*$([regex]::Escape($url))") 'se llamo a git clone con la URL' $log
        Assert-Equal (Get-Content -LiteralPath (Join-Path $uU '.agents\skills\demo-skill\SKILL.md') -Raw -ErrorAction SilentlyContinue) '# skill de la empresa' 'URL: la skill se instala'
        $mU = [System.IO.File]::ReadAllText((Join-Path $hU 'gentle-herdr\instalacion.json'), $utf8)
        Assert-True ($mU.Contains($url) -and -not $mU.Contains('secreto')) 'el manifiesto recuerda la URL (sin credenciales)' $mU
        New-Pack $pk 'Reglas por URL'
        $r = Invoke-Ps $instE ($baseU + @('-ActualizarEquipo'))
        Assert-Equal $r.Code 0 'URL: -ActualizarEquipo: exit 0'
        $log = Get-Content -LiteralPath $gitLog -Raw
        Assert-True ($log -match '-C .*equipo pull --ff-only') 'actualizar hace git pull --ff-only en equipo\' $log
        Assert-Equal (Read-Json (Join-Path $hU 'flujo\auditor-reglas.local.json')).nombre 'Reglas por URL' 'URL: las reglas nuevas llegan a Cumplimiento'
        # (T9, S11c) el git pull se hace en una COPIA temporal: un paquete roto no toca la copia viva de equipo\
        $liveRules = Join-Path $hU 'equipo\reglas\auditor-reglas.json'
        $liveTxt = [System.IO.File]::ReadAllText($liveRules, $utf8)
        $logAntes = (Get-Content -LiteralPath $gitLog -Raw)
        Put (Join-Path $pk 'reglas\auditor-reglas.json') '{oops'
        $r = Invoke-Ps $instE ($baseU + @('-ActualizarEquipo'))
        Assert-Equal $r.Code 1 'URL: un paquete roto tras el pull: exit 1'
        Assert-True ($r.Out -match 'ERROR: .*auditor-reglas\.json') 'URL: dice cual archivo esta roto' $r.Out
        Assert-Equal ([System.IO.File]::ReadAllText($liveRules, $utf8)) $liveTxt 'URL: la copia viva de equipo\ no se toca hasta validar el paquete'
        Assert-Equal (Read-Json (Join-Path $hU 'flujo\auditor-reglas.local.json')).nombre 'Reglas por URL' 'URL: Cumplimiento sigue con las reglas anteriores'
        $logNuevo = (Get-Content -LiteralPath $gitLog -Raw).Substring($logAntes.Length)
        Assert-True ($logNuevo -match 'pull --ff-only' -and $logNuevo -notmatch [regex]::Escape("-C $(Join-Path $hU 'equipo') pull")) 'URL: el pull se hizo en una copia temporal, no en equipo\' $logNuevo
        Assert-True (-not (Get-ChildItem -LiteralPath ([System.IO.Path]::GetTempPath()) -Directory -Filter 'gh-equipo-*' -ErrorAction SilentlyContinue)) 'URL: no queda la copia temporal'
        New-Pack $pk 'Reglas por URL'

        # (T9, S11b) URLs: solo usuario (Azure DevOps) si; usuario:clave o tokens en la URL no
        $chk = Join-Path $tmp 'chk-url.ps1'
        Put $chk ('. "' + (Join-Path $repo 'scripts\comun.ps1') + '"' + "`n" + '. "' + (Join-Path $repo 'scripts\equipo.ps1') + '"' + "`n" + 'foreach ($u in $args) { Write-Output (("{0}`t{1}" -f [int](Test-UrlConCredenciales $u), $u)) }')
        $azure = 'https://org' + '@dev.azure.com/org/proj/_git/repo'
        $okUrls = @($azure, 'https://dev.azure.com/org/proj/_git/repo', $url, 'ssh://git' + '@git.example.invalid/org/equipo.git', 'git' + '@git.example.invalid:org/equipo.git', ($url + '?ref=main'))
        $malUrls = @(('https://usuario:secreto' + '@git.example.invalid/org/equipo.git'), ('https://:clave' + '@git.example.invalid/x.git'), ('ssh://usuario:clave' + '@git.example.invalid/x.git'),
            ($url + '?token=abc123'), ($url + '?access_token=abc123'), ($url + '?private_token=abc123'), ($url + '?sig=abc123'), ($url + '?ref=main&sig=abc123'), ($url + '#access_token=abc123'),
            ('https://ghp_' + ('a' * 30) + '@github.com/org/repo.git'))
        $rc = Invoke-Ps $chk ($okUrls + $malUrls)
        $rcMap = @{}
        foreach ($l in ($rc.Out -split "`n")) { $p = $l.TrimEnd("`r") -split "`t", 2; if ($p.Count -eq 2) { $rcMap[$p[1]] = $p[0] } }
        foreach ($u in $okUrls) { Assert-Equal $rcMap[$u] '0' "URL aceptada: $($u -replace '[A-Za-z0-9_]{25,}', '<token>')" }
        foreach ($u in $malUrls) { Assert-Equal $rcMap[$u] '1' "URL rechazada: $($u -replace '[A-Za-z0-9_]{25,}', '<token>')" }
        $logAntes = (Get-Content -LiteralPath $gitLog -Raw)
        $r = Invoke-Ps $instE ($baseU + @('-Equipo', ($url + '?token=abc123')))
        Assert-Equal $r.Code 1 'URL con ?token=: exit 1'
        Assert-True ($r.Out -match 'ERROR: .*credenciales.*token') 'URL con ?token=: mensaje claro (credenciales, token)' $r.Out
        $r = Invoke-Ps $instE ($baseU + @('-Equipo', ('https://usuario:secreto' + '@git.example.invalid/org/equipo.git')))
        Assert-True ($r.Out -match 'ERROR: .*credenciales.*usuario:clave|ERROR: .*credenciales.*clave') 'URL usuario:clave: mensaje claro' $r.Out
        Assert-Equal (Get-Content -LiteralPath $gitLog -Raw) $logAntes 'las URL rechazadas no llaman a git'
        $hV = Join-Path $tmp 'hV'; $uV = Join-Path $tmp 'uV'
        [void](New-Item -ItemType Directory -Path $hV); [void](New-Item -ItemType Directory -Path $uV)
        $r = Invoke-Ps $instE @('-HerdrHome', $hV, '-UserHome', $uV, '-NoInteractivo', '-OmitirComprobaciones', '-Equipo', $azure)
        Assert-Equal $r.Code 0 'URL de Azure DevOps (https://usuario@host/...): exit 0'
        Assert-True ((Get-Content -LiteralPath $gitLog -Raw) -match "clone .*$([regex]::Escape($azure))") 'Azure DevOps: se llamo a git clone con la URL' $r.Out
        $r = Invoke-Ps $desE @('-HerdrHome', $hV, '-UserHome', $uV)
        Assert-Equal @(Get-Tree $hV).Count 0 'Azure DevOps: desinstalar deja Herdr limpio'

        $r = Invoke-Ps $desE @('-HerdrHome', $hU, '-UserHome', $uU)
        Assert-Equal $r.Code 0 'URL: desinstalar: exit 0'
        Assert-Equal @(Get-Tree $hU).Count 0 'URL: no queda nada en Herdr'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $uU '.agents'))) 'URL: ni skills'
    }
    finally { $env:PATH = $pathAntes; $env:GH_FAKE_LOG = $null; $env:GH_FAKE_PACK = $null }

    # ------------------------------------------------------------------ gentle-unico T9 (S1): teclas que la version nueva ya no trae
    Section 'teclas que una version anterior instalo y esta ya no trae (T9, S1)'
    $h18 = Join-Path $tmp 'h18'; $u18 = Join-Path $tmp 'u18'
    [void](New-Item -ItemType Directory -Path $h18); [void](New-Item -ItemType Directory -Path $u18)
    $base18 = @('-HerdrHome', $h18, '-UserHome', $u18, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar $base18)
    $kp18 = Join-Path $h18 'keys.json'; $mp18 = Join-Path $h18 'gentle-herdr\instalacion.json'
    # la version 1.1.0 instalo ctrl-shift-a (es-tabs.flujo) y ctrl-shift-y (es-tabs.flujo-claude); TU cambiaste ctrl-shift-y a mano
    $k18 = [System.IO.File]::ReadAllText($kp18, $utf8)
    [System.IO.File]::WriteAllText($kp18, $k18.Replace('"layout:herdr-funky-es": {', '"layout:herdr-funky-es": {' + "`n" + '    "ctrl-shift-a": "es-tabs.flujo",' + "`n" + '    "ctrl-shift-y": "mi.accion",'), $utf8)
    $m18 = [System.IO.File]::ReadAllText($mp18, $utf8)
    [System.IO.File]::WriteAllText($mp18, $m18.Replace('"claves": [', '"claves": [{ "seccion": "layout:herdr-funky-es", "tecla": "ctrl-shift-a", "valor": "es-tabs.flujo" }, { "seccion": "layout:herdr-funky-es", "tecla": "ctrl-shift-y", "valor": "es-tabs.flujo-claude" },'), $utf8)
    $r = Invoke-Ps $instalar $base18
    Assert-Equal $r.Code 0 'exit 0'
    $k18 = Read-Json $kp18
    Assert-True (-not $k18.'layout:herdr-funky-es'.PSObject.Properties['ctrl-shift-a']) 'la tecla de la version anterior que sigue valiendo lo instalado se quita'
    Assert-True ($r.Out -match "retirada.*'ctrl-shift-a'") 'y se informa' $r.Out
    Assert-Equal $k18.'layout:herdr-funky-es'.'ctrl-shift-y' 'mi.accion' 'la que cambiaste tu se conserva'
    Assert-True ($r.Out -match "AVISO: 'ctrl-shift-y'.*mi\.accion") 'y se avisa de que ya no se instala' $r.Out
    Assert-Equal $k18.'layout:herdr-funky-es'.'ctrl-shift-r' 'es-tabs.api' 'las teclas que si trae la version nueva siguen'
    $m18 = [System.IO.File]::ReadAllText($mp18, $utf8)
    Assert-True (-not $m18.Contains('ctrl-shift-a') -and -not $m18.Contains('ctrl-shift-y')) 'el manifiesto ya no lista ninguna de las dos'
    $r = Invoke-Ps $instalar $base18
    Assert-True ($r.Out -match 'LISTO: 0 instalados' -and $r.Out -notmatch "'ctrl-shift-y'") 'reinstalar: nada que hacer ni avisos repetidos' $r.Out
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $h18, '-UserHome', $u18)
    $k18b = Read-Json $kp18
    Assert-Equal (($k18b.'layout:herdr-funky-es'.PSObject.Properties | ForEach-Object { $_.Name + '=' + $_.Value }) -join ';') 'ctrl-shift-y=mi.accion' 'desinstalar: solo queda tu tecla'

    # PRESERVE: las teclas del paquete de equipo no se quitan al reinstalar el producto sin -Equipo
    $h19 = Join-Path $tmp 'h19'; $u19 = Join-Path $tmp 'u19'
    [void](New-Item -ItemType Directory -Path $h19); [void](New-Item -ItemType Directory -Path $u19)
    $base19 = @('-HerdrHome', $h19, '-UserHome', $u19, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instalar ($base19 + @('-Equipo', $pk)))
    Assert-Equal (Read-Json (Join-Path $h19 'keys.json')).'layout:herdr-funky-es'.'ctrl-shift-u' 'equipo.accion' 'precondicion: tecla del paquete de equipo instalada'
    [void](Invoke-Ps $instalar $base19)
    Assert-Equal (Read-Json (Join-Path $h19 'keys.json')).'layout:herdr-funky-es'.'ctrl-shift-u' 'equipo.accion' 'reinstalar el producto sin -Equipo conserva las teclas del equipo'
    # y -ActualizarEquipo quita la tecla que el paquete ya no trae
    [System.IO.File]::Delete((Join-Path $pk 'herdr\keys.extra.json'))
    $r = Invoke-Ps $instalar ($base19 + @('-ActualizarEquipo'))
    Assert-True (-not (Read-Json (Join-Path $h19 'keys.json')).'layout:herdr-funky-es'.PSObject.Properties['ctrl-shift-u']) '-ActualizarEquipo: la tecla que el paquete ya no trae se quita' $r.Out
    New-Pack $pk
    [void](Invoke-Ps $desinstalar @('-HerdrHome', $h19, '-UserHome', $u19))
    Assert-Equal @(Get-Tree $h19).Count 0 'desinstalar: Herdr limpio'

    # ------------------------------------------------------------------ gentle-unico T9 (S11a): profiles.json y sus respaldos
    Section 'equipo: respaldo nuevo de profiles.json en cada instalacion; desinstalar quita solo los perfiles del equipo (T9, S11a)'
    $hP = Join-Path $tmp 'hP'; $uP = Join-Path $tmp 'uP'
    [void](New-Item -ItemType Directory -Path $hP); [void](New-Item -ItemType Directory -Path $uP)
    $gsP = Join-Path $uP $gsRel
    Put $gsP $gsOrig
    $baseP = @('-HerdrHome', $hP, '-UserHome', $uP, '-NoInteractivo', '-OmitirComprobaciones')
    [void](Invoke-Ps $instE ($baseP + @('-Equipo', $pk)))
    Assert-Equal @(Get-Baks $gsP).Count 1 'vida 1: un respaldo con marca de hora'
    [void](Invoke-Ps $desE @('-HerdrHome', $hP, '-UserHome', $uP))
    Assert-Equal (Get-Content -LiteralPath $gsP -Raw) $gsOrig 'vida 1: desinstalar devuelve profiles.json tal cual (sin otros cambios)'
    # el usuario edita profiles.json entre las dos instalaciones (anade el perfil "mio")
    $gsEdit = $gsOrig.Replace('"current": {', '"mio": { "orchestrator": { "model": "anthropic/m-z", "thinking": "low" } },' + "`n" + '    "current": {')
    Put $gsP $gsEdit
    [void](Invoke-Ps $instE ($baseP + @('-Equipo', $pk)))
    $bakP = @(Get-Baks $gsP)
    Assert-Equal $bakP.Count 2 'vida 2: se crea un respaldo NUEVO (no se reutiliza el anterior)'
    Assert-Equal $(if ($bakP.Count -ge 2) { Get-Content -LiteralPath $bakP[1].FullName -Raw } else { '' }) $gsEdit 'vida 2: el respaldo nuevo trae tu profiles.json editado'
    Assert-True ([System.IO.File]::ReadAllText((Join-Path $hP 'gentle-herdr\instalacion.json'), $utf8).Contains($(if ($bakP.Count -ge 2) { $bakP[1].Name } else { 'x' }))) 'vida 2: el manifiesto recuerda el respaldo nuevo'
    # y editas otra vez estando instalado: desinstalar quita solo «Flujo» por nombre
    $gsLive = [System.IO.File]::ReadAllText($gsP, $utf8)
    [System.IO.File]::WriteAllText($gsP, $gsLive.Replace('"profiles": {', '"profiles": {' + "`n" + '    "otro": { "orchestrator": { "model": "anthropic/m-y", "thinking": "low" } },'), $utf8)
    $r = Invoke-Ps $desE @('-HerdrHome', $hP, '-UserHome', $uP)
    Assert-Equal $r.Code 0 'vida 2: desinstalar: exit 0'
    $pfin = Read-Json $gsP
    Assert-True ($pfin.profiles.PSObject.Properties['mio'] -and $pfin.profiles.PSObject.Properties['otro'] -and $pfin.profiles.PSObject.Properties['current']) 'vida 2: tus perfiles (el de antes y el de ahora) se conservan' (Get-Content -LiteralPath $gsP -Raw)
    Assert-True (-not $pfin.profiles.PSObject.Properties['Flujo']) 'vida 2: el perfil del equipo se quita por nombre'
    Assert-Equal $pfin.active 'current' 'vida 2: el perfil activo no cambia'
    Assert-Equal @(Get-Tree $hP).Count 0 'vida 2: Herdr limpio'

    # ------------------------------------------------------------------ C-L4: version 1.2.0 coherente
    Section 'version 1.2.0 (C-L4)'
    $pkg = Read-Json (Join-Path $repo 'package.json')
    $verInst = [regex]::Match([System.IO.File]::ReadAllText($instalar, $utf8), '(?m)^\$Version = ''([^'']+)''').Groups[1].Value
    $clLines = [System.IO.File]::ReadAllLines((Join-Path $repo 'CHANGELOG.md'), $utf8)
    $iSin = [array]::IndexOf($clLines, '## [Sin publicar]')
    $verCl = ''
    foreach ($l in $clLines) { if ($l -match '^## \[(\d+\.\d+\.\d+)\]') { $verCl = $Matches[1]; break } }
    Assert-Equal $pkg.version '1.2.0' 'package.json: version 1.2.0'
    Assert-Equal $verInst '1.2.0' 'instalar.ps1: $Version 1.2.0'
    Assert-Equal $verCl '1.2.0' 'CHANGELOG: la ultima version numerada es 1.2.0'
    Assert-True ($iSin -ge 0) 'CHANGELOG: hay una seccion [Sin publicar]'
    $sigue = if ($iSin -ge 0) { @($clLines[($iSin + 1)..($clLines.Count - 1)] | Where-Object { $_.Trim() -ne '' }) } else { @() }
    Assert-True ($sigue.Count -gt 0 -and $sigue[0] -match '^## \[1\.2\.0\] \u2014 \d{4}-\d{2}-\d{2}$') 'CHANGELOG: [Sin publicar] queda vacio y justo debajo va [1.2.0] con fecha' ($sigue | Select-Object -First 1)
    Assert-True ([System.IO.File]::ReadAllText((Join-Path $repo 'CHANGELOG.md'), $utf8).Contains('## [1.0.0] ')) 'CHANGELOG: sigue la version 1.0.0'
    # ---- RB4 end

    # ------------------------------------------------------------------ (gentle-unico T48, S22) fuente JetBrains Mono por usuario
    # Registro de prueba propio (nunca las fuentes reales): GENTLE_HERDR_FUENTES_REG apunta a una clave temporal de HKCU que se borra al final.
    $regPrueba = 'HKCU:\Software\gentle-herdr-pruebas-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
    $env:GENTLE_HERDR_FUENTES_REG = $regPrueba + '\Fonts'
    try {
        Section 'fuente: -Fuente instala JetBrains Mono para tu usuario (T48, S22)'
        $hf = Join-Path $tmp 'hf'; $uf = Join-Path $tmp 'uf'; $lf = Join-Path $tmp 'lf'; $zipDir = Join-Path $tmp 'jbm'
        foreach ($d in $hf, $uf, $lf) { [void](New-Item -ItemType Directory -Path $d) }
        foreach ($n in 'JetBrainsMono-Regular.ttf', 'JetBrainsMono-BoldItalic.ttf', 'JetBrainsMonoNL-Regular.ttf') { Put (Join-Path $zipDir "fonts\ttf\$n") "ttf-falso $n" }
        Put (Join-Path $hf 'settings.json') "{`n  `"font_family`": `"Cascadia Mono`",`n  `"font_size`": 12`n}`n"
        $fontsDir = Join-Path $lf 'Microsoft\Windows\Fonts'
        $baseF = @('-HerdrHome', $hf, '-UserHome', $uf, '-LocalAppData', $lf, '-NoInteractivo', '-OmitirComprobaciones')
        $r = Invoke-Ps $instalar ($baseF + @('-Fuente', '-FuenteOrigen', $zipDir))
        Assert-Equal $r.Code 0 'fuente: exit 0'
        Assert-True ($r.Out -match 'OK fuente JetBrains Mono instalada para tu usuario \(2 archivos\)') 'fuente: avisa 2 archivos instalados' $r.Out
        Assert-True (Test-Path -LiteralPath (Join-Path $fontsDir 'JetBrainsMono-Regular.ttf')) 'fuente: Regular copiada a Microsoft\Windows\Fonts del usuario'
        Assert-True (Test-Path -LiteralPath (Join-Path $fontsDir 'JetBrainsMono-BoldItalic.ttf')) 'fuente: BoldItalic copiada'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $fontsDir 'JetBrainsMonoNL-Regular.ttf'))) 'fuente: la variante NL no se instala'
        $reg = Get-ItemProperty -LiteralPath $env:GENTLE_HERDR_FUENTES_REG -ErrorAction SilentlyContinue
        Assert-Equal ([string]$reg.'JetBrains Mono Regular (TrueType)') (Join-Path $fontsDir 'JetBrainsMono-Regular.ttf') 'fuente: registrada en HKCU con su ruta'
        Assert-Equal ([string]$reg.'JetBrains Mono Bold Italic (TrueType)') (Join-Path $fontsDir 'JetBrainsMono-BoldItalic.ttf') 'fuente: nombre de estilo legible (Bold Italic)'
        Assert-Equal (Read-Json (Join-Path $hf 'settings.json')).font_family 'JetBrains Mono' 'fuente: settings.json de Herdr usa JetBrains Mono en la terminal'
        Assert-Equal (Read-Json (Join-Path $hf 'settings.json')).font_size 12 'fuente: el resto de settings.json se conserva'
        $treeF = Get-Tree $lf
        $r = Invoke-Ps $instalar ($baseF + @('-Fuente', '-FuenteOrigen', $zipDir))
        Assert-Equal $r.Code 0 'fuente: segunda ejecucion exit 0'
        Assert-True ($r.Out -match 'OK fuente JetBrains Mono ya instalada') 'fuente: segunda ejecucion la da por instalada' $r.Out
        Assert-Equal (Get-Tree $lf) $treeF 'fuente: idempotente (mismos archivos)'

        Section 'fuente: sin -Fuente solo se comprueba (T48, S22)'
        $hv = Join-Path $tmp 'hv'; $lv = Join-Path $tmp 'lv'
        foreach ($d in $hv, $lv) { [void](New-Item -ItemType Directory -Path $d) }
        Remove-Item -LiteralPath $regPrueba -Recurse -Force -ErrorAction SilentlyContinue
        $r = Invoke-Ps $instalar @('-HerdrHome', $hv, '-UserHome', $uf, '-LocalAppData', $lv, '-NoInteractivo', '-OmitirComprobaciones')
        Assert-Equal $r.Code 0 'comprobar fuente: exit 0'
        Assert-True ($r.Out -match 'AVISO: no se encontro la fuente JetBrains Mono.*-Fuente') 'comprobar fuente: avisa y sugiere -Fuente' $r.Out
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $lv 'Microsoft'))) 'comprobar fuente: no escribe nada sin -Fuente'
        Assert-True (-not (Test-Path -LiteralPath $regPrueba)) 'comprobar fuente: no toca el registro sin -Fuente'

        Section 'fuente: desinstalar quita la fuente, su registro y devuelve settings.json (T48, S22)'
        $r = Invoke-Ps $instalar ($baseF + @('-Fuente', '-FuenteOrigen', $zipDir))
        $r = Invoke-Ps $desinstalar @('-HerdrHome', $hf, '-UserHome', $uf)
        Assert-Equal $r.Code 0 'desinstalar fuente: exit 0'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $fontsDir 'JetBrainsMono-Regular.ttf'))) 'desinstalar fuente: archivo quitado'
        $reg = Get-ItemProperty -LiteralPath $env:GENTLE_HERDR_FUENTES_REG -ErrorAction SilentlyContinue
        Assert-True (-not ($reg -and $reg.PSObject.Properties['JetBrains Mono Regular (TrueType)'])) 'desinstalar fuente: valor de registro quitado'
        Assert-Equal (Read-Json (Join-Path $hf 'settings.json')).font_family 'Cascadia Mono' 'desinstalar fuente: settings.json vuelve a tu fuente'

        Section 'fuente: una fuente que ya tenias no se toca ni se quita (T48, S22)'
        $hp = Join-Path $tmp 'hp'; $lp = Join-Path $tmp 'lp'
        foreach ($d in $hp, $lp) { [void](New-Item -ItemType Directory -Path $d) }
        $mia = Join-Path $lp 'Microsoft\Windows\Fonts\JetBrainsMono-Regular.ttf'
        Put $mia 'mi fuente'
        [void](New-Item -Path $env:GENTLE_HERDR_FUENTES_REG -Force)
        [void](New-ItemProperty -LiteralPath $env:GENTLE_HERDR_FUENTES_REG -Name 'JetBrains Mono Regular (TrueType)' -Value $mia -PropertyType String -Force)
        $r = Invoke-Ps $instalar @('-HerdrHome', $hp, '-UserHome', $uf, '-LocalAppData', $lp, '-NoInteractivo', '-OmitirComprobaciones', '-Fuente', '-FuenteOrigen', $zipDir)
        Assert-True ($r.Out -match 'OK fuente JetBrains Mono ya instalada') 'fuente previa: se da por instalada' $r.Out
        Assert-Equal ([System.IO.File]::ReadAllText($mia, $utf8)) 'mi fuente' 'fuente previa: tu archivo no cambia'
        $r = Invoke-Ps $desinstalar @('-HerdrHome', $hp, '-UserHome', $uf)
        Assert-True (Test-Path -LiteralPath $mia) 'fuente previa: desinstalar no la quita'
        Assert-Equal ([string](Get-ItemProperty -LiteralPath $env:GENTLE_HERDR_FUENTES_REG).'JetBrains Mono Regular (TrueType)') $mia 'fuente previa: su registro sigue'
    }
    finally {
        Remove-Item -LiteralPath $regPrueba -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item Env:\GENTLE_HERDR_FUENTES_REG -ErrorAction SilentlyContinue
    }

    # ------------------------------------------------------------------ (gentle-unico T48, L79/L104) lanzador gentle-shell de WindowsApps con PI_OFFLINE
    Section 'lanzador: -Lanzador escribe el shim de WindowsApps con PI_OFFLINE (T48)'
    $hl = Join-Path $tmp 'hl'; $ll = Join-Path $tmp 'll'
    foreach ($d in $hl, $ll) { [void](New-Item -ItemType Directory -Path $d) }
    $shimL = Join-Path $ll 'Microsoft\WindowsApps\gentle-shell.cmd'
    $baseL = @('-HerdrHome', $hl, '-UserHome', $uf, '-LocalAppData', $ll, '-NoInteractivo', '-OmitirComprobaciones', '-Lanzador')
    $r = Invoke-Ps $instalar $baseL
    Assert-Equal $r.Code 0 'lanzador sin Gentle Shell empaquetado: exit 0'
    Assert-True ($r.Out -match 'AVISO: no existe .*gentle-shell\\bin\\gentle-shell\.cmd') 'lanzador sin Gentle Shell empaquetado: avisa' $r.Out
    Assert-True (-not (Test-Path -LiteralPath $shimL)) 'lanzador sin Gentle Shell empaquetado: no escribe el shim'
    Put (Join-Path $ll 'gentle-shell\bin\gentle-shell.cmd') '@echo off'
    Put $shimL '@echo mi shim'
    $r = Invoke-Ps $instalar $baseL
    Assert-Equal $r.Code 0 'lanzador: exit 0'
    Assert-True ($r.Out -match 'OK lanzador gentle-shell') 'lanzador: avisa' $r.Out
    $shimTxt = [System.IO.File]::ReadAllText($shimL)
    Assert-True ($shimTxt.Contains('if not defined PI_OFFLINE set "PI_OFFLINE=1"')) 'lanzador: PI_OFFLINE=1 solo si no esta definido' $shimTxt
    Assert-True ($shimTxt.Contains('call "%LOCALAPPDATA%\gentle-shell\bin\gentle-shell.cmd" %*')) 'lanzador: llama al gentle-shell.cmd empaquetado' $shimTxt
    $r = Invoke-Ps $desinstalar @('-HerdrHome', $hl, '-UserHome', $uf)
    Assert-Equal ([System.IO.File]::ReadAllText($shimL)) '@echo mi shim' 'lanzador: desinstalar devuelve tu shim'
}
finally {
    if ($tmp -and (Test-Path -LiteralPath $tmp) -and $tmp.StartsWith([System.IO.Path]::GetTempPath())) {
        Get-ChildItem -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { try { $_.Attributes = 'Normal' } catch { } }
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ''
Write-Host "Resultado: $($script:pass) ok, $($script:fail) fallos"
if ($script:fail -gt 0) { exit 1 }
exit 0
