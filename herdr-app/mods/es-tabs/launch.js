// gentle-unico (L19/L20): what the tab bar's "new session" buttons ask Herdr to open. Pure, no host calls (tested under node).
// Root cause of "the Gentle Shell I open here is not mine": a bare `gentle-shell` resolves, in a Herdr terminal, to
// %LOCALAPPDATA%\\Microsoft\\WindowsApps\\gentle-shell.cmd (a separate install under gentle-shell\\install: no models, stock theme) before
// %LOCALAPPDATA%\\gentle-shell\\bin\\gentle-shell.cmd, the user's real entry. So on Windows the button runs that entry by absolute path.
// C30: the folder is the project of the shown tab (the caller resolves it); the space's own folder is never used.

/** Kinds of new terminal: the plain PowerShell one (+), Gentle Shell, Claude Code. */
export const KINDS = ["shell", "gentle", "claude"];

const GENTLE_REL = "gentle-shell\\bin\\gentle-shell.cmd";

function cleanDir(p) {
  return String(p ?? "").trim().replace(/\//g, "\\").replace(/\\+$/, "");
}

// The unexpanded variable (cmd echoes it back when it is not set) is not a folder.
function usable(p) {
  const v = cleanDir(p);
  return v && !v.includes("%") ? v : "";
}

/** %LOCALAPPDATA% of the user's real environment (Windows only; "" elsewhere): asked through exec, else <home>\AppData\Local. */
export async function resolveLocalAppData({ exec, home, platform }) {
  if (platform !== "windows") return "";
  try {
    const r = await exec("cmd.exe", ["/d", "/c", "echo", "%LOCALAPPDATA%"], { timeout: 5000 });
    const v = r?.code === 0 ? usable(String(r.stdout ?? "").split(/\r?\n/)[0]) : "";
    if (v) return v;
  } catch { /* falls back to the default location */ }
  const h = cleanDir(home);
  return h ? h + "\\AppData\\Local" : "";
}

/** The command that starts the user's Gentle Shell: absolute on Windows, the plain name elsewhere. */
export function gentleEntry({ platform, localAppData, home }) {
  if (platform !== "windows") return "gentle-shell";
  const base = usable(localAppData) || (cleanDir(home) ? cleanDir(home) + "\\AppData\\Local" : "");
  return base ? base + "\\" + GENTLE_REL : "gentle-shell";
}

/** The `tab.new` arguments for a kind: no argv for the plain terminal (the core's default shell, PowerShell). */
export function launchRequest({ kind, platform, localAppData, home, project, spaceId }) {
  if (!KINDS.includes(kind)) throw new Error("unknown terminal kind: " + kind);
  const req = {};
  if (kind === "gentle") req.argv = [gentleEntry({ platform, localAppData, home })];
  else if (kind === "claude") req.argv = ["claude"];
  if (project) req.folder = project;
  if (spaceId) req.space = spaceId;
  return req;
}

/** The `tab.new` arguments for an agent run (Auditorías): the user's real Gentle Shell entry started with its session name (`-n`) and the
 *  skill prompt as its first message. `entry` replaces the launcher (the dry-run points it at a script that only prints what it got). */
export function agentRequest({ name, message, platform, localAppData, home, project, spaceId, entry }) {
  const argv = [entry || gentleEntry({ platform, localAppData, home }), "-n", String(name), String(message)];
  const req = { name: String(name), argv };
  if (project) req.folder = project;
  if (spaceId) req.space = spaceId;
  return req;
}
