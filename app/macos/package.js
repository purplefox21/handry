// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The app people download: Handry.app with everything it needs inside it (its own Node, the server's files,
// the Swift helpers, for Apple silicon and Intel), in a disk image to drag to Applications. Nothing else has to
// be installed: no Xcode tools, no Homebrew, no terminal. Used by `node cli.js app package`.
//
// Signed with a "Developer ID Application" certificate and notarized by Apple when both are set up
// (xcrun notarytool store-credentials handry-notary); only then does macOS open it without a warning on other
// Macs. Without them it is signed with what this Mac has, which is fine for trying it out.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { ROOT } from '../../core/config.js';
import { APP } from '../../core/brand.js';
import { buildApp, APP_PATH, APP_SOURCES, APP_FRAMEWORKS, HELPERS, BUNDLE_ID, usageStrings } from './build.js';
import { minifyTree } from './minify.js';

/** The Node the app brings. Handry is developed on this major version. */
const NODE_VERSION = 'v26.13.0';
/** What that Node needs. */
const MIN_MACOS = '13.5';
const ARCHS = [['arm64', 'arm64'], ['x86_64', 'x64']]; // swift's name, Node's name
const NOTARY_PROFILE = 'handry-notary';

const WORK = path.join(ROOT, 'dist', 'package');
const CACHE = path.join(ROOT, 'dist', 'node-cache');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')).version;
export const DMG = path.join(ROOT, 'dist', `${APP.name}-${VERSION}.dmg`);

/** What the server needs at run time. The Swift sources, tests and notes stay out. */
const SERVER_FILES = ['core', 'hands', 'guard', 'brain', 'mcp', 'voice', 'recipes', 'appstore', 'docs', 'app/server.js', 'app/public', 'app/macos/build.js', 'app/macos/autostart.js', 'cli.js', 'package.json', 'handry.config.json', 'LICENSE.md', 'NOTICE', 'README.md', 'node_modules'];
// @mediapipe is only used on the experimental branch (hand gestures); 40 MB nobody would use.
const LEFT_OUT = /(^|\/)(\.DS_Store|@mediapipe|ax-helper|dialog|say-helper|\.bin|.*\.map|.*\.d\.ts|.*\.d\.mts|.*\.d\.cts)$/;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'pipe', ...opts });
const say = (m) => console.log(m);

function downloadNode(nodeArch) {
  const name = `node-${NODE_VERSION}-darwin-${nodeArch}`;
  const bin = path.join(CACHE, name, 'bin', 'node');
  if (fs.existsSync(bin)) return bin;
  fs.mkdirSync(CACHE, { recursive: true });
  const tar = path.join(CACHE, `${name}.tar.gz`);
  say(`  Node ${NODE_VERSION} (${nodeArch}) indiriliyor…`);
  run('curl', ['-fsSL', '-o', tar, `https://nodejs.org/dist/${NODE_VERSION}/${name}.tar.gz`], { timeout: 600000 });
  const sums = run('curl', ['-fsSL', `https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`], { timeout: 60000 }).toString();
  const expected = sums.split('\n').find(l => l.endsWith(`  ${name}.tar.gz`))?.split(/\s+/)[0];
  const actual = crypto.createHash('sha256').update(fs.readFileSync(tar)).digest('hex');
  if (!expected || expected !== actual) throw new Error(`${name}: checksum does not match nodejs.org's list`);
  run('tar', ['-xzf', tar, '-C', CACHE, `${name}/bin/node`]);
  fs.rmSync(tar, { force: true });
  return bin;
}

/** Compiles a Swift program for both kinds of Mac into one file. */
function universal(out, sources, extra = []) {
  const parts = ARCHS.map(([arch]) => {
    const part = path.join(WORK, 'obj', `${path.basename(out)}-${arch}`);
    fs.mkdirSync(path.dirname(part), { recursive: true });
    run('swiftc', ['-O', '-target', `${arch}-apple-macos13.0`, '-o', part, ...sources, ...extra], { maxBuffer: 64 * 1024 * 1024 });
    return part;
  });
  run('lipo', ['-create', ...parts, '-output', out]);
}

