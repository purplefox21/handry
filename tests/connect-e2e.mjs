// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Connections (core/connect.js): Handry's MCP server in Claude Code, the Claude app, Codex, Antigravity (agy),
// Gemini CLI and Cursor. Everything in a throwaway home with a stand-in command runner: not installed / not connected /
// connected / connected to another copy for each app; connect then disconnect leaves the other entries and
// keys as they were (JSON deep-equal, TOML byte-for-byte); the backup is made once; a broken JSON file is
// not overwritten; Claude Code goes through its CLI with exactly the expected arguments; the snippet; the
// /api/connections handler. The real config files and the real claude CLI are never touched.
// Usage: node tests/connect-e2e.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert';

process.env.JEVIS_LANG = 'tr';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-connect-'));
process.env.JEVIS_HOME = path.join(root, 'jevis');
const { listConnections, connectionRow, connect, disconnect, snippet, connectionsRequest, CLIENT_IDS } = await import('../core/connect.js');

let failed = 0, passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`✅ ${name}`); } catch (err) { failed++; console.log(`❌ ${name}\n   ${err.message}`); }
}
async function checkAsync(name, fn) {
  try { await fn(); passed++; console.log(`✅ ${name}`); } catch (err) { failed++; console.log(`❌ ${name}\n   ${err.message}`); }
}

const NODE = '/opt/handry/node', SERVER = '/opt/handry/mcp/server.js';
const mk = p => fs.mkdirSync(p, { recursive: true });
const read = f => fs.readFileSync(f, 'utf-8');

/** A fresh home; `bins` are the commands on PATH; `apps` the .app bundles; `calls` what the runner was asked. */
function world({ bins = [], apps = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'w-'));
  const home = path.join(dir, 'home'), appDir = path.join(dir, 'Applications');
  mk(home); mk(appDir);
  for (const a of apps) mk(path.join(appDir, a));
  const calls = [];
  const ctx = {
    home, apps: [appDir], node: NODE, server: SERVER,
    which: name => (bins.includes(name) ? `/fake/bin/${name}` : null),
    run: async (bin, args) => {
      calls.push([bin, ...args]);
      // The stand-in claude CLI edits ~/.claude.json the way the real one does (top-level mcpServers).
      const file = path.join(home, '.claude.json');
      const data = fs.existsSync(file) ? JSON.parse(read(file)) : {};
      if (args[0] === 'mcp' && args[1] === 'add') {
        const sep = args.indexOf('--');
        data.mcpServers = { ...(data.mcpServers || {}), [args[4]]: { type: 'stdio', command: args[sep + 1], args: args.slice(sep + 2), env: {} } };
      } else if (args[0] === 'mcp' && args[1] === 'remove') {
        if (!data.mcpServers?.[args[4]]) return { code: 1, stdout: '', stderr: `No MCP server found with name: ${args[4]}` };
        delete data.mcpServers[args[4]];
      }
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
      return { code: 0, stdout: '', stderr: '' };
    }
  };
  return { home, ctx, calls, appDir };
}

const status = (ctx, id) => connectionRow(id, ctx).status;

// ---------------------------------------------------------------------------------------------------------------
// Nothing installed

