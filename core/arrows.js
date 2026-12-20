// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Direction words said aloud ("sağ", "sola kaydır", "aşağı aşağı sağ"): arrow keys or the wheel?
// In a game, a slide show, a photo viewer or a video editor the arrows are the controls, so Handry presses
// them; anywhere else "aşağı kaydır" scrolls the page as before. Game mode ("oyun modu aç") makes every
// direction an arrow key, in any app, until it is turned off (~/.jevis/arrow-mode.json).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOME } from './config.js';

const MODE = () => path.join(HOME, 'arrow-mode.json');

/** Game mode: { on, since } (directions are arrow keys everywhere). */
export function arrowMode() {
  try {
    const m = JSON.parse(fs.readFileSync(MODE(), 'utf8'));
    return { on: Boolean(m.on), since: m.since || null };
  } catch { return { on: false, since: null }; }
}

export function setArrowMode(on) {
  fs.mkdirSync(path.dirname(MODE()), { recursive: true });
  fs.writeFileSync(MODE(), JSON.stringify({ on: Boolean(on), since: on ? new Date().toISOString() : null }));
  return arrowMode();
}

// Apps whose arrows are their controls: slides, photos, video players and editors.
const ARROW_APPS = new Set([
  'com.apple.iWork.Keynote', 'com.microsoft.Powerpoint', 'com.apple.Preview', 'com.apple.Photos', 'com.apple.QuickTimePlayerX',
  'com.apple.FinalCut', 'com.apple.FinalCutTrial', 'com.apple.iMovieApp', 'com.lemon.lvoverseas', 'com.blackmagic-design.DaVinciResolve',
  'org.videolan.vlc', 'com.colliderli.iina', 'com.apple.TV', 'com.apple.Music'
]);
const ARROW_PREFIX = /^com\.adobe\.(?:PremierePro|AfterEffects|Premiere)|^com\.apple\.(?:FinalCut|iWork\.Keynote)/;
// A web page whose title says it is a game or slides (2048 in Chrome, Google Slides…)
const ARROW_TITLE = /(?<![\p{L}\d])(?:2048|game|games|oyun\p{L}*|tetris|snake|pac-?man|sokoban|flappy|slides|slayt\p{L}*|sunum\p{L}*|presentation|keynote|powerpoint|canva)(?![\p{L}\d])/iu;

const categoryCache = new Map();
/** The app bundle's category and whether it is a Steam game, from its executable's path (pid). */
function appKind(pid, bundleId) {
  const key = `${bundleId}|${pid}`;
  if (categoryCache.has(key)) return categoryCache.get(key);
  let kind = { category: '', steam: false };
  try {
    const exe = execFileSync('ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf8', timeout: 800 }).trim();
    const bundle = exe.match(/^(.*?\.app)\//)?.[1];
    kind.steam = /\/steamapps\/common\//i.test(exe);
    if (bundle) {
      try { kind.category = execFileSync('plutil', ['-extract', 'LSApplicationCategoryType', 'raw', path.join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8', timeout: 800, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
    }
  } catch {}
  categoryCache.set(key, kind);
  return kind;
}

/**
 * Why the front app takes arrow keys for directions (a short reason), or null when the wheel is meant.
 * front: hands/desktop.js frontmost() ({ app, bundleId, pid, window }); kindOf lets tests stand in for ps/plutil.
 */
export function arrowsFor(front, { kindOf = appKind, mode = arrowMode() } = {}) {
  if (mode.on) return 'game mode';
  if (!front) return null;
  const id = String(front.bundleId || '');
  if (ARROW_APPS.has(id) || ARROW_PREFIX.test(id)) return 'app';
  if (ARROW_TITLE.test(String(front.window || ''))) return 'title';
  if (front.pid) {
    const k = kindOf(front.pid, id);
    if (k.steam) return 'steam';
    if (/games$/i.test(k.category)) return 'game';
  }
  return null;
}
