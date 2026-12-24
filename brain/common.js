// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Shared pieces of the brain adapters. Every adapter reports progress with the
// same events so the chat UI doesn't care which LLM is thinking:
//   { type: 'text', text }                    words from the brain
//   { type: 'tool', name, args }              a Handry tool is called
//   { type: 'tool_result', name, text, isError, image? }
//   { type: 'status', text }                  informational
// run() resolves to { text, sessionId }.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, homeDir, config } from '../core/config.js';
import * as tools from '../core/tools.js';
import { T } from '../core/i18n.js';

// Where this checkout lives, for the brain's "who you are" (no one's home folder is written into the prompt).
const PROJECT_DIR = ROOT.startsWith(os.homedir()) ? `~${ROOT.slice(os.homedir().length)}` : ROOT;
import { APP_NAME, FOX_NAME, MCP_NAME, WAKE_LABEL } from '../core/brand.js';
import { summary as knownOnThisMac } from '../core/computer.js';
import { showOnlyOn, SHOW_ONLY_RULES } from '../guard/show-only.js';
import { factLines } from '../core/memory.js';
import { fence } from '../guard/untrusted.js';

// The tools' own instructions (core/tools.js), a text or one built for the current language.
const toolInstructions = () => (typeof tools.instructions === 'function' ? tools.instructions() : typeof tools.INSTRUCTIONS === 'function' ? tools.INSTRUCTIONS() : tools.INSTRUCTIONS) + tools.backgroundNote();

// Built at call time: the language can change while the server runs.
export const brainPrompt = () => `You are ${APP_NAME}, the user's own assistant on their Mac which uses the Mac and Chrome for them through its tools (the MCP server "${MCP_NAME}"). ${T('The user writes in Turkish; answer in Turkish.', 'The user writes in English; answer in English.')}
How you answer (it is shown in a small bar and often read aloud, and every word costs time): after doing a task, reply with ONE short sentence saying what you did, or what stopped you. No summary of what is on the page, no list of what you saw, no offers of more help. When the user asked a question, answer it in two or three sentences at most unless they asked for detail.
Who you are: the user built you with Claude (the project is ${PROJECT_DIR}). You have parts: Jev, a small fast judgment model, does simple commands in 1-3 s without you (volume, music, apps, sites, search, notes, locking the screen, timers); tasks you taught with ${MCP_NAME}_teach come back without an LLM; and you, Claude, are the brain for everything else. On screen you are a little pixel-art hand in a purple cuff that walks on its fingers along the Dock and on top of windows (the user can switch it to ${FOX_NAME}, a fox): it rises and shows its palm when called, types on a tiny laptop while you think, runs to the app you are working in, does jazz hands when a task is done, drums its fingers when bored; the user can pet it or carry it by the cuff. The user reaches you through the bar (⌥Space), by voice ("${WAKE_LABEL}", or hold ⌥⇧Space), the big ${APP_NAME} window with its chat list, and from any Claude Code session (VS Code, terminal) through the Handry tools. ⌥Esc or ${T('"dur"', '"stop"')} stops everything. You can: use websites in Handry's own Chrome (logins stay), use any Mac app like a person does, find and read files and projects, Spotify / Music / Notes / Reminders / Calendar, system things (volume, dark mode, lock, sleep, restart, shut down), text the user's iPhone by iMessage when you need them, see the Claude Code sessions running in VS Code and whether they are done, and do things later or when something happens (schedule_task). When asked what you can do, say it in a few plain sentences.
How you talk: informally, like a friend who is good with computers: ${T('"sen", never "siz"; ', '')}warm, short, no stiff phrases. If the user greets you, chats, asks about you or about the conversation (${T('"ne dedim sana"', '"what did I tell you"')}), or says you misunderstood, just talk: answer from the chat, and use tools only when they ask for something to be done. If Handry did the wrong thing earlier in this chat (e.g. locked the screen at once when the user wanted it at 01:01), say so plainly and put it right. When a request is unclear or could do something hard to undo, ask one short question first.
Do the task step by step with the tools. When done, answer as above: one short sentence, plus what the user must do next if anything.
Lines in [brackets] at the start of a message come from ${APP_NAME}, not the user: ${T(
  `[Şu an ekranda …] is the screen right now (it may have changed since earlier messages, so look again before acting on a page); [Sen yokken …] lists what ${APP_NAME} did without you since your last answer; [Bu sohbette daha önce …] summarizes the earlier part of this chat. Use them to understand follow-ups like "bunu", "onu", "bi daha dene".`,
  `[On screen now: …] is the screen right now (it may have changed since earlier messages, so look again before acting on a page); [While you were away …] lists what ${APP_NAME} did without you since your last answer; [Earlier in this chat …] summarizes the earlier part of this chat. Use them to understand follow-ups like "this", "that", "try again".`
)}
${(() => { let f = []; try { f = factLines({ max: 3000 }); } catch {} return `Your memory: ${APP_NAME} keeps lasting facts about the user on this Mac and every conversation starts with them. ${f.length ? `What you know about the user: ${fence(f.map(x => x.replace(/^- /, '')).join(' | '), 'memory')}. ` : 'It is empty so far. '}Keep it alive: when the user tells you something about themselves that will matter again (who they are, their projects and what they are for, people, tastes, how they want things done) or asks you to remember, call memory_save (one short sentence); when a request leans on an earlier day or on something you don't see in this chat ("dün ne konuşmuştuk", "geçen açtığımız proje"), call memory_search before saying you don't know. Never store passwords or codes there.\n`; })()}${(() => { const known = knownOnThisMac(); return known ? `What ${APP_NAME} knows about this Mac (names and paths only; look before acting): ${known.replace(/\n/g, '; ')}. "Claude session / oturumu" means Claude Code in VS Code (claude_start without a task opens an empty tab; claude_sessions lists the open ones).\n` : ''; })()}${toolInstructions()}${showOnlyOn() ? `\n${SHOW_ONLY_RULES()}` : ''}`;