const isMachO = file => {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(4);
  fs.readSync(fd, head, 0, 4, 0);
  fs.closeSync(fd);
  return ['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'].includes(head.toString('hex'));
};

function* filesIn(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* filesIn(p);
    else if (e.isFile()) yield p;
  }
}

/** Developer ID first (other Macs accept it once notarized), then what is on this Mac; '-' when there is nothing. */
function pickIdentity() {
  let list = '';
  try { list = run('security', ['find-identity', '-v', '-p', 'codesigning']).toString(); } catch {}
  return list.match(/"(Developer ID Application: [^"]+)"/)?.[1] || list.match(/"(Apple Development: [^"]+)"/)?.[1] || '-';
}

const plist = values => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${values.map(k => `<key>${k}</key><true/>`).join('')}</dict></plist>
`;

function sign(target, identity, entitlementValues, identifier) {
  const args = ['--force', '--sign', identity];
  if (identity !== '-') args.push('--options', 'runtime', identity.startsWith('Developer ID') ? '--timestamp' : '--timestamp=none');
  if (identifier) args.push('--identifier', identifier);
  if (entitlementValues?.length) {
    const file = path.join(WORK, `entitlements-${crypto.randomBytes(4).toString('hex')}.plist`);
    fs.writeFileSync(file, plist(entitlementValues));
    args.push('--entitlements', file);
  }
  run('codesign', [...args, target]);
}

const APP_RIGHTS = ['com.apple.security.automation.apple-events', 'com.apple.security.device.audio-input'];
const NODE_RIGHTS = ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory'];

function buildBundle(identity) {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  // The icons, the pets and the Info.plist come from the normal build, in English; Turkish beside it.
  const langBefore = process.env.JEVIS_LANG;
  process.env.JEVIS_LANG = 'en';
  buildApp();
  const english = usageStrings();
  process.env.JEVIS_LANG = 'tr';
  const turkish = usageStrings();
  if (langBefore === undefined) delete process.env.JEVIS_LANG; else process.env.JEVIS_LANG = langBefore;

  const app = path.join(WORK, `${APP.name}.app`);
  run('ditto', [APP_PATH, app]);
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');
  const infoPlist = path.join(contents, 'Info.plist');
  for (const key of ['JEVISRoot', 'JEVISNode']) run('plutil', ['-remove', key, infoPlist]); // paths of this Mac
  for (const [key, value] of [['CFBundleShortVersionString', VERSION], ['CFBundleVersion', VERSION], ['LSMinimumSystemVersion', MIN_MACOS], ['CFBundleDevelopmentRegion', 'en']]) {
    run('plutil', ['-replace', key, '-string', value, infoPlist]);
  }
  for (const [lang, strings] of [['en', english], ['tr', turkish]]) {
    const dir = path.join(resources, `${lang}.lproj`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'InfoPlist.strings'), Object.entries(strings).map(([k, v]) => `"${k}" = "${v.replace(/"/g, '\\"')}";`).join('\n') + '\n');
  }

  say('  Uygulama iki işlemci için derleniyor…');
  universal(path.join(contents, 'MacOS', APP.name), APP_SOURCES, APP_FRAMEWORKS);

  say('  Sunucu dosyaları kopyalanıyor…');
  const server = path.join(resources, 'handry');
  for (const item of SERVER_FILES) {
    const from = path.join(ROOT, item);
    if (!fs.existsSync(from)) continue;
    const to = path.join(server, item);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true, filter: f => !LEFT_OUT.test(f) });
  }
  const small = minifyTree(server);
  say(`  Kod okunmaz hâle getirildi (${small.files} dosya, ${Math.round(small.before / 1024)} → ${Math.round(small.after / 1024)} KB)`);

  say('  Yardımcılar derleniyor…');
  const bin = path.join(server, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const [name, source] of HELPERS) universal(path.join(bin, name), [path.join(ROOT, source)]);

  const helpers = path.join(contents, 'Helpers');
  fs.mkdirSync(helpers, { recursive: true });
  const node = path.join(helpers, 'node');
  run('lipo', ['-create', ...ARCHS.map(([, a]) => downloadNode(a)), '-output', node]);

  say(`  İmzalanıyor (${identity === '-' ? 'geçici imza' : identity})…`);
  sign(node, identity, NODE_RIGHTS, `${BUNDLE_ID}.node`);
  sign(path.join(bin, 'jevis-ax'), identity, APP_RIGHTS, `${BUNDLE_ID}.ax`);
  sign(path.join(bin, 'handry-dialog'), identity, [], `${BUNDLE_ID}.dialog`);
  sign(path.join(bin, 'handry-say'), identity, [], `${BUNDLE_ID}.say`);
  // Anything else that is a program (a package could bring one) has to be signed too, or Apple refuses the whole app.
  const done = new Set([node, path.join(bin, 'jevis-ax'), path.join(bin, 'handry-dialog'), path.join(bin, 'handry-say'), path.join(contents, 'MacOS', APP.name)]);
  for (const file of filesIn(contents)) if (!done.has(file) && isMachO(file)) sign(file, identity);
  sign(app, identity, APP_RIGHTS);
  return app;
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * The window people drag Handry out of: an arrow picture and the two icons in their places.
 * Finder sets them itself. Since macOS 26 Finder no longer shows a picture written by other tools
 * (dmgbuild's still places the icons, the window stays plain), while one Finder sets with the picture
 * already on the volume also shows on older systems. This needs Finder running and the terminal
 * allowed to control it (macOS asks once). Without that: dmgbuild; without dmgbuild: a plain image.
 */
function makeImage(app) {
  fs.rmSync(DMG, { force: true });
  const art = path.join(WORK, 'background');
  try {
    run('swift', [path.join(ROOT, 'app', 'macos', 'dmg-background.swift'), art], { timeout: 180000 });
  } catch (err) {
    say(`  (Ok resmi çizilemedi, düz görüntü: ${String(err.stderr || err.message).slice(0, 160)})`);
    return plainImage(app);
  }
  try {
    return finderImage(app, art);
  } catch (err) {
    say(`  (Finder pencereyi düzenleyemedi, dmgbuild deneniyor; macOS 26'da ok görünmez: ${String(err.stderr || err.message).slice(0, 160)})`);
  }
  try {
    return dmgbuildImage(app, art);
  } catch (err) {
    say(`  (Oklu pencere yapılamadı, düz görüntü: ${String(err.stderr || err.message).slice(0, 160)})`);
  }
  plainImage(app);
}

function finderImage(app, art) {
  const name = APP.name;
  const volume = `/Volumes/${name}`;
  if (fs.existsSync(volume)) {
    // Usually an earlier Handry image left open; anything else with this name is not ours to eject.
    if (!run('hdiutil', ['info']).toString().split('\n').some(line => line.endsWith(`\t${volume}`))) throw new Error(`${volume} is in use`);
    run('hdiutil', ['detach', volume, '-force'], { timeout: 60000 });
  }
  const rw = path.join(WORK, 'image-rw.dmg');
  fs.rmSync(rw, { force: true });
  const megabytes = Math.ceil(Number(run('du', ['-sm', app]).toString().split('\t')[0]) * 1.2) + 40;
  run('hdiutil', ['create', '-size', `${megabytes}m`, '-fs', 'HFS+', '-volname', name, '-ov', rw], { timeout: 120000 });
  run('hdiutil', ['attach', rw, '-readwrite', '-noverify', '-noautoopen'], { timeout: 120000 });
  try {
    if (!fs.existsSync(volume)) throw new Error(`the image did not mount at ${volume}`);
    run('ditto', [app, path.join(volume, `${name}.app`)]);
    fs.symlinkSync('/Applications', path.join(volume, 'Applications'));
    // The picture has to be on the volume before Finder is told about it; Retina and normal screens in one file.
    fs.mkdirSync(path.join(volume, '.background'));
    run('tiffutil', ['-cathidpicheck', `${art}.png`, `${art}@2x.png`, '-out', path.join(volume, '.background', 'background.tiff')]);
    // The picture goes last: changing the icon size afterwards drops it.
    run('osascript', ['-e', `
tell application "Finder"
  tell disk "${name}"
    open
    set current view of container window to icon view
    set toolbar visible of container window to false
    set statusbar visible of container window to false
    set the bounds of container window to {200, 120, 860, 540}
    set viewOptions to the icon view options of container window
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 128
    set text size of viewOptions to 13
    set position of item "${name}.app" of container window to {165, 190}
    set position of item "Applications" of container window to {495, 190}
    set background picture of viewOptions to file ".background:background.tiff"
    close
    open
    update without registering applications
    delay 2
    close
  end tell
end tell`], { timeout: 90000 });
    if (!fs.existsSync(path.join(volume, '.DS_Store'))) throw new Error('Finder did not save the window');
    fs.rmSync(path.join(volume, '.fseventsd'), { recursive: true, force: true });
    run('sync');
  } finally {
    for (let attempt = 0; fs.existsSync(volume) && attempt < 5; attempt++) {
      try { run('hdiutil', ['detach', volume, ...(attempt === 4 ? ['-force'] : [])], { timeout: 60000 }); } catch { pause(1000); }
    }
  }
  run('hdiutil', ['convert', rw, '-format', 'ULFO', '-o', DMG], { timeout: 600000 });
  fs.rmSync(rw, { force: true });
}

/** dmgbuild needs no Finder: the icons get their places, but macOS 26 doesn't show its picture. */
function dmgbuildImage(app, art) {
  const venv = path.join(ROOT, 'dist', 'dmg-venv');
  const dmgbuild = path.join(venv, 'bin', 'dmgbuild');
  if (!fs.existsSync(dmgbuild)) {
    run('python3', ['-m', 'venv', venv], { timeout: 120000 });
    run(path.join(venv, 'bin', 'pip'), ['install', '--quiet', 'dmgbuild==1.6.5'], { timeout: 300000 });
  }
  const settings = path.join(WORK, 'dmg-settings.py');
  fs.writeFileSync(settings, `
import os.path
app = defines['app']
files = [app]
symlinks = {'Applications': '/Applications'}
format = 'ULFO'
background = defines['art'] + '.png'
window_rect = ((200, 120), (660, 420))
default_view = 'icon-view'
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
icon_size = 128
text_size = 13
icon_locations = {os.path.basename(app): (165, 190), 'Applications': (495, 190)}
`);
  run(dmgbuild, ['-s', settings, '-D', `app=${app}`, '-D', `art=${art}`, APP.name, DMG], { timeout: 600000 });
}

function plainImage(app) {
  fs.rmSync(DMG, { force: true });
  const stage = path.join(WORK, 'image');
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  run('ditto', [app, path.join(stage, `${APP.name}.app`)]);
  fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
  run('hdiutil', ['create', '-volname', APP.name, '-srcfolder', stage, '-ov', '-format', 'ULFO', DMG], { timeout: 600000 });
}

const notaryReady = () => spawnSync('xcrun', ['notarytool', 'history', '--keychain-profile', NOTARY_PROFILE], { stdio: 'ignore', timeout: 30000 }).status === 0;

export function packageApp() {
  const identity = pickIdentity();
  say(`${APP.name} ${VERSION} paketleniyor`);
  const app = buildBundle(identity);
  say('  Disk görüntüsü yapılıyor…');
  makeImage(app);
  if (identity !== '-') sign(DMG, identity);
  let notarized = false;
  if (identity.startsWith('Developer ID') && notaryReady()) {
    say('  Apple onayı bekleniyor (birkaç dakika)…');
    run('xcrun', ['notarytool', 'submit', DMG, '--keychain-profile', NOTARY_PROFILE, '--wait'], { timeout: 1800000 });
    run('xcrun', ['stapler', 'staple', DMG], { timeout: 120000 });
    notarized = true;
  }
  return { dmg: DMG, identity, notarized, megabytes: Math.round(fs.statSync(DMG).size / 1048576), sha256: crypto.createHash('sha256').update(fs.readFileSync(DMG)).digest('hex') };
}
