// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Which app a key means what: "yenile" is ⌘R, but ⌘R is "Reply" in Mail and "Run" in Xcode; "geri git" is ⌘[ in a
// browser and in Finder, and nothing in Notes. The sure rules (core/quick.js windowRule) say these only to an app
// where the key has that meaning; anywhere else the sentence goes to the brain, who sees the screen.
// A small table by bundle id (a prefix when it ends in "*") and by app name (for "Chrome'da yeni sekme aç": the
// app is named, not in front). Add an app here when its key is known to do the same thing.

const BROWSERS = {
  ids: ['com.apple.Safari', 'com.apple.SafariTechnologyPreview', 'com.google.Chrome*', 'company.thebrowser.Browser', 'org.mozilla.firefox*', 'org.mozilla.nightly', 'com.microsoft.edgemac*',
    'com.brave.Browser*', 'com.operasoftware.Opera*', 'com.vivaldi.Vivaldi*', 'org.chromium.Chromium', 'com.kagi.kagimacOS', 'app.zen-browser.zen', 'com.duckduckgo.macos.browser', 'com.sigmaos.sigmaos.macos'],
  names: ['safari', 'safari technology preview', 'google chrome', 'chrome', 'arc', 'firefox', 'microsoft edge', 'edge', 'brave browser', 'brave', 'opera', 'vivaldi', 'chromium', 'orion', 'zen', 'duckduckgo']
};
const FINDER = { ids: ['com.apple.finder'], names: ['finder'] };
const TERMINALS = { ids: ['com.apple.Terminal', 'com.googlecode.iterm2', 'com.mitchellh.ghostty', 'dev.warp.Warp-Stable', 'net.kovidgoyal.kitty'], names: ['terminal', 'iterm2', 'iterm', 'ghostty', 'warp', 'kitty'] };
// Apps with their own back / forward (⌘[ ⌘]) in a history of pages
const HISTORY = {
  ids: ['com.apple.systempreferences', 'com.apple.AppStore', 'com.apple.Music', 'com.apple.iBooksX', 'com.tinyspeck.slackmacgap', 'notion.id'],
  names: ['system settings', 'sistem ayarları', 'app store', 'music', 'müzik', 'books', 'kitaplar', 'slack', 'notion']
};
const EDITORS_WITH_TABS = { ids: ['com.microsoft.VSCode*', 'com.todesktop.230313mzl4w4u92', 'com.apple.dt.Xcode'], names: ['visual studio code', 'code', 'cursor', 'xcode'] };

/** What a key does, by what it is: the apps where it means that. */
const NEEDS = {
  reload: [BROWSERS], // ⌘R (Mail: Reply; Xcode: Run; Finder: Show Original)
  back: [BROWSERS, FINDER, HISTORY], // ⌘[
  forward: [BROWSERS, FINDER, HISTORY], // ⌘]
  newtab: [BROWSERS, FINDER, TERMINALS, { ids: ['com.apple.dt.Xcode'], names: ['xcode'] }], // ⌘T (Preview, Notes, Mail: nothing or another thing)
  tab: [BROWSERS, FINDER, TERMINALS, EDITORS_WITH_TABS], // ⌃Tab / ⌃⇧Tab
  reopentab: [BROWSERS] // ⌘⇧T (Terminal: nothing; Mail: nothing)
};

/** Window actions (their keys) that depend on the app, and what they need. */
export const KEY_NEEDS = {
  'cmd+r': 'reload', 'cmd+[': 'back', 'cmd+]': 'forward', 'cmd+t': 'newtab', 'ctrl+tab': 'tab', 'ctrl+shift+tab': 'tab', 'cmd+shift+t': 'reopentab'
};

const lc = s => String(s || '').toLocaleLowerCase('tr');

function inGroup(group, { bundleId, app } = {}) {
  const id = String(bundleId || '');
  const name = lc(app);
  return group.ids.some(x => (x.endsWith('*') ? id.startsWith(x.slice(0, -1)) : id === x)) || (name && group.names.includes(name));
}

/**
 * Does this key (its combo, as in WINDOW_ACTIONS) mean what is said in this app? who: { bundleId?, app? } (the front
 * app, or the one named in the sentence). Keys that don't depend on the app are true for any app, even none.
 */
export function keyFits(keys, who) {
  const need = KEY_NEEDS[String(keys || '').toLowerCase()];
  if (!need) return true;
  if (!who || (!who.bundleId && !who.app)) return false;
  return NEEDS[need].some(g => inGroup(g, who));
}

/** Is this key one that depends on the app (so the sentence needs the front app to be known)? */
export const keyNeedsApp = keys => Boolean(KEY_NEEDS[String(keys || '').toLowerCase()]);