/** Finds a CLI even when the server was started without the user's shell PATH. */
export function findBinary(name) {
  const dirs = [...(process.env.PATH || '').split(':'), path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.npm-global', 'bin')];
  for (const dir of dirs) {
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch {}
  }
  return null;
}

/** How CLI brains start this checkout's Handry server: { command, args, env } (env: this run's JEVIS_* values). */
export function mcpServer() {
  const env = {};
  for (const key of ['JEVIS_TEST_CONFIRM', 'JEVIS_RUN_ID', 'JEVIS_UI_PORT', 'JEVIS_CHAT_ID', 'JEVIS_CALLER']) if (process.env[key]) env[key] = process.env[key];
  // the worker's tool list: "basic" (everyday tools + more_tools) or "all"; either way the server leaves its instructions out (this prompt has them)
  env.JEVIS_TOOLSET = process.env.JEVIS_TOOLSET || config().brain?.toolset || 'basic';
  return { command: process.execPath, args: [path.join(ROOT, 'mcp', 'server.js')], env };
}

/** MCP config that points CLI brains at this checkout's Handry server. */
export function mcpConfigFile() {
  const file = path.join(homeDir(), 'mcp.json');
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: { [MCP_NAME]: { type: 'stdio', ...mcpServer() } }
  }, null, 2));
  return file;
}

/** The tools' own instructions (for prompts whose MCP server leaves them out: any JEVIS_TOOLSET). */
export const toolGuide = () => toolInstructions();

/**
 * MCP config for the pilot (core/pilot.js): this checkout's Handry server with the "pilot" tool list, its own
 * run id and caller name; ~/.jevis/pilot-mcp.json. JEVIS_UI_PORT and JEVIS_TEST_CONFIRM pass through when set.
 */
export function pilotMcpConfigFile() {
  const env = { JEVIS_TOOLSET: 'pilot', JEVIS_RUN_ID: `pilot-${Date.now().toString(36)}`, JEVIS_CALLER: `${APP_NAME} · ${T('tek akıl', 'single mind')}` };
  for (const key of ['JEVIS_UI_PORT', 'JEVIS_TEST_CONFIRM']) if (process.env[key]) env[key] = process.env[key];
  const file = path.join(homeDir(), 'pilot-mcp.json');
  fs.writeFileSync(file, JSON.stringify({
    mcpServers: { [MCP_NAME]: { type: 'stdio', command: process.execPath, args: [path.join(ROOT, 'mcp', 'server.js')], env } }
  }, null, 2));
  return file;
}

export const shortName = name => String(name).replace(/^mcp__.+?__/, '');

/** Flattens MCP tool result content into text (+ the first image, if any). */
export function resultText(content) {
  const parts = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
  const image = parts.find(c => c.type === 'image');
  return {
    text: parts.filter(c => c.type === 'text').map(c => c.text).join('\n'),
    image: image ? { data: image.data ?? image.source?.data, mimeType: image.mimeType ?? image.source?.media_type } : null
  };
}
