// auditor/odd.js: the ODD documents of a project (`odd/tasks/*.md`) read by the Auditor / Todos / Trabajo tabs. Pure: no host module, no file access.
// T13 / S16: the code lives in ../odd/lector.js (adapter + coverage + Auditor items) on top of ../odd/parser.js, the byte-identical copy of
// flujo/odd/parser.mjs. This file keeps the path the tabs and tests import; it only re-exports (this folder's modules import nothing).
export { REQUIRED, PHASE_WORD, parseOdd, summarize, summarizeDocs, activeDoc, oddItems } from "../odd/lector.js";
