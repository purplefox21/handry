// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Sadece göster" (show-only) mode, the rules (state: core/show-only.js). With the mode on Handry may look,
// read, draw on the screen, wait, ask and answer, but nothing it does changes the computer: no press, no typing,
// no scrolling of the user's app, nothing opened, closed, sent, written, moved, deleted, played, scheduled or
// switched. This is code, not only the prompt: every tool call goes through core/tools.js › callTool (one check),
// and the places that run steps without it (the fast path's routes, ACT, recipes, profiles, instant words, the
// watcher's CLICK / KEY, scheduled tasks) ask the same rules first.
//
// One allow-list by tool: what is not in it, and every new tool, is refused. A refusal is an error result that
// tells the model the mode is on and to point at the place with screen_draw instead.
import { showOnlyOn } from '../core/show-only.js';
import { MCP_NAME, APP_NAME } from '../core/brand.js';
import { T } from '../core/i18n.js';
import { logAction } from './log.js';

export { showOnlyOn };

/** The tool's real name: an older prefix (jevis_, inaro_) or an MCP client's mcp__handry__ prefix is taken off. */
export const canonical = name => String(name || '').replace(/^mcp__[^_]+(?:_[^_]+)*__/, '').replace(/^(?:jevis|inaro)_/, `${MCP_NAME}_`);

const only = (...values) => key => args => values.includes(args?.[key]);

/**
 * The tools show-only mode lets through. true: always (they read, look, draw, wait, ask or list). A function: only
 * for the arguments it says yes to (a tool that also changes something). Anything else is refused.
 */
export const ALLOWED = {
  // reading and looking at the page
  browser_read: true, browser_screenshot: true, browser_verify: true, browser_table: true,
  browser_tabs: a => (a?.action ?? 'list') === 'list',
  // reading and looking at the apps
  desktop_apps: true, desktop_read: true, desktop_look: true, desktop_windows: true,
  desktop_screenshot: a => !a?.app, // naming an app brings it to the front first
  screen_marks: true,
  // drawing is how show-only mode talks (the numbered steps)
  screen_draw: true,
  // waiting (for the page, a window text, a change of the picture) and asking the user
  browser_wait: true, desktop_wait: true, wait_for_user: true,
  // a faster look only for this task (without seconds it would change the user's watch setting)
  screen_watch: a => Number(a?.seconds) > 0,
  // files: reading and listing only
  files_list: true, files_search: true, files_recent: true, files_read: true, project_activity: true,
  // memory: reading
  memory_search: true, memory_list: true,
  // lists
  scheduled_tasks: true, watch_list: true, claude_sessions: true, reminders_list: true, calendar_events: true, notes_find: true,
  site_permissions: a => a?.remove === undefined || a?.remove === null || a?.remove === '',
  // a typed judgment from Jev (reads nothing, changes nothing)
  jev_ask: true,
  // stopping what Handry itself would do later (never starts anything)
  cancel_scheduled: true, watch_stop: true,
  // the only mac_action that doesn't change the Mac: what plays now, and a notification from Handry
  mac_action: only('now_playing', 'notify')('action'),
  // more_tools only lists a group (a tool it runs goes through callTool, so through these rules)
  more_tools: true
};

/** The verdict for one call: { ok: true } or { ok: false, why }. Unknown tools are refused. */
export function toolVerdict(name, args = {}) {
  const rule = ALLOWED[canonical(name)];
  if (rule === true) return { ok: true };
  if (typeof rule === 'function') {
    let yes = false;
    try { yes = Boolean(rule(args || {})); } catch { yes = false; }
    return yes ? { ok: true } : { ok: false, why: 'args' };
  }
  return { ok: false, why: rule === undefined ? 'unknown' : 'tool' };
}

/** What the model is told when a tool is refused. */
export function refusalText(name) {
  return T(`⛔ "Sadece göster" modu açık: ${canonical(name)} bilgisayara bir şey yapar, o yüzden yapılmadı. Sen yapma; yerini screen_draw ile göster (numaralı adım, kısa bir not), kullanıcı kendisi yapsın, sonra desktop_wait ile bekleyip sıradaki adımı göster. Kullanıcı "tamam artık sen yap" ya da "sadece göster modunu kapat" diyene kadar hiçbir şeye dokunma. Başka bir araçla dolanma.`,
    `⛔ "Show only" mode is on: ${canonical(name)} would change something on the computer, so it was not done. Don't do it; point at the place with screen_draw (a numbered step, a short note) and let the user do it, then wait with desktop_wait and show the next step. Don't touch anything until the user says "you can do it now" or "turn off show only mode". Don't work around it with another tool.`);
}

/** A tool's refusal as the MCP result (an error the model reads). */
export const refusalResult = name => ({ content: [{ type: 'text', text: refusalText(name) }], isError: true });

/**
 * For callTool: null when the call may go on (mode off, or allowed), else the refusal result (also written to the
 * action log, so "what was refused" shows in the window's list).
 */
export function showOnlyBlock(name, args = {}) {
  if (!showOnlyOn()) return null;
  if (toolVerdict(name, args).ok) return null;
  try { logAction({ tool: name, args, ok: false, summary: T('"Sadece göster" modu: yapılmadı', '"Show only" mode: not done'), ms: 0 }); } catch {}
  return refusalResult(name);
}

