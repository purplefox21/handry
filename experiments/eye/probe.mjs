#!/usr/bin/env node
// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (S18): how well and how fast the Haiku eye (core/eye.js, desktop_look's prompt, the real `claude` CLI)
// reads made-up frames with a known truth: (a) 20 2048 boards as "grid 4x4", (b) 10 score + progress bar frames,
// (c) 10 chess positions (Apple Symbols glyphs, chess.swift) as "grid 8x8". One look at a time, the eye warmed first.
// The pictures go to the eye as JPEG (sips, like desktop.windowFrame). Nothing else is touched; the usage rows go to a
// throwaway Handry home. Results: experiments/eye/out/probe.json (not committed) and the console.
//   node experiments/eye/probe.mjs [--only board|score|chess]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.JEVIS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-probe-'));
process.env.JEVIS_LANG = 'en';
process.env.JEVIS_JEV = 'off';
const E = await import('../../core/eye.js');
const F = await import('./frames.mjs');

const ONLY = (() => { const i = process.argv.indexOf('--only'); return i >= 0 ? process.argv[i + 1] : null; })();
const OUT = path.join(here, 'out');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-eye-frames-'));
fs.mkdirSync(OUT, { recursive: true });

/** PNG bytes → the eye's JPEG (sips, long side ≤ 1000 like desktop_look) → { base64, mimeType, width, height }. */
function asJpeg(pngBytes, name) {
  const src = path.join(TMP, `${name}.png`), dst = path.join(TMP, `${name}.jpg`);
  fs.writeFileSync(src, pngBytes);
  execFileSync('sips', ['-s', 'format', 'jpeg', '-Z', '1000', src, '--out', dst], { stdio: 'ignore' });
  const info = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', dst]).toString();
  return { base64: fs.readFileSync(dst).toString('base64'), mimeType: 'image/jpeg', width: Number(info.match(/pixelWidth: (\d+)/)[1]), height: Number(info.match(/pixelHeight: (\d+)/)[1]) };
}

const eye = E.createEye({ system: E.lookPrompt, model: 'claude-haiku-4-5', rotateEvery: 15, firstAnswerSec: 30 });
eye.warm();
await new Promise(r => setTimeout(r, 4000));