{
  const { ctx } = world();
  check('hiçbiri kurulu değilken hepsi "Kurulu değil"', () => {
    const rows = listConnections(ctx);
    assert.deepStrictEqual(rows.map(r => r.id), CLIENT_IDS);
    assert.deepStrictEqual(CLIENT_IDS, ['claude-code', 'claude-app', 'codex', 'antigravity', 'gemini', 'cursor']);
    for (const r of rows) { assert.strictEqual(r.status, 'not_installed', r.id); assert.strictEqual(r.statusText, 'Kurulu değil'); }
  });
  await checkAsync('kurulu olmayana bağlamak hata, dosya yazılmaz', async () => {
    await assert.rejects(() => connect('cursor', ctx), /kurulu değil/);
    assert.ok(!fs.existsSync(path.join(ctx.home, '.cursor')));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The snippet

check('başka uygulama için ayar: mcpServers.handry { command, args }', () => {
  const { ctx } = world();
  assert.deepStrictEqual(snippet(ctx), { mcpServers: { handry: { command: NODE, args: [SERVER] } } });
});

// ---------------------------------------------------------------------------------------------------------------
// Claude Code (its CLI)

{
  const { home, ctx, calls } = world({ bins: ['claude'] });
  const claudeJson = path.join(home, '.claude.json');
  check('Claude Code: claude komutu var, ayar yok → Bağlı değil', () => assert.strictEqual(status(ctx, 'claude-code'), 'not_connected'));
  fs.writeFileSync(claudeJson, JSON.stringify({ numStartups: 7, mcpServers: { other: { command: 'x', args: [] } } }, null, 2));
  await checkAsync('Claude Code: bağla → tam olarak "claude mcp add --scope user handry -- <node> <server.js>"', async () => {
    const row = await connect('claude-code', ctx);
    assert.deepStrictEqual(calls, [['/fake/bin/claude', 'mcp', 'add', '--scope', 'user', 'handry', '--', NODE, SERVER]]);
    assert.strictEqual(row.status, 'connected');
    assert.strictEqual(row.statusText, 'Bağlı');
  });
  await checkAsync('Claude Code: kaldır → "claude mcp remove --scope user handry", diğer sunucu kalır', async () => {
    calls.length = 0;
    const row = await disconnect('claude-code', ctx);
    assert.deepStrictEqual(calls, [['/fake/bin/claude', 'mcp', 'remove', '--scope', 'user', 'handry']]);
    assert.strictEqual(row.status, 'not_connected');
    assert.deepStrictEqual(JSON.parse(read(claudeJson)), { numStartups: 7, mcpServers: { other: { command: 'x', args: [] } } });
  });
  await checkAsync('Claude Code: bağlı değilken kaldır komut çalıştırmaz', async () => {
    calls.length = 0;
    await disconnect('claude-code', ctx);
    assert.deepStrictEqual(calls, []);
  });
  await checkAsync('Claude Code: başka kopyaya bağlıysa → "Başka bir kopyaya bağlı"; bağla önce kaldırır sonra ekler', async () => {
    const data = JSON.parse(read(claudeJson));
    data.mcpServers.handry = { type: 'stdio', command: '/old/node', args: ['/old/handry/mcp/server.js'] };
    fs.writeFileSync(claudeJson, JSON.stringify(data));
    assert.strictEqual(status(ctx, 'claude-code'), 'other_path');
    assert.strictEqual(connectionRow('claude-code', ctx).statusText, 'Başka bir kopyaya bağlı');
    calls.length = 0;
    const row = await connect('claude-code', ctx);
    assert.deepStrictEqual(calls, [['/fake/bin/claude', 'mcp', 'remove', '--scope', 'user', 'handry'], ['/fake/bin/claude', 'mcp', 'add', '--scope', 'user', 'handry', '--', NODE, SERVER]]);
    assert.strictEqual(row.status, 'connected');
  });
  await checkAsync('Claude Code: CLI hata verirse hata metni döner', async () => {
    const failing = { ...ctx, run: async () => ({ code: 1, stdout: '', stderr: 'boom\nsomething went wrong' }) };
    await assert.rejects(() => connect('claude-code', failing), /claude mcp (add|remove): something went wrong|claude mcp add/);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// JSON clients: the Claude app, Antigravity, Gemini CLI, Cursor

const JSON_CLIENTS = [
  { id: 'claude-app', setup: w => mk(path.join(w.appDir, 'Claude.app')), file: h => path.join(h, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'), extra: {} },
  { id: 'antigravity', setup: w => mk(path.join(w.home, '.gemini', 'config')), file: h => path.join(h, '.gemini', 'config', 'mcp_config.json'), extra: {} },
  { id: 'gemini', setup: w => { w.ctx.which = n => (n === 'gemini' ? '/fake/bin/gemini' : null); }, file: h => path.join(h, '.gemini', 'settings.json'), extra: {} },
  { id: 'cursor', setup: w => mk(path.join(w.appDir, 'Cursor.app')), file: h => path.join(h, '.cursor', 'mcp.json'), extra: { type: 'stdio' } }
];

for (const cl of JSON_CLIENTS) {
  // No file yet: connect creates it, disconnect leaves only an empty mcpServers.
  {
    const w = world();
    cl.setup(w);
    const file = cl.file(w.home);
    check(`${cl.id}: kurulu, dosya yok → Bağlı değil`, () => assert.strictEqual(status(w.ctx, cl.id), 'not_connected'));
    await checkAsync(`${cl.id}: dosya yokken bağla → dosya yazılır, yedek yok`, async () => {
      const row = await connect(cl.id, w.ctx);
      assert.strictEqual(row.status, 'connected');
      assert.deepStrictEqual(JSON.parse(read(file)), { mcpServers: { handry: { ...cl.extra, command: NODE, args: [SERVER] } } });
      assert.ok(!fs.existsSync(`${file}.handry-backup`));
      assert.deepStrictEqual(fs.readdirSync(path.dirname(file)).filter(f => f.includes('handry-tmp')), []);
    });
  }
  // A file with other servers and other keys.
  {
    const w = world();
    cl.setup(w);
    const file = cl.file(w.home);
    mk(path.dirname(file));
    const original = { theme: 'dark', nested: { a: [1, 2, { b: null }] }, mcpServers: { github: { command: 'npx', args: ['-y', 'gh'], env: { T: '1' } }, files: { url: 'http://x' } }, zLast: true };
    const originalText = JSON.stringify(original, null, 4);
    fs.writeFileSync(file, originalText);
    await checkAsync(`${cl.id}: bağla → handry eklenir, diğer sunucular ve anahtarlar aynen`, async () => {
      await connect(cl.id, w.ctx);
      const now = JSON.parse(read(file));
      assert.deepStrictEqual(now.mcpServers.handry, { ...cl.extra, command: NODE, args: [SERVER] });
      const rest = structuredClone(now); delete rest.mcpServers.handry;
      assert.deepStrictEqual(rest, original);
      assert.strictEqual(status(w.ctx, cl.id), 'connected');
    });
    check(`${cl.id}: ilk değişiklikten önce yedek, içeriği eski dosya`, () => assert.strictEqual(read(`${file}.handry-backup`), originalText));
    await checkAsync(`${cl.id}: kaldır → sadece handry gider (derin eşit)`, async () => {
      const row = await disconnect(cl.id, w.ctx);
      assert.strictEqual(row.status, 'not_connected');
      assert.deepStrictEqual(JSON.parse(read(file)), original);
    });
    await checkAsync(`${cl.id}: yedek bir kez alınır (ikinci bağlamada üstüne yazılmaz)`, async () => {
      await connect(cl.id, w.ctx);
      assert.strictEqual(read(`${file}.handry-backup`), originalText);
      await disconnect(cl.id, w.ctx);
    });
    await checkAsync(`${cl.id}: başka kopyaya bağlı → other_path; bağla bu kopyaya çevirir, diğerleri aynen`, async () => {
      const data = JSON.parse(read(file));
      data.mcpServers.handry = { command: '/old/node', args: ['/Applications/Handry.app/Contents/Resources/app/mcp/server.js'] };
      fs.writeFileSync(file, JSON.stringify(data));
      assert.strictEqual(status(w.ctx, cl.id), 'other_path');
      await connect(cl.id, w.ctx);
      const now = JSON.parse(read(file));
      assert.deepStrictEqual(now.mcpServers.handry, { ...cl.extra, command: NODE, args: [SERVER] });
      delete now.mcpServers.handry;
      assert.deepStrictEqual(now, original);
    });
  }
  // A broken file is left alone.
  {
    const w = world();
    cl.setup(w);
    const file = cl.file(w.home);
    mk(path.dirname(file));
    const broken = '{ "mcpServers": { "a": 1, } // comment\n';
    fs.writeFileSync(file, broken);
    await checkAsync(`${cl.id}: geçerli JSON değilse dokunulmaz, anlaşılır hata`, async () => {
      await assert.rejects(() => connect(cl.id, w.ctx), /geçerli JSON değil; dokunmadım/);
      await assert.rejects(() => disconnect(cl.id, w.ctx), /geçerli JSON değil/);
      assert.strictEqual(read(file), broken);
      assert.ok(!fs.existsSync(`${file}.handry-backup`));
      const row = connectionRow(cl.id, w.ctx);
      assert.strictEqual(row.status, 'not_connected');
      assert.match(row.error, /geçerli JSON değil/);
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Codex (TOML, text edits)

{
  const w = world({ bins: ['codex'] });
  const file = path.join(w.home, '.codex', 'config.toml');
  check('codex: komut var, dosya yok → Bağlı değil', () => assert.strictEqual(status(w.ctx, 'codex'), 'not_connected'));
  await checkAsync('codex: dosya yokken bağla → sadece Handry tablosu', async () => {
    await connect('codex', w.ctx);
    assert.strictEqual(read(file), `[mcp_servers.handry]\ncommand = "${NODE}"\nargs = ["${SERVER}"]\n`);
    assert.strictEqual(status(w.ctx, 'codex'), 'connected');
    await disconnect('codex', w.ctx);
    assert.strictEqual(read(file), '');
  });
}
{
  const w = world();
  mk(path.join(w.home, '.codex'));
  const file = path.join(w.home, '.codex', 'config.toml');
  const original = [
    '# my codex settings',
    'model = "gpt-5"   # comment',
    'approval_policy = "on-request"',
    '',
    '[mcp_servers.context7]',
    'command = "npx"',
    'args = ["-y", "@upstash/context7-mcp"]',
    '',
    '[mcp_servers.context7.env]',
    "MY_ENV_VAR = 'x'",
    '',
    '[profiles.fast]',
    'model = "o4-mini"',
    ''
  ].join('\n');
  fs.writeFileSync(file, original);
  check('codex: klasör var → kurulu sayılır, Bağlı değil', () => assert.strictEqual(status(w.ctx, 'codex'), 'not_connected'));
  await checkAsync('codex: bağla → sona Handry tablosu, önceki metin bayt bayt aynı', async () => {
    await connect('codex', w.ctx);
    const now = read(file);
    assert.ok(now.startsWith(original), 'the original text is a prefix');
    assert.strictEqual(now.slice(original.length), `\n[mcp_servers.handry]\ncommand = "${NODE}"\nargs = ["${SERVER}"]\n`);
    assert.strictEqual(status(w.ctx, 'codex'), 'connected');
    assert.strictEqual(read(`${file}.handry-backup`), original);
  });
  await checkAsync('codex: kaldır → dosya bayt bayt eskisi', async () => {
    await disconnect('codex', w.ctx);
    assert.strictEqual(read(file), original);
    assert.strictEqual(status(w.ctx, 'codex'), 'not_connected');
  });
  await checkAsync('codex: ortadaki başka kopya tablosu (alt tablosuyla) → other_path; bağla yerinde değiştirir, kaldır sadece onu siler', async () => {
    const mid = original.replace('[profiles.fast]', `[mcp_servers.handry]\ncommand = "/old/node"\nargs = ["/old/mcp/server.js"]\n\n[mcp_servers.handry.env]\nA = "1"\n\n[profiles.fast]`);
    fs.writeFileSync(file, mid);
    assert.strictEqual(status(w.ctx, 'codex'), 'other_path');
    await connect('codex', w.ctx);
    const now = read(file);
    assert.strictEqual(now, original.replace('[profiles.fast]', `[mcp_servers.handry]\ncommand = "${NODE}"\nargs = ["${SERVER}"]\n\n[profiles.fast]`));
    assert.strictEqual(status(w.ctx, 'codex'), 'connected');
    await disconnect('codex', w.ctx);
    assert.strictEqual(read(file), original);
    assert.strictEqual(read(`${file}.handry-backup`), original, 'the backup stays the first one');
  });
  await checkAsync('codex: "handry2" ya da başka tablolar Handry sanılmaz', async () => {
    const other = `${original}\n[mcp_servers.handry2]\ncommand = "x"\n`;
    fs.writeFileSync(file, other);
    assert.strictEqual(status(w.ctx, 'codex'), 'not_connected');
    await disconnect('codex', w.ctx);
    assert.strictEqual(read(file), other);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Antigravity (agy) and the Gemini CLI next to it

{
  const w = world({ bins: ['agy'] });
  const file = path.join(w.home, '.gemini', 'config', 'mcp_config.json');
  check('antigravity: agy komutu var → kurulu, Bağlı değil; etiket "Antigravity (Gemini)"', () => {
    const row = connectionRow('antigravity', w.ctx);
    assert.strictEqual(row.status, 'not_connected');
    assert.strictEqual(row.label, 'Antigravity (Gemini)');
    assert.strictEqual(row.file, file);
  });
  await checkAsync('antigravity: boş (0 bayt) dosyaya bağla → `agy mcp add`in yazdığı biçim (command, args)', async () => {
    mk(path.dirname(file));
    fs.writeFileSync(file, '');
    await connect('antigravity', w.ctx);
    // `HOME=<temp> agy mcp add handry <node> <server>` (agy 1.5.32) writes { mcpServers: { handry: { args, command, disabled: false } } }
    assert.deepStrictEqual(JSON.parse(read(file)), { mcpServers: { handry: { command: NODE, args: [SERVER] } } });
    assert.strictEqual(status(w.ctx, 'antigravity'), 'connected');
    assert.strictEqual(read(`${file}.handry-backup`), '', 'the empty file is backed up once');
  });
  await checkAsync('antigravity: "disabled": true → Bağlı değil; bağla yeniden açar, diğer sunucu aynen', async () => {
    const other = { args: ['-y', 'gh'], command: 'npx', disabled: false, env: { T: '1' } };
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { github: other, handry: { args: [SERVER], command: NODE, disabled: true, env: {} } } }, null, 2));
    assert.strictEqual(status(w.ctx, 'antigravity'), 'not_connected');
    await connect('antigravity', w.ctx);
    const now = JSON.parse(read(file));
    assert.deepStrictEqual(now.mcpServers.handry, { command: NODE, args: [SERVER] });
    assert.deepStrictEqual(now.mcpServers.github, other);
    assert.strictEqual(status(w.ctx, 'antigravity'), 'connected');
    await disconnect('antigravity', w.ctx);
    assert.deepStrictEqual(JSON.parse(read(file)), { mcpServers: { github: other } });
  });
  check('gemini: agy\'nin yaptığı ~/.gemini klasörü Gemini CLI\'yi kurulu göstermez', () => {
    assert.ok(fs.existsSync(path.join(w.home, '.gemini')));
    assert.strictEqual(status(w.ctx, 'gemini'), 'not_installed');
  });
  check('gemini: ~/.gemini/settings.json varsa kurulu; etiket API anahtarı / kurumsal olduğunu söyler', () => {
    fs.writeFileSync(path.join(w.home, '.gemini', 'settings.json'), '{}');
    const row = connectionRow('gemini', w.ctx);
    assert.strictEqual(row.status, 'not_connected');
    assert.strictEqual(row.label, 'Gemini CLI (API anahtarı / kurumsal)');
  });
}
{
  const w = world({ apps: ['Antigravity.app'] });
  check('antigravity: sadece Antigravity.app varken de kurulu sayılır', () => assert.strictEqual(status(w.ctx, 'antigravity'), 'not_connected'));
}

// ---------------------------------------------------------------------------------------------------------------
// The /api/connections handler (without the HTTP server)

{
  const w = world({ bins: ['claude'], apps: ['Cursor.app'] });
  await checkAsync('GET /api/connections → satırlar ve ayar', async () => {
    const r = await connectionsRequest('GET', undefined, w.ctx);
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body.clients.map(c => [c.id, c.status]), [['claude-code', 'not_connected'], ['claude-app', 'not_installed'], ['codex', 'not_installed'], ['antigravity', 'not_installed'], ['gemini', 'not_installed'], ['cursor', 'not_connected']]);
    assert.deepStrictEqual(r.body.snippet, snippet(w.ctx));
  });
  await checkAsync('POST /api/connections connect / disconnect → yeni satır', async () => {
    let r = await connectionsRequest('POST', { id: 'cursor', action: 'connect' }, w.ctx);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.client.status, 'connected');
    r = await connectionsRequest('POST', { id: 'cursor', action: 'disconnect' }, w.ctx);
    assert.strictEqual(r.body.client.status, 'not_connected');
  });
  await checkAsync('POST /api/connections: bilinmeyen uygulama, yanlış action, kurulu olmayan → 400 ve hata metni', async () => {
    assert.strictEqual((await connectionsRequest('POST', { id: 'nope', action: 'connect' }, w.ctx)).status, 400);
    assert.strictEqual((await connectionsRequest('POST', { id: 'cursor', action: 'explode' }, w.ctx)).status, 400);
    const r = await connectionsRequest('POST', { id: 'gemini', action: 'connect' }, w.ctx);
    assert.strictEqual(r.status, 400);
    assert.match(r.body.error, /kurulu değil/);
    assert.strictEqual(r.body.client.status, 'not_installed');
  });
}

check('sunucuda iki rota var ve core/connect.js kullanıyor', () => {
  const src = read(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'app', 'server.js'));
  assert.match(src, /'GET \/api\/connections'/);
  assert.match(src, /'POST \/api\/connections'/);
  assert.match(src, /from '..\/core\/connect.js'/);
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n${passed} geçti, ${failed} kaldı`);
process.exit(failed ? 1 : 0);