/** callTool with the rules in front of it (for modules that are given a callTool of their own: act, profiles, watcher…). */
export const guarded = callTool => async (name, args) => showOnlyBlock(name, args) || callTool(name, args);

// ---------------------------------------------------------------------------------------------------------------
// The other doors

/**
 * The fast path's routes that don't act on the computer: reading answers, and Handry's own modes. (Each route that
 * acts also runs its tools through callTool; this is the early, clear answer and it covers routes that touch no
 * tool: a loop, a trigger, a scheduled task, a learned recipe.) The memory route reads only when it lists or searches.
 */
export const ROUTES_OK = new Set(['apps_list', 'claude_list', 'now_playing', 'calendar_show', 'reminders_show', 'trigger_list', 'trigger_remove',
  'silent', 'watch', 'sight', 'preset', 'cursor', 'arrow_mode', 'show_only']);

/** Does show-only mode let this fast-path route run? { ok } or { ok: false, note } (the note for the brain / the user). */
export function routeVerdict(route, args = {}) {
  if (!showOnlyOn()) return { ok: true };
  if (ROUTES_OK.has(route)) return { ok: true };
  if (route === 'memory' && ['list', 'search'].includes(args?.action)) return { ok: true };
  return { ok: false, note: T('"Sadece göster" modu açık: bunu yapmam, gösteririm.', '"Show only" mode is on: I don\'t do that, I show it.') };
}

/** Are all these routes allowed (a sentence's steps)? true when the mode is off. */
export const routesAllowed = (routes, args = []) => !showOnlyOn() || routes.every((r, i) => routeVerdict(r, args[i]).ok);

/** ACT's actions (core/act.js): only show / note draw; anything else acts. → null, or the first action that acts. */
export function firstActing(actions) {
  if (!showOnlyOn()) return null;
  return (actions || []).find(a => a.op !== 'show' && a.op !== 'note') || null;
}

/** A profile plan's steps ([[tool, args], …], core/profiles.js): null when every step may run, else the refusal text. */
export function planRefusal(plan) {
  if (!showOnlyOn()) return null;
  for (const [tool, a] of plan?.steps || []) {
    if (tool === 'wait') continue;
    if (!toolVerdict(tool, a).ok) return refusalText(tool);
  }
  return null;
}

/** A recipe's steps: null, or the refusal of the first step that acts (checked before the first one runs: nothing is half done). */
export function recipeRefusal(steps) {
  if (!showOnlyOn()) return null;
  for (const s of steps || []) {
    if (s.ask_brain) continue;
    if (!toolVerdict(s.tool, s.args).ok) return refusalText(s.tool);
  }
  return null;
}

/** The watcher's actions: PHOTO (writes a file), CLICK and KEY act; LABEL, SAY and NOTIFY only show. */
export const watcherActs = op => showOnlyOn() && (op === 'click' || op === 'key' || op === 'photo');

/** Scheduled tasks that act on the Mac (power, a command) are not done in this mode; a reminder and a report only tell. */
export const timerActs = action => showOnlyOn() && action !== 'remind' && action !== 'report';

/** The line in a message for the pilot, the talker and the worker (like the no-ask line): the mode is on and how to work in it. */
export function showOnlyLine() {
  return T(`[Sadece göster modu açık: bilgisayara hiçbir şey yapma (araçlar zaten reddeder). Kullanıcı bir iş istediyse nasıl yapıldığını göster: küçük adımlarla, her seferinde tek adım; o adımı numarasıyla screen_draw ile işaretle (seconds 60), kullanıcı yapana kadar desktop_wait ile bekle (change: true ya da çıkacak yazı), sonra sıradakini göster; bitince tek kısa cümleyle söyle. Kapatmak için kullanıcı "tamam artık sen yap" der.]`,
    `[Show-only mode is on: do nothing to the computer (the tools refuse it anyway). When the user asks for something, show how it is done: small steps, one at a time; mark the current step with its number using screen_draw (seconds 60), wait with desktop_wait (change: true, or the text that will appear) until the user has done it, then show the next one; at the end say it is finished in one short sentence. The user turns it off with "you can do it now".]`);
}

/** The paragraph of rules for the pilot's and the worker's prompt. */
export const SHOW_ONLY_RULES = () => `- Show-only mode: a [Sadece göster modu açık …] / [Show-only mode is on …] line means ${APP_NAME} must not touch the computer. The tools refuse everything that presses, types, scrolls, opens, closes, sends, writes, moves, deletes, plays, schedules or changes a setting; reading, looking, screen_draw, desktop_wait and asking still work. Guide in small steps, one at a time: look at the screen, mark the next step with screen_draw (a numbered note, shape circle or box, seconds 60; use "steps" only when every place is on the screen now), wait with desktop_wait until the user did it (change: true with a region, or the text that should appear), look again, then the next step. When the next place doesn't exist yet (a window that opens, a menu), draw only the step in front of you. At the end say that it is finished in one short sentence. Never say you did it. If the user asks you to just do it, say that show-only mode is on and that "tamam artık sen yap" turns it off.`;
