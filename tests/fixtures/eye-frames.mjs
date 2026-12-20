// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Made-up frames for the watcher's eye (tests/watcher-e2e.mjs and the real-CLI probe): PNG pictures drawn in code
// (filled shapes and a tiny 5×7 block font), never a picture of the real screen.
import zlib from 'node:zlib';

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A canvas: { w, h, px: Uint8Array (RGB) }. */
export function canvas(w, h, bg = [240, 240, 240]) {
  const px = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) px.set(bg, i * 3);
  return { w, h, px };
}
export function rect(c, x, y, w, h, rgb) {
  for (let yy = Math.max(0, y); yy < Math.min(c.h, y + h); yy++) for (let xx = Math.max(0, x); xx < Math.min(c.w, x + w); xx++) c.px.set(rgb, (yy * c.w + xx) * 3);
}
export function circle(c, cx, cy, r, rgb) {
  for (let yy = cy - r; yy <= cy + r; yy++) for (let xx = cx - r; xx <= cx + r; xx++) {
    if (xx >= 0 && yy >= 0 && xx < c.w && yy < c.h && (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r) c.px.set(rgb, (yy * c.w + xx) * 3);
  }
}

// 5×7 capitals, digits and a few signs (rows top to bottom, 5 bits each)
const FONT = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], W: [17, 17, 17, 21, 21, 21, 10],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31], 0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14],
  2: [14, 17, 1, 2, 4, 8, 31], 3: [30, 1, 1, 14, 1, 1, 30], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14],
  6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  '%': [24, 25, 2, 4, 8, 19, 3], '-': [0, 0, 0, 31, 0, 0, 0], ':': [0, 12, 12, 0, 12, 12, 0], '.': [0, 0, 0, 0, 0, 12, 12], ' ': [0, 0, 0, 0, 0, 0, 0]
};
/** Text in block letters, `scale` pixels a dot. */
export function text(c, x, y, words, rgb = [20, 20, 20], scale = 6) {
  let cx = x;
  for (const ch of String(words).toUpperCase()) {
    const g = FONT[ch] || FONT[' '];
    g.forEach((row, r) => { for (let b = 0; b < 5; b++) if (row & (16 >> b)) rect(c, cx + b * scale, y + r * scale, scale, scale, rgb); });
    cx += 6 * scale;
  }
}

/** The canvas as a PNG file's bytes. */
export function png(c) {
  const raw = Buffer.alloc((c.w * 3 + 1) * c.h);
  for (let y = 0; y < c.h; y++) { raw[y * (c.w * 3 + 1)] = 0; Buffer.from(c.px.buffer, y * c.w * 3, c.w * 3).copy(raw, y * (c.w * 3 + 1) + 1); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(c.w, 0); ihdr.writeUInt32BE(c.h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A scene for the probes: two "players" (a red and a blue disc), each holding up a sign with a word (TAS / KAGIT /
 * MAKAS, or nothing: hands down), and a score line. 768×432.
 */
export function scene({ left = '', right = '', score = '', note = '' } = {}) {
  const c = canvas(768, 432, [225, 228, 235]);
  circle(c, 200, 170, 70, [200, 60, 60]);
  circle(c, 568, 170, 70, [60, 90, 200]);
  text(c, 150, 260, 'ALI', [40, 40, 40], 5);
  text(c, 520, 260, 'AYSE', [40, 40, 40], 5);
  if (left) { rect(c, 110, 300, 190, 70, [255, 255, 255]); text(c, 125, 315, left, [0, 0, 0], 6); }
  if (right) { rect(c, 478, 300, 190, 70, [255, 255, 255]); text(c, 493, 315, right, [0, 0, 0], 6); }
  if (score) text(c, 20, 20, score, [10, 10, 10], 5);
  if (note) text(c, 20, 395, note, [10, 10, 10], 4);
  return png(c);
}
