// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The Antigravity brain (brain/agy.js) with a stand-in `agy` (a small node script in a throwaway folder that
// prints stream-json recorded from the real agy 1.5.32 on 2026-12-16), so no Google quota is spent:
//   - available / not installed / not signed in (and the sign-in answer kept for a minute), detect();
//   - the per-run workspace: MCP config with this run's JEVIS_* env, AGENTS.md (the instructions), the
//     tool guard hook, the --settings permissions (Handry's tools allowed, agy's shell/file/web denied);
//     the guard itself: Handry's tools and their schemas yes, everything else no; the folder goes after the run;
//   - events: text per finished answer step, tool / tool_result with the bare tool name, an error result, an
//     image that agy "offloaded" to a file, agy's own blocked tool as a status, usage of this run only;
//   - resume flag, a lost conversation starts a new one, abort (SIGTERM), sign-in / quota error texts, the
//     sign-in wait stopped at once; model mapping (Hızlı / Güçlü → the config's models).
// Usage: node tests/agy-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';

process.env.JEVIS_LANG = 'tr';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-agy-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
const LOG = path.join(root, 'fake-agy.log');
const BIN = path.join(root, 'bin', 'agy');
const IMG = path.join(root, 'media_0.png');
fs.mkdirSync(path.dirname(BIN), { recursive: true });
fs.writeFileSync(IMG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

// ---------------------------------------------------------------------------------------------------------------
// The stand-in agy: FAKE_AGY_LOGIN yes|no, FAKE_AGY_SCENARIO tool|auth|quota|lost|slow|denied

fs.writeFileSync(BIN, `#!${process.execPath}
const fs = require('fs'), path = require('path');
const argv = process.argv.slice(2);
const log = o => fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(o) + '\\n');
if (argv[0] === '--version') { console.log('1.5.32'); process.exit(0); }
if (argv[0] === 'login') {
  if (process.env.FAKE_AGY_LOGIN === 'no') { console.error("Error: not signed in; run 'antigravity login' to sign in"); process.exit(1); }
  console.log('Signed in as owner@example.test (Google OAuth).'); process.exit(0);
}
const ws = process.cwd(), read = f => { try { return fs.readFileSync(path.join(ws, f), 'utf8'); } catch { return null; } };
const conv = argv.includes('--conversation') ? argv[argv.indexOf('--conversation') + 1] : null;
log({ argv, cwd: ws, mcp: read('.agents/mcp_config.json'), hooks: read('.agents/hooks.json'), guard: read('.agents/guard.json'), agents: read('AGENTS.md') });
const id = conv || 'c0ffee00-1111-2222-3333-444455556666';
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
const su = s => out({ event: 'step_update', step_update: { conversation_id: id, ...s } });
const usage = (i, o, c) => ({ input_tokens: i, output_tokens: o, thinking_tokens: 5, cache_read_tokens: c, total_tokens: i + o });
const result = r => out({ event: 'result', result: { conversation_id: id, duration_seconds: 3, num_turns: 1, usage: usage(0, 0, 0), ...r } });
const sc = process.env.FAKE_AGY_SCENARIO || 'tool';
if (sc === 'auth') { process.stderr.write('Authentication required. Please visit the URL to log in:\\n  https://accounts.google.com/o/oauth2/auth?x=y\\n\\nWaiting for authentication (timeout 60s)...\\n'); setTimeout(() => process.exit(1), 60000); return; }
if (sc === 'lost' && conv) { result({ conversation_id: conv, status: 'ERROR', response: '', error: 'conversation "' + conv + '" not found', finished_reason: 'error' }); console.error('error: conversation "' + conv + '" not found'); process.exit(1); }
out({ event: 'init', conversation_id: id, init: { model: argv[argv.indexOf('--model') + 1], cwd: ws, tools: ['call_mcp_tool', 'run_command'], permission_mode: 'request-review' } });
su({ step_index: 0, state: 'DONE', step_type: 'user_input' });
if (sc === 'quota') { result({ status: 'ERROR', response: '', error: 'Quota limit reached for Gemini Models (weekly)', finished_reason: 'error' }); console.error('error: Quota limit reached'); process.exit(1); }
if (sc === 'slow') {
  su({ step_index: 1, state: 'DONE', step_type: 'agent_response', duration_seconds: 2, usage: usage(11176, 136, 0) });
  su({ step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info: { name: 'call_mcp_tool', parameters: { Arguments: { s: 25 }, ServerName: 'handry', ToolName: 'desktop_wait' } } });
  process.on('SIGTERM', () => { log({ got: 'SIGTERM' }); result({ status: 'ERROR', response: '', error: 'interrupted', finished_reason: 'interrupted', usage: usage(11176, 136, 0) }); console.error('error: interrupted'); process.exit(1); });
  setInterval(() => {}, 1000); return;
}
if (sc === 'denied') {
  su({ step_index: 1, state: 'DONE', step_type: 'agent_response', usage: usage(11014, 122, 0) });
  su({ step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls' } } });
  su({ step_index: 2, state: 'ERROR', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'ls' }, error: { type: 'TOOL_ERROR', message: 'tool call denied by pre-tool hook' } } });
  result({ status: 'SUCCESS', response: '', usage: usage(11014, 122, 0), denied_actions: [{ action: 'command', display_name: 'Command' }] });
  console.error('jetski: no output produced'); process.exit(0);
}
// 'tool' and 'lost' (no conversation): one answer with tools
const call = (i, tool, args, end) => {
  const p = { Arguments: args, ServerName: 'handry', ToolName: tool };
  su({ step_index: i, state: 'ACTIVE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info: { name: 'call_mcp_tool', parameters: p } });
  su({ step_index: i, state: end.error ? 'ERROR' : 'DONE', step_type: 'tool', tool_name: 'call_mcp_tool', duration_seconds: 0.1, tool_info: { name: 'call_mcp_tool', parameters: p, ...end } });
};
su({ step_index: 1, state: 'DONE', step_type: 'agent_response', duration_seconds: 2.5, usage: usage(11025, 201, 0) });
su({ step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: '/Users/x/.gemini/antigravity-cli/mcp/handry/desktop_apps.json' } } });
su({ step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: '/Users/x/.gemini/antigravity-cli/mcp/handry/desktop_apps.json' }, output: '1 lines, 158 bytes' } });
su({ step_index: 3, state: 'ACTIVE', step_type: 'tool', tool_name: 'search_web', tool_info: { name: 'search_web', parameters: { query: 'x' } } });
su({ step_index: 3, state: 'ERROR', step_type: 'tool', tool_name: 'search_web', tool_info: { name: 'search_web', parameters: { query: 'x' }, error: { type: 'TOOL_ERROR', message: 'tool call denied by pre-tool hook: Only handry' } } });
su({ step_index: 4, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Bakıyorum, ' });
su({ step_index: 4, state: 'DONE', step_type: 'agent_response', text_delta: 'açık uygulamalara.', usage: usage(2567, 134, 8806) });
call(5, 'desktop_apps', {}, { output: 'Finder, Safari, Spotify' });
call(6, 'desktop_screenshot', {}, { output: 'ekran\\n[Resource offloaded to file://${IMG}]' });
call(7, 'browser_read', { target: 'x' }, { output: 'Sayfa açık değil', error: { type: 'TOOL_ERROR', message: 'Sayfa açık değil' } });
su({ step_index: 8, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Açık olanlar: Finder, ' });
su({ step_index: 8, state: 'DONE', step_type: 'agent_response', text_delta: 'Safari, Spotify.\\n', usage: usage(2219, 159, 9324) });
// after a resume the real result counts the whole conversation: the adapter must not use it
result({ status: 'SUCCESS', response: 'Açık olanlar: Finder, Safari, Spotify.\\n', usage: usage(99999, 9999, 99999) });
`);
fs.chmodSync(BIN, 0o755);
process.env.JEVIS_AGY_BIN = BIN;

const agy = await import('../brain/agy.js');
const { getBrain, listBrains } = await import('../brain/index.js');
const usage = await import('../core/usage.js');

let failed = 0, passed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`✅ ${name}`); } catch (err) { failed++; console.log(`❌ ${name}\n   ${err.stack?.split('\n').slice(0, 3).join('\n   ')}`); }
}
const logLines = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const clearLog = () => fs.rmSync(LOG, { force: true });
const arg = (argv, flag) => argv[argv.indexOf(flag) + 1];
function scenario(name, login = 'yes') { process.env.FAKE_AGY_SCENARIO = name; process.env.FAKE_AGY_LOGIN = login; clearLog(); }
async function runIt(opts = {}) {
  const events = [];
  const out = await agy.run({ text: 'Hangi uygulamalar açık?', onEvent: e => events.push(e), ...opts });
  return { out, events };
}

