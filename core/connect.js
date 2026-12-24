// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Connections (Settings › Bağlantılar, `node cli.js connect`): puts Handry's MCP server into other AI
// apps so their AI uses Handry's hands. Nothing here runs by itself: only the user's button (POST
// /api/connections) or the CLI connects or disconnects.
//   - Claude Code: user scope through its own CLI (`claude mcp add/remove --scope user`); status from ~/.claude.json.
//   - Claude app: ~/Library/Application Support/Claude/claude_desktop_config.json › mcpServers.
//   - ChatGPT and Codex (the ChatGPT desktop app, the Codex app and CLI read the same file): ~/.codex/config.toml › [mcp_servers.<name>] (text edit: only Handry's own table changes).
//   - Antigravity (agy CLI and the Antigravity app, Google AI plans): ~/.gemini/config/mcp_config.json ›
//     mcpServers (the same shape `agy mcp add` writes; an entry with "disabled": true counts as not connected).
//   - Gemini CLI: ~/.gemini/settings.json › mcpServers (since June 2026 it serves API-key and enterprise
//     users only; installed means the gemini command or that file, not just ~/.gemini, which agy makes too).
//   - Cursor: ~/.cursor/mcp.json › mcpServers.
// Before the first change to a file that already exists it is copied once to <file>.handry-backup;
// writes are atomic (temp file + rename); a file that isn't valid JSON is left alone.
// Every function takes an optional ctx { home, run, which, apps, node, server } so tests never touch
// the real files or run the real CLI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT } from './config.js';
import { MCP_NAME } from './brand.js';
import { findBinary } from '../brain/common.js';
import { T } from './i18n.js';

export const STATUSES = ['connected', 'not_connected', 'not_installed', 'other_path'];

function defaultRun(bin, args) {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || err?.message || '') });
    });
  });
}

function context(ctx = {}) {
  const home = ctx.home || os.homedir();
  return {
    home,
    run: ctx.run || defaultRun,
    which: ctx.which || findBinary,
    apps: ctx.apps || ['/Applications', path.join(home, 'Applications')],
    node: ctx.node || process.execPath,
    server: ctx.server || path.join(ROOT, 'mcp', 'server.js'),
    name: ctx.name || MCP_NAME
  };
}

const exists = f => { try { fs.accessSync(f); return true; } catch { return false; } };
const hasApp = (c, app) => c.apps.some(dir => exists(path.join(dir, app)));

/** The entry other apps start Handry with. */
export function entry(ctx) {
  const c = context(ctx);
  return { command: c.node, args: [c.server] };
}

/** The generic setting for any other MCP client. */
export function snippet(ctx) {
  const c = context(ctx);
  return { mcpServers: { [c.name]: entry(c) } };
}

// ---------------------------------------------------------------------------------------------------------------
// Files

function backupOnce(file) {
  const backup = `${file}.handry-backup`;
  if (exists(file) && !exists(backup)) fs.copyFileSync(file, backup);
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backupOnce(file);
  let mode;
  try { mode = fs.statSync(file).mode & 0o777; } catch {}
  const tmp = `${file}.handry-tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}

const notJson = file => new Error(T(`${file} geçerli JSON değil; dokunmadım. Dosyayı düzeltip yeniden dene.`,
  `${file} is not valid JSON; I left it alone. Fix the file and try again.`));

/** { data, missing } or throws for a file that isn't a JSON object. */
function readJsonFile(file) {
  if (!exists(file)) return { data: {}, missing: true };
  const text = fs.readFileSync(file, 'utf-8');
  if (!text.trim()) return { data: {}, missing: false };
  let data;
  try { data = JSON.parse(text); } catch { throw notJson(file); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw notJson(file);
  return { data, missing: false };
}

const pointsHere = (value, c) => Array.isArray(value?.args) && value.args.includes(c.server);

function jsonStatus(file, c, opts = {}) {
  let data;
  try { ({ data } = readJsonFile(file)); } catch (err) { return { status: 'not_connected', error: err.message }; }
  const e = data.mcpServers?.[c.name];
  if (!e || (opts.disabledKey && e.disabled === true)) return { status: 'not_connected' };
  return { status: pointsHere(e, c) ? 'connected' : 'other_path' };
}

function jsonConnect(file, c, extra = {}) {
  const { data } = readJsonFile(file);
  if (data.mcpServers !== undefined && (typeof data.mcpServers !== 'object' || data.mcpServers === null || Array.isArray(data.mcpServers))) throw notJson(file);
  data.mcpServers = { ...(data.mcpServers || {}), [c.name]: { ...extra, ...entry(c) } };
  writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
}

function jsonDisconnect(file, c) {
  if (!exists(file)) return;
  const { data } = readJsonFile(file);
  if (!data.mcpServers || !Object.hasOwn(data.mcpServers, c.name)) return;
  delete data.mcpServers[c.name];
  writeAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
}

// TOML (Codex): no parser; only Handry's own [mcp_servers.<name>] table (and its sub-tables) is touched.
const TABLE = /^\s*\[\[?\s*[^\]#=]+\]\]?\s*(#.*)?$/;
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ownHeader = name => new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(?:${escapeRe(name)}|"${escapeRe(name)}"|'${escapeRe(name)}')\\s*(?:\\]|\\.)`);

