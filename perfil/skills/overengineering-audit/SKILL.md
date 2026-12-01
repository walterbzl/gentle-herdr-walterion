---
name: overengineering-audit
description: "Trigger: sobreingeniería, auditar sobreingeniería, simplificar código, overengineering audit, over-engineering. Read-only audit that finds code to delete or simplify."
license: Apache-2.0
metadata:
  author: "walterbzl"
  version: "1.0"
---

## Activation Contract

Load when the user asks to audit, detect, or reduce overengineering or unnecessary complexity in a path, module, or diff. For this user, overengineering is the most severe finding category.

## Hard Rules

- Read-only: never edit, delete, or commit during the audit. Fixes need a separate explicit request.
- Prove every finding with call evidence: use CodeGraph (`codegraph-workflow`) callers/callees; fall back to `git grep` only when no index exists.
- Never read `node_modules/`, `dist/`, `build/`, `coverage/`, or other build output.
- Never flag protection as overengineering: input validation, transactions, auth/permission guards, error handling at boundaries, and tests stay.
- Every proposal must preserve observable behavior; if you cannot show it does, mark the risk `alta`.
- Never propose a new abstraction as the fix. Fixes only inline, delete, merge, or narrow.
- Scope one path or module per run; ask for a narrower scope if given a whole repo.

## Decision Gates

| Signal | Evidence required | Typical fix |
|---|---|---|
| Interface/base class/factory with one implementation | implementation count = 1 | Inline the concrete type |
| Wrapper that only forwards | body is a single passthrough call | Call the target directly |
| Layer adding no logic (contract → domain → core only maps) | identical shapes in/out | Merge layers |
| Config/option that never varies | every caller passes the same value or default | Hardcode it |
| Dead code | 0 callers, not an entry point or public API | Delete |
| Near-duplicate utilities/types (front vs server) | side-by-side diff | Keep one |
| Component with boolean-prop proliferation | props list + call sites | Split or simplify (`vercel-composition-patterns`) |

## Execution Steps

1. Confirm scope; check for a `.codegraph/` index (init with `codegraph` if missing).
2. Load stack skills when relevant: `vue-best-practices` for Vue, `nodejs-best-practices` for Node.
3. Scan the scope for each Decision Gates signal; collect caller counts.
4. Discard candidates that match a protection Hard Rule.
5. Rank by benefit (lines/concepts removed) versus risk of breaking behavior.
6. Suggest `judgment-day` for any finding the user wants to apply that has risk `alta`.

## Output Contract

Reply in the user's language. Return a table ordered by benefit/risk:

| # | path:line | Signal | Callers | Simplification | Lines saved (est.) | Risk (baja/media/alta) |

Then: discarded candidates kept as protection (one line each), and a one-line verdict: overall overengineering level (bajo/medio/alto) for the scope.

## References

- `../vercel-composition-patterns/SKILL.md` — component prop proliferation.
- `../judgment-day/SKILL.md` — confirm risky simplifications.
