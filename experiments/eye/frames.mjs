// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (S18, "göze sor"): made-up frames with a known truth, drawn in code (tests/fixtures/eye-frames.mjs: flat
// shapes and a 5×7 block font; no font or image file added). A 2048-style game window (1000×750: title, score, the
// 4×4 board with coloured tiles and numbers), its game logic (for the loop comparison), and a score / progress frame.
import { canvas, rect, text, png } from '../../tests/fixtures/eye-frames.mjs';

/** A small seeded random (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const TILE = {
  0: [205, 193, 180], 2: [238, 228, 218], 4: [237, 224, 200], 8: [242, 177, 121], 16: [245, 149, 99], 32: [246, 124, 95], 64: [246, 94, 59],
  128: [237, 207, 114], 256: [237, 204, 97], 512: [237, 200, 80], 1024: [237, 197, 63], 2048: [237, 194, 46]
};
const DARK = [119, 110, 101];
const LIGHT = [249, 246, 242];

/** A random mid-game board: 16 numbers (0 = empty), tiles 2…2048, small ones more often. */
export function randomBoard(r) {
  const b = [];
  for (let i = 0; i < 16; i++) {
    if (r() < 0.3) { b.push(0); continue; }
    const k = Math.min(11, 1 + Math.floor(-Math.log(1 - r() * 0.999) * 2.2)); // 2^1…2^11, geometric
    b.push(2 ** k);
  }
  return b;
}

/** The game window as PNG bytes (1000×750). */
export function boardFrame(board, { score = 0, title = '2048' } = {}) {
  const c = canvas(1000, 750, [250, 248, 239]);
  text(c, 250, 40, title, DARK, 9);
  rect(c, 560, 40, 190, 70, [187, 173, 160]);
  text(c, 575, 50, 'SKOR', [238, 228, 218], 3);
  text(c, 575, 76, String(score), [255, 255, 255], 4);
  const X = 250, Y = 160, S = 500, G = 14, T = (S - 5 * G) / 4;
  rect(c, X, Y, S, S, [187, 173, 160]);
  board.forEach((v, i) => {
    const x = X + G + (i % 4) * (T + G), y = Y + G + Math.floor(i / 4) * (T + G);
    rect(c, Math.round(x), Math.round(y), Math.round(T), Math.round(T), TILE[v] || [60, 58, 50]);
    if (!v) return;
    const s = String(v).length <= 2 ? 7 : String(v).length === 3 ? 5 : 4;
    const w = String(v).length * 6 * s - s, h = 7 * s;
    text(c, Math.round(x + (T - w) / 2), Math.round(y + (T - h) / 2), String(v), v <= 4 ? DARK : LIGHT, s);
  });
  return png(c);
}

/** The board as the grid text the eye should answer ("." for empty). */
export const boardGrid = b => [0, 1, 2, 3].map(r => b.slice(r * 4, r * 4 + 4).map(v => (v ? String(v) : '.')).join(' ')).join('\n');

/** A score + progress bar frame (900×300): "SKOR <score>" and a bar filled pct %. */
export function scoreFrame({ score, pct }) {
  const c = canvas(900, 300, [245, 245, 248]);
  text(c, 40, 40, `SKOR ${score}`, [20, 20, 20], 7);
  rect(c, 40, 180, 820, 50, [210, 212, 220]);
  rect(c, 40, 180, Math.round((820 * pct) / 100), 50, [70, 150, 90]);
  return png(c);
}

// ---------------------------------------------------------------------------------------------------------------
// 2048 rules (for the loop: the moves really change the board, a new 2 or 4 appears after each)

function slideRow(row) {
  const t = row.filter(Boolean);
  const out = [];
  let gained = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === t[i + 1]) { out.push(t[i] * 2); gained += t[i] * 2; i++; } else out.push(t[i]);
  }
  while (out.length < 4) out.push(0);
  return { row: out, gained };
}
const LINES = {
  left: [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11], [12, 13, 14, 15]],
  right: [[3, 2, 1, 0], [7, 6, 5, 4], [11, 10, 9, 8], [15, 14, 13, 12]],
  up: [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15]],
  down: [[12, 8, 4, 0], [13, 9, 5, 1], [14, 10, 6, 2], [15, 11, 7, 3]]
};
/** A move → { board, gained, moved }. */
export function move(board, dir) {
  const b = [...board];
  let gained = 0;
  for (const line of LINES[dir]) {
    const r = slideRow(line.map(i => board[i]));
    line.forEach((i, k) => { b[i] = r.row[k]; });
    gained += r.gained;
  }
  return { board: b, gained, moved: b.some((v, i) => v !== board[i]) };
}
/** A new tile (2, sometimes 4) on a random empty cell. */
export function spawnTile(board, r) {
  const empty = board.map((v, i) => (v ? -1 : i)).filter(i => i >= 0);
  if (!empty.length) return board;
  const b = [...board];
  b[empty[Math.floor(r() * empty.length)]] = r() < 0.9 ? 2 : 4;
  return b;
}
/** How good a move is, roughly (for "were the moves sensible"): merges gained and empty cells after it. */
export function moveValue(board, dir) {
  const m = move(board, dir);
  if (!m.moved) return null;
  return m.gained + 4 * m.board.filter(v => !v).length;
}
