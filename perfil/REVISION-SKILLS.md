# Revisión de sensibilidad de las skills y reglas del perfil

Generado por `flujo/exportar-perfil.ps1`. Este informe **no reproduce ningún valor redactado**: solo una máscara (primer carácter y largo) o `(valor oculto)`.

## Método

1. **Patrones**: secretos y tokens, cadenas de conexión, usuarios y claves de base de datos, IPs, hosts y URLs internas, correos, teléfonos, RUT y rutas del usuario real.
2. **Lista revisada a mano** (`flujo/perfil-revision.json`): personas, clientes y repositorios internos que ningún patrón puede adivinar.
3. Lo dudoso se **redacta** en la copia y se lista aquí; tus carpetas de skills originales no se tocan.
4. El perfil es **público y genérico**: las skills confidenciales de la empresa no se copian ni se listan (3 excluidas) y la exportación **falla** si en cualquier archivo o nombre de archivo aparece un término de la lista de prohibidos (23 términos).

## Resumen

Hallazgos: **2** (conservados , redactados , eliminados 0).

| Categoría | Conservado | Redactado | Eliminado |
|---|---:|---:|---:|
| IP | 1 | 0 | 0 |
| nombre de usuario | 0 | 1 | 0 |

Acciones: **conservado** = revisado y no es sensible (marcador de posición, URL pública, red local); **redactado** = sustituido por un marcador en la copia del perfil; **eliminado** = el archivo o bloque no viaja.

## Reglas del flujo (reglasDir)

Reglas · 5 archivos copiados · 0 hallazgos

Sin hallazgos.

## Skill `estandar-logs`

Skill propia · 1 archivos copiados · 0 hallazgos

Sin hallazgos.

## Skill `auditar-pruebas`

Skill propia · 1 archivos copiados · 0 hallazgos

Sin hallazgos.

## Skill `auditor`

Skill propia · 1 archivos copiados · 0 hallazgos

Sin hallazgos.

## Skill `formato-odd`

Skill propia · 1 archivos copiados · 0 hallazgos

Sin hallazgos.

## Skill `overengineering-audit`

Skill propia · 1 archivos copiados · 1 hallazgos

| Archivo:línea | Categoría | Hallazgo | Acción |
|---|---|---|---|
| `overengineering-audit/SKILL.md:6` | nombre de usuario | W… (9 car.) | redactado |

## Skill `revisor`

Skill propia · 1 archivos copiados · 0 hallazgos

Sin hallazgos.

## Skill `tester`

Skill propia · 1 archivos copiados · 1 hallazgos

| Archivo:línea | Categoría | Hallazgo | Acción |
|---|---|---|---|
| `tester/SKILL.md:17` | IP | IP local o de documentación (127.0.0.1) | conservado |

