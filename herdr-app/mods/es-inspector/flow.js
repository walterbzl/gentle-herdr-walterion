// flow.js: the sessions the inspector reads. Pure, no host imports (node tests: flujo/tests/inspector/flow.test.mjs).
//
// gentle-unico (S1, S12): Herdr is built around ONE Gentle Shell session per project, so the inspector follows the single session of the
// shown Herdr tab (snapshot.js tabSession: no other tab's or project's session, never the newest snapshot). The old 3-terminal flow merge
// (flow tab detection, role chips, merged changes / to-dos / subagents / jobs / reviews) was removed; its last copy is flow.js.bak-before-gu5
// next to this file (respaldos/flujo-3-terminales/LEEME.md lists what a full restore needs).
//
// What stays is the shape the work tabs read: a list of `{ short, role, feed, address }` members (trabajo-tab.js, cumplimiento): with one
// session it has one member with no tag (short null, role "").

// The one session of the shown tab as the list of members the work tabs take; none without a snapshot.
export function singleSession(feed, address) {
  return feed ? [{ short: null, role: "", feed, address: address ?? null }] : [];
}

// The state of a session in one word (blocked | working | waiting | idle), like snapshot.js liveState without importing it.
// Kept: metricas/decidir.js (the metrics sampler) shares these state words.
const WORDS = { blocked: "Te necesita", working: "Trabajando", waiting: "Esperando", idle: "Inactivo" };
export function memberState(feed) {
  const a = feed?.activity ?? {};
  const agents = Number.isInteger(a.agents) ? a.agents : Number(feed?.agents?.active) || 0;
  const jobs = Number.isInteger(a.jobs) ? a.jobs : Array.isArray(feed?.jobs?.running) ? feed.jobs.running.length : 0;
  const status = feed?.pendingQuestion || a.state === "blocked" ? "blocked" : a.state === "working" || a.streaming ? "working" : a.state === "waiting" || agents > 0 || jobs > 0 ? "waiting" : "idle";
  return { status, label: WORDS[status] };
}
