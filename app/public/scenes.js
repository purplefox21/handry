// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The small drawings beside the settings ([data-scene]): what the switch does, without words. Inline SVG, so they follow
// the theme and weigh nothing. As drawn they are the still picture; they move (scenes.css) while the mouse is on the
// row or it has the keyboard. The black pointer is the user, the purple one is Handry, everywhere.
// scene.dataset.mode shows the chosen option (settings.js sets it from the row's select).
(() => {
  const ARROW = 'M0 0V13.5L3.4 10.4L5.6 15.4L8 14.4L5.8 9.5H10.4Z';
  const at = (x, y, body) => `<g transform="translate(${x} ${y})">${body}</g>`;
  const move = (name, body, cls = '') => `<g class="m ${cls}" style="--a:sc-${name}">${body}</g>`;
  const you = (x, y, name) => at(x, y, move(name, `<path class="you" d="${ARROW}"/>`));
  const handry = (x, y, name) => at(x, y, move(name, `<path class="handry" d="${ARROW}"/>`));
  const win = (x, y, w, h) => `<rect class="win" x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/>`
    + [0, 1, 2].map(i => `<circle class="dot" cx="${x + 5 + i * 4}" cy="${y + 5}" r="1.2"/>`).join('');
  const line = (x, y, w, name) => `<rect class="line${name ? ' m grow' : ''}"${name ? ` style="--a:sc-${name}"` : ''} x="${x}" y="${y}" width="${w}" height="3" rx="1.5"/>`;
  const button = (x, y, w, name) => `<rect class="btn-s${name ? ' m' : ''}"${name ? ` style="--a:sc-${name}"` : ''} x="${x}" y="${y}" width="${w}" height="10" rx="3"/>`;
  const wave = (x, y, bars = [5, 10, 7, 12, 6, 9, 4]) => bars.map((h, i) => `<rect class="bar-s m mid" style="--a:sc-wave;--d:${0.7 + (i % 3) * 0.16}s" x="${x + i * 4}" y="${y - h / 2}" width="2" height="${h}" rx="1"/>`).join('');
  const pill = (x, y, inside = wave(x + 13, y + 9)) => `<rect class="ink" x="${x}" y="${y}" width="52" height="18" rx="9"/>${inside}`;
  const screen = '<rect class="screen" x="8" y="6" width="96" height="58" rx="6"/>';
  const eye = (x, y) => at(x, y, '<path class="eye" d="M-13 0C-7 -9 7 -9 13 0C7 9 -7 9 -13 0Z"/>' + move('look', '<circle class="iris" r="4.2"/>'));
  const note = (x, y, w, h) => `<rect class="note" x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/>`;
  const bubble = (x, y, w, name, inside) => move(name, `<path class="bubble" d="M${x + 5} ${y}h${w - 10}a5 5 0 0 1 5 5v7a5 5 0 0 1 -5 5h${-(w - 18)}l-5 5v-5h-3a5 5 0 0 1 -5 -5v-7a5 5 0 0 1 5 -5z"/>${inside}`);
  const key = (x, y, turn, name) => `<rect class="key m" style="--a:sc-${name}" x="${x}" y="${y}" width="19" height="17" rx="4"/><path class="key-mark" d="M-3.5 2L0 -2.5L3.5 2Z" transform="translate(${x + 9.5} ${y + 8.5}) rotate(${turn})"/>`;
  const shot = (x, y, cx, cy, cls, name) => `<g class="${cls}"><g class="m" style="--a:sc-${name}"><rect class="shot" x="${x}" y="${y}" width="32" height="17" rx="3"/><circle class="ball" cx="${cx}" cy="${cy}" r="2.6"/></g></g>`;
  const leg = (x, y, x2, y2, name) => `<path class="skin-line m legs" style="--a:sc-${name};--d:.5s" d="M${x} ${y}L${x2} ${y2}"/>`;
  const APP_WORD = (BRAND.name || 'Handry').replace(/[<&]/g, '');

  const SCENES = {
    // both pointers meet: Handry's stops and fades, a pause sign
    yield: win(12, 8, 88, 54) + line(20, 20, 40) + button(56, 44, 30) + handry(62, 26, 'yield-h') + at(82, 22, move('yield-p', '<circle class="badge" r="7"/><path class="badge-mark" d="M-2 -2.8V2.8M2 -2.8V2.8"/>')) + you(34, 36, 'yield-y'),
    // the user writes in front, Handry clicks in the window behind
    background: win(46, 5, 60, 40) + button(74, 16, 24, 'press') + line(74, 31, 20) + handry(88, 22, 'bg-h') + win(6, 22, 60, 42) + line(13, 34, 42, 'type1') + line(13, 41, 34, 'type2') + line(13, 48, 38, 'type3') + you(42, 46, 'bg-y'),
    // Handry circles the button, the user presses it
    showOnly: win(12, 8, 88, 54) + line(20, 20, 30) + button(52, 36, 28, 'press-late') + '<ellipse class="ring m" style="--a:sc-draw" pathLength="100" cx="66" cy="41" rx="24" ry="12"/>' + at(28, 41, move('pop', '<circle class="badge" r="7"/><path class="badge-mark" d="M-1.8 -1.6L0.4 -3.2V3.4"/>')) + you(70, 42, 'show-y'),
    voice: pill(30, 9) + bubble(8, 38, 42, 'say1', line(15, 43, 28) + line(15, 48, 18)) + bubble(62, 38, 42, 'say2', line(69, 43, 28) + line(69, 48, 22)),
    wake: bubble(14, 8, 84, 'say1', `<text class="word" x="56" y="20" text-anchor="middle">Hey ${APP_WORD}</text>`) + move('wake', pill(30, 42)),
    voiceBar: screen + move('drop', '<path class="ink" d="M24 6H88V20A7 7 0 0 1 81 27H31A7 7 0 0 1 24 20Z"/>' + wave(43, 18), 'from-top') + '<path class="ink" d="M44 6H68V10A3 3 0 0 1 65 13H47A3 3 0 0 1 44 10Z"/>' + line(20, 40, 50) + line(20, 48, 36),
    // the speaker is off, the answer is written
    silent: screen + '<path class="sound" d="M18 30H23L30 24V46L23 40H18Z"/><path class="sound-off" d="M35 30L43 40M43 30L35 40"/>' + note(52, 16, 44, 38) + line(58, 24, 32, 'type1') + line(58, 32, 26, 'type2') + line(58, 40, 30, 'type3'),
    watch: win(12, 8, 88, 54) + line(20, 20, 44) + line(20, 28, 62) + line(20, 48, 34) + move('scan', '<rect class="scan" x="14" y="32" width="84" height="2"/>') + eye(78, 46),
    // the ball flies by: Saver keeps one picture of it, Fast three
    watcher: win(6, 10, 54, 50) + at(33, 27, move('ball', '<circle class="ball" r="4"/>')) + shot(72, 6, 79, 18, 'if-fast', 'snap1') + shot(72, 27, 88, 33, 'if-any', 'snap2') + shot(72, 48, 97, 60, 'if-fast', 'snap3'),
    pointer: win(12, 8, 88, 54) + line(20, 20, 44) + button(44, 34, 30, 'press') + '<circle class="click m mid" style="--a:sc-click" cx="58" cy="38" r="11"/>' + at(58, 38, move('hand-in', `<path class="handry if-on big" d="${ARROW}"/><path class="you if-off" d="${ARROW}"/>`)),
    island: screen + '<g class="if-on">' + move('wide', '<path class="ink" d="M22 6H90V13A6 6 0 0 1 84 19H28A6 6 0 0 1 22 13Z"/>', 'mid') + move('show', at(28, 0, wave(0, 12, [4, 8, 5])) + '<path class="hand-dot" d="M77 14.5V10M80 14.5V8.8M83 14.5V10"/>') + '</g><path class="ink" d="M44 6H68V11A3 3 0 0 1 65 14H47A3 3 0 0 1 44 11Z"/>' + line(20, 36, 50) + line(20, 44, 36),
    pet: screen + '<path class="ground" d="M14 56H98"/>'
      + at(40, 34, move('walk', `<g class="if-hand">${leg(9, 11, 6, 20, 'leg1')}${leg(14, 12, 13, 21, 'leg2')}${leg(19, 12, 20, 21, 'leg1')}${leg(23, 9, 28, 18, 'leg2')}<rect class="skin" x="4" y="3" width="21" height="11" rx="5.5"/><path class="cuff" d="M-5 0L5 1V15L-4 14Z"/></g>`
        + `<g class="if-fox">${leg(8, 14, 6, 21, 'leg1')}${leg(18, 14, 20, 21, 'leg2')}<path class="fox" d="M4 13C-4 13 -8 7 -5 2C-3 8 2 7 5 8Z"/><rect class="fox" x="3" y="7" width="20" height="9" rx="4.5"/><path class="fox" d="M16 -3L20 1H25L29 -3V6C29 10 26 12 22.5 12C19 12 16 10 16 6Z"/><path class="fox-white" d="M19 7.5C20 11 25 11 26 7.5L22.5 9Z"/></g>`)),
    handsFree: win(20, 4, 72, 36) + line(27, 15, 30) + line(27, 22, 40) + eye(74, 26) + pill(30, 46),
    quietWork: pill(4, 26) + note(66, 14, 40, 42) + line(72, 23, 28, 'type1') + line(72, 32, 22, 'type2') + line(72, 41, 26, 'type3'),
    game: key(46.5, 11, 0, 'key1') + key(24.5, 31, -90, 'key4') + key(46.5, 31, 180, 'key3') + key(68.5, 31, 90, 'key2')
  };

  document.querySelectorAll('[data-scene]').forEach(n => {
    n.className = 'scene';
    n.setAttribute('aria-hidden', 'true');
    n.innerHTML = `<svg viewBox="0 0 112 70" focusable="false">${SCENES[n.dataset.scene] || ''}</svg>`;
  });
})();