async function ask(image, question, format) {
  const text = E.lookQuestion({ question, format, app: 'Test', window: 'frame', width: image.width, height: image.height });
  const r = await eye.look({ text, image }, { totalMs: 30000 });
  const u = (r.usage || []).reduce((s, e) => ({ input: s.input + (e.input || 0), output: s.output + (e.output || 0), cacheRead: s.cacheRead + (e.cacheRead || 0), cacheWrite: s.cacheWrite + (e.cacheWrite || 0) }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  return { answer: E.cleanAnswer(r.text, format), ms: r.ms, firstMs: r.firstMs, usage: u };
}
const cellsOf = (g, cols) => g.split('\n').map(l => l.trim().split(/\s+/)).map(row => Array.from({ length: cols }, (_, i) => row[i] ?? '?'));
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const results = {};

// (a) 2048 boards
if (!ONLY || ONLY === 'board') {
  const r = F.rng(2048);
  const rows = [];
  for (let n = 0; n < 20; n++) {
    const board = F.randomBoard(r);
    const truth = F.boardGrid(board);
    const img = asJpeg(F.boardFrame(board, { score: Math.floor(r() * 30000) }), `board${n}`);
    const a = await ask(img, 'the 2048 board: the number on each tile', 'grid 4x4');
    const want = cellsOf(truth, 4), got = cellsOf(a.answer, 4);
    let right = 0;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (got[i]?.[j] === want[i][j]) right++;
    rows.push({ n, right, wrong: 16 - right, full: right === 16, ms: a.ms, firstMs: a.firstMs, usage: a.usage, truth, answer: a.answer });
    console.log(`board ${n}: ${right}/16 ${a.ms} ms in ${a.usage.input} cr ${a.usage.cacheRead} cw ${a.usage.cacheWrite} out ${a.usage.output}${right < 16 ? `\n  want ${truth.replace(/\n/g, ' | ')}\n  got  ${a.answer.replace(/\n/g, ' | ')}` : ''}`);
  }
  results.board = rows;
}

// (b) score + progress bar
if (!ONLY || ONLY === 'score') {
  const r = F.rng(77);
  const rows = [];
  for (let n = 0; n < 10; n++) {
    const score = Math.floor(r() * 99999), pct = Math.round(r() * 100);
    const img = asJpeg(F.scoreFrame({ score, pct }), `score${n}`);
    const a = await ask(img, 'the number after SKOR, and how full the green progress bar is (percent of its grey track)', 'score=<number> bar=<percent>%');
    const s = Number(a.answer.match(/score\s*=\s*(\d+)/i)?.[1]), b = Number(a.answer.match(/bar\s*=\s*(\d+)/i)?.[1]);
    rows.push({ n, score, pct, gotScore: s, gotPct: b, scoreRight: s === score, barErr: Number.isFinite(b) ? Math.abs(b - pct) : null, ms: a.ms, usage: a.usage, answer: a.answer });
    console.log(`score ${n}: ${score} ${pct}% → ${a.answer} (${a.ms} ms)`);
  }
  results.score = rows;
}

// (c) chess positions
if (!ONLY || ONLY === 'chess') {
  const bin = path.join(TMP, 'chess');
  execFileSync('swiftc', ['-O', path.join(here, 'chess.swift'), '-o', bin], { stdio: 'ignore' });
  const FENS = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
    'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R',
    'rnbqkb1r/pp2pppp/3p1n2/8/3NP3/8/PPP2PPP/RNBQKB1R',
    'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R',
    '2kr3r/ppp2ppp/2n5/2b1p3/4P1q1/2NP4/PPP2PPP/R1BQ1RK1',
    '8/5pk1/6p1/3P4/2p5/2P3P1/5PK1/8',
    '4r1k1/1pp2ppp/p1n5/3q4/3P4/P1Q2N2/1P3PPP/R5K1',
    '8/8/4k3/8/8/4K3/4P3/8',
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R',
    '6k1/5ppp/8/8/8/8/5PPP/3R2K1'
  ];
  const grid = fen => fen.split('/').map(row => row.replace(/\d/g, d => '.'.repeat(Number(d))).split('').join(' ')).join('\n');
  const rows = [];
  for (const [n, fen] of FENS.entries()) {
    const file = path.join(TMP, `chess${n}.png`);
    execFileSync(bin, [file], { input: fen });
    const img = asJpeg(fs.readFileSync(file), `chessj${n}`);
    const a = await ask(img, 'the chess position: the piece on each square, top row to bottom row, left to right. Letters: K Q R B N P for the white pieces (outlined glyphs), k q r b n p for the black pieces (filled glyphs)', 'grid 8x8');
    const want = cellsOf(grid(fen), 8), got = cellsOf(a.answer, 8);
    let right = 0;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (got[i]?.[j] === want[i][j]) right++;
    const pieces = want.flat().filter(c => c !== '.').length;
    let piecesRight = 0;
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (want[i][j] !== '.' && got[i]?.[j] === want[i][j]) piecesRight++;
    rows.push({ n, fen, right, wrong: 64 - right, full: right === 64, pieces, piecesRight, ms: a.ms, usage: a.usage, answer: a.answer });
    console.log(`chess ${n}: ${right}/64 (pieces ${piecesRight}/${pieces}) ${a.ms} ms${right < 64 ? `\n  want ${grid(fen).replace(/\n/g, ' | ')}\n  got  ${a.answer.replace(/\n/g, ' | ')}` : ''}`);
  }
  results.chess = rows;
}

eye.stop();
const sum = (rows, k) => rows.reduce((s, r) => s + r[k], 0);
const summary = {};
if (results.board) summary.board = { cellsRight: sum(results.board, 'right'), cellsWrong: sum(results.board, 'wrong'), boardsFull: results.board.filter(r => r.full).length, medianMs: median(results.board.map(r => r.ms)), medianIn: median(results.board.map(r => r.usage.input + r.usage.cacheRead + r.usage.cacheWrite)), medianOut: median(results.board.map(r => r.usage.output)) };
if (results.score) summary.score = { scoresRight: results.score.filter(r => r.scoreRight).length, barMedianErr: median(results.score.map(r => r.barErr ?? 999)), barWithin5: results.score.filter(r => r.barErr !== null && r.barErr <= 5).length, medianMs: median(results.score.map(r => r.ms)) };
if (results.chess) summary.chess = { squaresRight: sum(results.chess, 'right'), squaresWrong: sum(results.chess, 'wrong'), positionsFull: results.chess.filter(r => r.full).length, piecesRight: sum(results.chess, 'piecesRight'), pieces: sum(results.chess, 'pieces'), medianMs: median(results.chess.map(r => r.ms)) };
console.log(JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(OUT, `probe${ONLY ? `-${ONLY}` : ''}.json`), JSON.stringify({ summary, results }, null, 2));
fs.rmSync(TMP, { recursive: true, force: true });
process.exit(0);