/** [start, end) line range of Handry's table, or null. */
function tomlRange(lines, name) {
  const own = ownHeader(name);
  const start = lines.findIndex(l => own.test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !(TABLE.test(lines[end]) && !own.test(lines[end]))) end++;
  return [start, end];
}

const tomlBlock = c => [`[mcp_servers.${c.name}]`, `command = ${JSON.stringify(c.node)}`, `args = [${JSON.stringify(c.server)}]`];

function tomlStatus(file, c) {
  if (!exists(file)) return { status: 'not_connected' };
  const lines = fs.readFileSync(file, 'utf-8').split('\n');
  const range = tomlRange(lines, c.name);
  if (!range) return { status: 'not_connected' };
  const body = lines.slice(...range).join('\n');
  return { status: body.includes(JSON.stringify(c.server)) || body.includes(`'${c.server}'`) ? 'connected' : 'other_path' };
}

function tomlConnect(file, c) {
  const text = exists(file) ? fs.readFileSync(file, 'utf-8') : '';
  const lines = text.split('\n');
  const range = tomlRange(lines, c.name);
  let out;
  if (range) {
    let last = range[1] - 1;
    while (last > range[0] && !lines[last].trim()) last--;
    lines.splice(range[0], last + 1 - range[0], ...tomlBlock(c));
    out = lines.join('\n');
  } else if (!text) {
    out = `${tomlBlock(c).join('\n')}\n`;
  } else {
    out = `${text.endsWith('\n') ? text : `${text}\n`}\n${tomlBlock(c).join('\n')}\n`;
  }
  writeAtomic(file, out);
}

function tomlDisconnect(file, c) {
  if (!exists(file)) return;
  const lines = fs.readFileSync(file, 'utf-8').split('\n');
  const range = tomlRange(lines, c.name);
  if (!range) return;
  lines.splice(range[0], range[1] - range[0]);
  writeAtomic(file, lines.join('\n'));
}

// ---------------------------------------------------------------------------------------------------------------
// Clients

const claudeJson = c => path.join(c.home, '.claude.json');