// ---------------------------------------------------------------------------------------------------------------
// Available or not

await check('kayıtlı: id google, etiket "Gemini (Antigravity)", beyin listesinde', async () => {
  assert.strictEqual(agy.id, 'google');
  assert.strictEqual(agy.label(), 'Gemini (Antigravity)');
  assert.strictEqual(getBrain('google').label, 'Gemini (Antigravity)');
  scenario('tool'); agy.resetDetect();
  const row = (await listBrains()).find(b => b.id === 'google');
  assert.deepStrictEqual(row, { id: 'google', label: 'Gemini (Antigravity)', available: true, reason: '' });
});
await check('detect(): kurulu, girişli, sürüm, hesap (sadece bellekte)', async () => {
  agy.resetDetect();
  assert.deepStrictEqual(await agy.detect(), { installed: true, loggedIn: true, version: '1.5.32', account: 'owner@example.test' });
});
await check('kurulu değil → sebep "brew install --cask antigravity-cli"', async () => {
  process.env.JEVIS_AGY_BIN = ''; agy.resetDetect();
  try {
    assert.deepStrictEqual(await agy.detect(), { installed: false, loggedIn: false, version: '' });
    const a = await agy.available();
    assert.strictEqual(a.ok, false);
    assert.match(a.reason, /Antigravity kurulu değil: brew install --cask antigravity-cli/);
    await assert.rejects(() => agy.run({ text: 'x', onEvent: () => {} }), /kurulu değil/);
  } finally { process.env.JEVIS_AGY_BIN = BIN; agy.resetDetect(); }
});
await check('giriş yok → sebep "Terminal\'de agy login"; cevap bir dakika saklanır', async () => {
  scenario('tool', 'no'); agy.resetDetect();
  const a = await agy.available();
  assert.strictEqual(a.ok, false);
  assert.match(a.reason, /giriş yapılmamış: Terminal'de agy login/);
  process.env.FAKE_AGY_LOGIN = 'yes';
  assert.strictEqual((await agy.available()).ok, false, 'still the kept answer');
  assert.strictEqual((await agy.detect({ fresh: true })).loggedIn, true);
  assert.strictEqual((await agy.available()).ok, true);
});

// ---------------------------------------------------------------------------------------------------------------
// The workspace, the permissions and the guard

await check('çalıştırma satırı: -p, stream-json, model, --print-timeout 0, --disable-slash-commands, --settings; devam yok', async () => {
  scenario('tool');
  process.env.JEVIS_RUN_ID = 'run-agy-test';
  process.env.JEVIS_CHAT_ID = 'chat-7';
  await runIt();
  const [l] = logLines();
  assert.strictEqual(l.argv[0], '-p');
  assert.strictEqual(l.argv[1], 'Hangi uygulamalar açık?');
  assert.strictEqual(arg(l.argv, '--output-format'), 'stream-json');
  assert.strictEqual(arg(l.argv, '--model'), 'gemini-4-hydrogen-low');
  assert.strictEqual(arg(l.argv, '--print-timeout'), '0');
  assert.ok(l.argv.includes('--disable-slash-commands'));
  assert.ok(!l.argv.includes('--conversation'));
  assert.ok(!l.argv.includes('--dangerously-skip-permissions'));
  const s = JSON.parse(arg(l.argv, '--settings'));
  assert.deepStrictEqual(s, { toolPermission: 'request-review', permissions: { allow: ['mcp(handry/*)'], deny: ['command(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)'] } });
});
await check('çalışma klasörü: ~/.jevis/brain-agy/run-…, MCP ayarı Handry sunucusu ve bu çalışmanın JEVIS_* değerleri', async () => {
  const [l] = logLines();
  assert.ok(l.cwd.startsWith(path.join(fs.realpathSync(process.env.JEVIS_HOME), 'brain-agy', 'run-')), l.cwd);
  const mcp = JSON.parse(l.mcp);
  assert.deepStrictEqual(Object.keys(mcp.mcpServers), ['handry']);
  const h = mcp.mcpServers.handry;
  assert.strictEqual(h.command, process.execPath);
  assert.deepStrictEqual(h.args, [path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'mcp', 'server.js')]);
  assert.strictEqual(h.env.JEVIS_RUN_ID, 'run-agy-test');
  assert.strictEqual(h.env.JEVIS_CHAT_ID, 'chat-7');
  assert.ok(!('enabledTools' in h));
});
await check('AGENTS.md = Handry\'nin beyin istemi + araç notu; hooks.json bekçiyi her araçta çalıştırır', async () => {
  const [l] = logLines();
  assert.match(l.agents, /You are Handry/);
  assert.match(l.agents, /call_mcp_tool with ServerName "handry"/);
  const hooks = JSON.parse(l.hooks);
  const group = hooks['handry-guard'].PreToolUse[0];
  assert.strictEqual(group.matcher, '*');
  assert.match(group.hooks[0].command, /guard\.mjs'$/);
  assert.deepStrictEqual(JSON.parse(l.guard).tools, null);
});
await check('çalışmadan sonra klasör silinir', async () => {
  assert.deepStrictEqual(fs.readdirSync(path.join(process.env.JEVIS_HOME, 'brain-agy')).filter(f => f.startsWith('run-')), []);
});

await check('bekçi: Handry araçları ve şemaları evet; başka sunucu, kabuk, web, dosya, ../ hayır', async () => {
  const dir = agy.prepareWorkspace();
  const schema = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'mcp', 'handry');
  const decide = toolCall => JSON.parse(execFileSync(process.execPath, [path.join(dir, '.agents', 'guard.mjs')], { input: JSON.stringify({ hookEventName: 'PreToolUse', toolCall }) }).toString()).decision;
  try {
    assert.strictEqual(decide({ name: 'call_mcp_tool', args: { ServerName: 'handry', ToolName: 'desktop_apps', Arguments: {} } }), 'allow');
    assert.strictEqual(decide({ name: 'call_mcp_tool', args: { ServerName: 'github', ToolName: 'x', Arguments: {} } }), 'deny');
    assert.strictEqual(decide({ name: 'read_file', args: { Path: path.join(schema, 'desktop_apps.json') } }), 'allow');
    assert.strictEqual(decide({ name: 'read_file', args: { Path: path.join(schema, '..', '..', 'settings.json') } }), 'deny');
    assert.strictEqual(decide({ name: 'read_file', args: { Path: '/etc/hosts' } }), 'deny');
    for (const name of ['run_command', 'write_to_file', 'search_web', 'read_url_content', 'open_browser_url', 'generate_image', 'invoke_subagent', 'send_message', 'schedule']) {
      assert.strictEqual(decide({ name, args: { CommandLine: 'ls', query: 'x' } }), 'deny', name);
    }
    assert.strictEqual(decide({}), 'deny', 'unreadable input');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
await check('tools: [desktop_apps] → izin ve bekçi sadece onu', async () => {
  scenario('tool');
  await runIt({ tools: ['desktop_apps'] });
  const [l] = logLines();
  assert.deepStrictEqual(JSON.parse(arg(l.argv, '--settings')).permissions.allow, ['mcp(handry/desktop_apps)']);
  assert.deepStrictEqual(JSON.parse(l.guard).tools, ['desktop_apps']);
  assert.ok(!('enabledTools' in JSON.parse(l.mcp).mcpServers.handry));
  const dir = agy.prepareWorkspace({ tools: ['desktop_apps'] });
  try {
    const decide = toolCall => JSON.parse(execFileSync(process.execPath, [path.join(dir, '.agents', 'guard.mjs')], { input: JSON.stringify({ toolCall }) }).toString()).decision;
    assert.strictEqual(decide({ name: 'call_mcp_tool', args: { ServerName: 'handry', ToolName: 'desktop_apps' } }), 'allow');
    assert.strictEqual(decide({ name: 'call_mcp_tool', args: { ServerName: 'handry', ToolName: 'desktop_click' } }), 'deny');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------------
// Events, usage, resume, abort, errors

await check('olaylar: biten cevap adımı metin, araç adı öneksiz, hata sonucu, dosyaya bırakılan resim, engellenen kendi aracı', async () => {
  scenario('tool');
  const { out, events } = await runIt({ sessionId: undefined });
  assert.deepStrictEqual(out, { text: 'Açık olanlar: Finder, Safari, Spotify.', sessionId: 'c0ffee00-1111-2222-3333-444455556666' });
  const kinds = events.map(e => e.type === 'tool' || e.type === 'tool_result' ? `${e.type}:${e.name}` : e.type === 'text' ? `text:${e.text}` : `status:${e.text}`);
  assert.deepStrictEqual(kinds, [
    'status:Gemini başladı',
    "status:Antigravity'nin kendi aracı engellendi: search_web",
    'text:Bakıyorum, açık uygulamalara.',
    'tool:desktop_apps', 'tool_result:desktop_apps',
    'tool:desktop_screenshot', 'tool_result:desktop_screenshot',
    'tool:browser_read', 'tool_result:browser_read',
    'text:Açık olanlar: Finder, Safari, Spotify.'
  ]);
  const r = events.filter(e => e.type === 'tool_result');
  assert.deepStrictEqual(r[0], { type: 'tool_result', name: 'desktop_apps', text: 'Finder, Safari, Spotify', isError: false, image: null });
  assert.strictEqual(r[1].text, 'ekran');
  assert.deepStrictEqual(r[1].image, { data: fs.readFileSync(IMG).toString('base64'), mimeType: 'image/png' });
  assert.deepStrictEqual([r[2].text, r[2].isError], ['Sayfa açık değil', true]);
  assert.deepStrictEqual(events.find(e => e.type === 'tool' && e.name === 'browser_read').args, { target: 'x' });
});
await check('kullanım: bu çalışmanın adımları (sonucun toplamı değil), who worker, model adı', async () => {
  await usage.flushUsage();
  const dir = path.join(process.env.JEVIS_HOME, 'usage');
  const lines = fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n')).map(l => JSON.parse(l));
  const last = lines.at(-1);
  assert.strictEqual(last.who, 'worker');
  assert.strictEqual(last.model, 'gemini-4-hydrogen-low');
  assert.deepStrictEqual([last.in, last.out, last.cr, last.n], [11025 + 2567 + 2219, 201 + 134 + 159, 8806 + 9324, 1]);
  assert.ok(!lines.some(l => l.in === 99999), 'the cumulative result is not used');
});
await check('devam: sessionId → --conversation <id>, aynı kimlik döner', async () => {
  scenario('tool');
  const { out } = await runIt({ sessionId: 'abc-123' });
  assert.strictEqual(arg(logLines()[0].argv, '--conversation'), 'abc-123');
  assert.strictEqual(out.sessionId, 'abc-123');
});
await check('kayıp konuşma: hata model çağrısından önce gelir, yeni konuşmayla bir kez yeniden', async () => {
  scenario('lost');
  const { out } = await runIt({ sessionId: 'gone-1' });
  const l = logLines();
  assert.strictEqual(l.length, 2);
  assert.strictEqual(arg(l[0].argv, '--conversation'), 'gone-1');
  assert.ok(!l[1].argv.includes('--conversation'));
  assert.strictEqual(out.text, 'Açık olanlar: Finder, Safari, Spotify.');
});
await check('durdur: SIGTERM, { text: "Durduruldu.", stopped: true }, o ana kadarki kullanım yazılır', async () => {
  scenario('slow');
  const ac = new AbortController();
  const events = [];
  const p = agy.run({ text: 'bekle', onEvent: e => { events.push(e); if (e.type === 'tool') setTimeout(() => ac.abort(), 50); }, signal: ac.signal });
  const t0 = Date.now();
  const out = await p;
  assert.deepStrictEqual(out, { text: 'Durduruldu.', sessionId: 'c0ffee00-1111-2222-3333-444455556666', stopped: true });
  assert.ok(Date.now() - t0 < 5000);
  assert.ok(logLines().some(l => l.got === 'SIGTERM'));
  await usage.flushUsage();
  const dir = path.join(process.env.JEVIS_HOME, 'usage');
  const last = fs.readdirSync(dir).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n')).map(l => JSON.parse(l)).at(-1);
  assert.strictEqual(last.in, 11176);
});
await check('kota bitti → okunur Türkçe hata', async () => {
  scenario('quota');
  await assert.rejects(() => runIt(), /Antigravity kotası doldu.*agy usage/);
});
await check('giriş gerekli → agy 60 sn beklemeden durdurulur, "agy login" hatası', async () => {
  scenario('auth');
  const t0 = Date.now();
  await assert.rejects(() => runIt(), /oturum yok ya da süresi doldu: Terminal'de agy login/);
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
});
await check('izinsiz araç ve boş cevap → anlaşılır metin (çökme yok)', async () => {
  scenario('denied');
  const { out, events } = await runIt();
  assert.match(out.text, /izin verilmeyen bir aracı/);
  assert.ok(events.some(e => e.type === 'status' && /engellendi: run_command/.test(e.text)));
});
await check('hata metinleri: oturum, kota, bilinmeyen model, diğerleri', async () => {
  assert.match(agy.errorText('authentication failed or timed out'), /agy login/);
  assert.match(agy.errorText('5-hour usage limit reached'), /kotası doldu/);
  assert.match(agy.errorText('RESOURCE_EXHAUSTED'), /kotası doldu/);
  assert.match(agy.errorText('unknown model "gemini-9"'), /modeli tanımıyor/);
  assert.match(agy.errorText('boom'), /^Antigravity hata verdi: boom$/);
});

// ---------------------------------------------------------------------------------------------------------------
// Models

await check('model: Hızlı (Sonnet) / boş / bilinmeyen → fast; Güçlü (Opus) → strong; ayardaki agy modeli olduğu gibi', async () => {
  assert.strictEqual(agy.pickModel(undefined), 'gemini-4-hydrogen-low');
  assert.strictEqual(agy.pickModel('claude-sonnet-5-5'), 'gemini-4-hydrogen-low');
  assert.strictEqual(agy.pickModel('claude-opus-5-5'), 'gemini-4-hydrogen-high');
  assert.strictEqual(agy.pickModel('gpt-5'), 'gemini-4-hydrogen-low');
  assert.strictEqual(agy.pickModel('gemini-4-hydrogen-high'), 'gemini-4-hydrogen-high');
  assert.strictEqual(agy.pickModel('gemini-4-hydrogen-medium'), 'gemini-4-hydrogen-low', 'not in the config');
  scenario('tool');
  await runIt({ model: 'claude-opus-5-5' });
  const l = logLines()[0];
  assert.strictEqual(arg(l.argv, '--model'), 'gemini-4-hydrogen-high');
  assert.ok(!l.argv.includes('--effort'), 'the config has no effort');
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} geçti, ${failed} kaldı`);
process.exit(failed ? 1 : 0);