const CLIENTS = [
  {
    id: 'claude-code',
    label: () => 'Claude Code',
    file: c => claudeJson(c),
    detect: c => !!c.which('claude'),
    status: c => {
      let data = {};
      try { data = JSON.parse(fs.readFileSync(claudeJson(c), 'utf-8')); } catch {}
      const e = data?.mcpServers?.[c.name];
      return { status: !e ? 'not_connected' : pointsHere(e, c) ? 'connected' : 'other_path' };
    },
    async connect(c) {
      const bin = c.which('claude');
      if (this.status(c).status !== 'not_connected') await c.run(bin, ['mcp', 'remove', '--scope', 'user', c.name]);
      const r = await c.run(bin, ['mcp', 'add', '--scope', 'user', c.name, '--', c.node, c.server]);
      if (r.code !== 0) throw new Error(`claude mcp add: ${(r.stderr || r.stdout).trim().split('\n').pop() || r.code}`);
    },
    async disconnect(c) {
      if (this.status(c).status === 'not_connected') return;
      const r = await c.run(c.which('claude'), ['mcp', 'remove', '--scope', 'user', c.name]);
      if (r.code !== 0) throw new Error(`claude mcp remove: ${(r.stderr || r.stdout).trim().split('\n').pop() || r.code}`);
    }
  },
  {
    id: 'claude-app',
    label: () => T('Claude uygulaması', 'Claude app'),
    file: c => path.join(c.home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
    detect(c) { return hasApp(c, 'Claude.app') || exists(path.dirname(this.file(c))); },
    status(c) { return jsonStatus(this.file(c), c); },
    async connect(c) { jsonConnect(this.file(c), c); },
    async disconnect(c) { jsonDisconnect(this.file(c), c); }
  },
  {
    id: 'codex',
    label: () => 'ChatGPT / Codex',
    file: c => path.join(c.home, '.codex', 'config.toml'),
    detect(c) { return !!c.which('codex') || hasApp(c, 'Codex.app') || hasApp(c, 'ChatGPT.app') || exists(path.dirname(this.file(c))); },
    status(c) { return tomlStatus(this.file(c), c); },
    async connect(c) { tomlConnect(this.file(c), c); },
    async disconnect(c) { tomlDisconnect(this.file(c), c); }
  },
  {
    id: 'antigravity',
    label: () => 'Antigravity (Gemini)',
    file: c => path.join(c.home, '.gemini', 'config', 'mcp_config.json'),
    detect(c) { return !!c.which('agy') || hasApp(c, 'Antigravity.app') || exists(path.dirname(this.file(c))); },
    status(c) { return jsonStatus(this.file(c), c, { disabledKey: true }); },
    async connect(c) { jsonConnect(this.file(c), c); },
    async disconnect(c) { jsonDisconnect(this.file(c), c); }
  },
  {
    id: 'gemini',
    label: () => T('Gemini CLI (API anahtarı / kurumsal)', 'Gemini CLI (API key / enterprise)'),
    file: c => path.join(c.home, '.gemini', 'settings.json'),
    detect(c) { return !!c.which('gemini') || exists(this.file(c)); },
    status(c) { return jsonStatus(this.file(c), c); },
    async connect(c) { jsonConnect(this.file(c), c); },
    async disconnect(c) { jsonDisconnect(this.file(c), c); }
  },
  {
    id: 'cursor',
    label: () => 'Cursor',
    file: c => path.join(c.home, '.cursor', 'mcp.json'),
    detect(c) { return hasApp(c, 'Cursor.app') || !!c.which('cursor') || exists(path.dirname(this.file(c))); },
    status(c) { return jsonStatus(this.file(c), c); },
    // Cursor's field table lists type "stdio" for local servers (its examples leave it out; both work).
    async connect(c) { jsonConnect(this.file(c), c, { type: 'stdio' }); },
    async disconnect(c) { jsonDisconnect(this.file(c), c); }
  }
];

export const CLIENT_IDS = CLIENTS.map(x => x.id);

export function statusText(status) {
  return {
    connected: T('Bağlı', 'Connected'),
    not_connected: T('Bağlı değil', 'Not connected'),
    not_installed: T('Kurulu değil', 'Not installed'),
    other_path: T('Başka bir kopyaya bağlı', 'Connected to another copy')
  }[status] || status;
}

function rowOf(client, c) {
  const installed = client.detect(c);
  const s = installed ? client.status(c) : { status: 'not_installed' };
  const row = { id: client.id, label: client.label(), status: s.status, statusText: statusText(s.status), file: client.file(c) };
  if (s.error) row.error = s.error;
  return row;
}

function findClient(id) {
  const client = CLIENTS.find(x => x.id === id);
  if (!client) throw new Error(T(`Bilinmeyen uygulama: ${id}`, `Unknown app: ${id}`));
  return client;
}

/** One row per client: { id, label, status, statusText, file, error? }. Reads only. */
export function listConnections(ctx) {
  const c = context(ctx);
  return CLIENTS.map(client => rowOf(client, c));
}

export function connectionRow(id, ctx) {
  return rowOf(findClient(id), context(ctx));
}

export async function connect(id, ctx) {
  const c = context(ctx), client = findClient(id);
  if (!client.detect(c)) throw new Error(T(`${client.label()} bu Mac'te kurulu değil.`, `${client.label()} is not installed on this Mac.`));
  await client.connect(c);
  return rowOf(client, c);
}

export async function disconnect(id, ctx) {
  const c = context(ctx), client = findClient(id);
  if (!client.detect(c)) return rowOf(client, c);
  await client.disconnect(c);
  return rowOf(client, c);
}

/** The two /api/connections routes without the HTTP: { status, body }. */
export async function connectionsRequest(method, body = {}, ctx) {
  if (method === 'GET') return { status: 200, body: { clients: listConnections(ctx), snippet: snippet(ctx) } };
  const { id, action } = body || {};
  if (!CLIENT_IDS.includes(id)) return { status: 400, body: { error: T(`Bilinmeyen uygulama: ${id}`, `Unknown app: ${id}`) } };
  if (action !== 'connect' && action !== 'disconnect') return { status: 400, body: { error: T('action connect ya da disconnect olmalı.', 'action must be connect or disconnect.') } };
  try {
    return { status: 200, body: { client: await (action === 'connect' ? connect : disconnect)(id, ctx) } };
  } catch (err) {
    let row = null;
    try { row = connectionRow(id, ctx); } catch {}
    return { status: 400, body: { error: err.message, client: row } };
  }
}
