// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// jevis-ax: Handry desktop helper. Reads an app's accessibility tree and
// presses, types, clicks, scrolls and sends key combos. Prints one JSON object.
//
//   jevis-ax trusted [--prompt]
//   jevis-ax apps | frontmost [--app NAME|--pid N] | visible
//   jevis-ax tree [--app NAME|--pid N] [--menus|--only-menus] [--no-wait | --no-wait-for PID:STARTMS,…] [--max 400] [--budget 2.5]
//   jevis-ax ocr [--app|--pid] [--window ID] [--scale S] [--fast] [--unless-hash H] | ocr --image PNG | ocr --make-fixture PNG
//   jevis-ax sig [--app|--pid] [--window ID] [--rect FX,FY,FW,FH] [--grid N] [--every MS --for MS] [--pause-file F]   (a window's small grey picture, in memory)
//   jevis-ax frames --window ID [--rect FX,FY,FW,FH] [--max 512] [--photo-max 1600] [--every MS] [--for MS] [--pause-file F] [--commands]
//            | frames --synthetic still|noise|moving|moment …   (a stream of a window's small pictures, in memory, for the watcher's fast mode; synthetic: drawn, no capture)
//   jevis-ax menubar [--app|--pid] | owner --path P [--name N] [--policy regular|accessory] | owner [--app|--pid]
//   jevis-ax shortcut [--char C] [--mods N] [--vkey N] [--glyph N]   (dry: a menu item's key as `tree` writes it, no app)
//   (`tree` gives menu items their key: "shortcut": "cmd+shift+z")
//   (a helper process such as "Steam Helper" is read as the app that owns it: frontmost/tree/… give that app, plus helperPid)
//   jevis-ax press <path> [--expect TEXT] [--app|--pid]
//   jevis-ax setvalue <path> <text> [--app|--pid]
//   jevis-ax focus <path> [--app|--pid]
//   jevis-ax type <text> [--dry-run | --simulate [--pace-ms N] [--fake-front FILE] [--front-is-handry]] [--no-front-check] | key <combo> | click <x> <y> [--right] [--double] | scroll <dy> [dx]
//   jevis-ax keyplan <combo> [--layout ID] | keyplan --table [--layout ID]   (dry: which key code and flags a combo would use on a keyboard layout)
//   jevis-ax glide <x> <y> [--trace] [--simulate] | cursor
//   jevis-ax cover <x> <y> [--pid N]   (dry: who is on top at a point; would a click meant for that app be refused)
//   jevis-ax axrestore [--dry-run] | axrecord --pid N --attr A   (the accessibility switches Handry turned on in other apps, and turning them back off)
//   jevis-ax activate [--app|--pid]
//   jevis-ax windows [--app|--pid] | raise <index> [--app|--pid] | screen | hit <x> <y>
//   jevis-ax automation <bundleId>
//   jevis-ax under <x> <y> [--skip NAME] | hitin <x> <y> --pid N | capture <x> <y> <w> <h> --out FILE [--without NAME]
//   jevis-ax behind press <path> [--expect TEXT] | click <x> <y> | text <path|-> <text> | key <combo> [--focus PATH] | scroll <dy> [dx] --at x,y
//            --pid N --window ID [--double] [--no-ax] [--no-events]   (background mode: acts on a window that is not in front; see "Behind the front window")
//   jevis-ax near <x> <y> [--radius R] [--skip NAME] [--budget S] [--pid N] | pressat <x> <y> --pid N [--expect TEXT] [--press-only]
//
// Paths: "w.3.1" = child 3, then child 1 of the focused window; "m.2.0" = menu bar.
import Cocoa
import ApplicationServices
import AVFoundation
import ScreenCaptureKit
import ImageIO
import Vision
import CoreText
import Carbon.HIToolbox

// MARK: - Output and arguments

func emit(_ obj: Any) {
    let data = (try? JSONSerialization.data(withJSONObject: obj, options: [])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

func fail(_ message: String, code: String = "ERROR") -> Never {
    emit(["error": message, "code": code])
    exit(1)
}

var args = Array(CommandLine.arguments.dropFirst())

func option(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    let value = args[i + 1]
    args.removeSubrange(i...(i + 1))
    return value
}

func flag(_ name: String) -> Bool {
    guard let i = args.firstIndex(of: name) else { return false }
    args.remove(at: i)
    return true
}

// MARK: - Apps and elements

/// The helper process the target was mapped from ("Steam Helper" → "Steam"), when it was.
var mappedFrom: NSRunningApplication?

func targetApp(pid: String?, name: String?) -> NSRunningApplication {
    let app = findApp(pid: pid, name: name)
    if let owner = ownerApp(of: app) { mappedFrom = app; return owner }
    return app
}

func findApp(pid: String?, name: String?) -> NSRunningApplication {
    if let pid, let n = pid_t(pid), let app = NSRunningApplication(processIdentifier: n) { return app }
    if let name {
        let wanted = name.lowercased()
        let apps = NSWorkspace.shared.runningApplications
        if let app = apps.first(where: { $0.localizedName?.lowercased() == wanted || $0.bundleIdentifier?.lowercased() == wanted }) { return app }
        // "calculator" also finds "Hesap Makinesi" (com.apple.calculator) on a Turkish Mac.
        if let app = apps.first(where: { $0.bundleIdentifier?.lowercased().split(separator: ".").last.map(String.init) == wanted }) { return app }
        if let app = apps.first(where: { $0.activationPolicy == .regular && (($0.localizedName?.lowercased().contains(wanted) ?? false) || ($0.bundleIdentifier?.lowercased().contains(wanted) ?? false)) }) { return app }
        fail("Uygulama çalışmıyor: \(name)", code: "NO_APP")
    }
    guard let app = NSWorkspace.shared.frontmostApplication else { fail("Önde bir uygulama yok", code: "NO_APP") }
    return app
}

// MARK: - Helper processes and the app that owns them
//
// Chromium/CEF apps draw some windows from a helper process: Steam's window belongs to "Steam Helper"
// (…/Steam.AppBundle/Steam/Contents/Frameworks/Steam Helper.app), which has no menus and no readable controls,
// while the menu bar and everything Handry can use belong to "Steam". The rules are pure functions of the
// path, the name and the activation policy (`jevis-ax owner --path P [--name N] [--policy P]` shows them).

/// "…/Steam.AppBundle/Steam/Contents/Frameworks/Steam Helper.app" → "…/Steam.AppBundle/Steam": the outermost
/// bundle around a bundle that sits inside another one (the folder before the first "Contents"); nil otherwise.
func outerBundlePath(_ path: String) -> String? {
    let parts = (path as NSString).standardizingPath.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard let i = parts.firstIndex(of: "Contents"), i > 1, i < parts.count - 1 else { return nil }
    let outer = parts[..<i].joined(separator: "/")
    return outer.isEmpty ? nil : outer
}

/// "Steam Helper", "Code Helper (Renderer)", "Google Chrome Helper (GPU)", "Slack Helper (Plugin)".
func looksLikeHelper(_ name: String) -> Bool {
    name.range(of: #"helper(\s*\([^)]*\))?$"#, options: [.regularExpression, .caseInsensitive]) != nil
}

/// Whether a process should be read as the app that owns it: a background/accessory process inside another
/// app's bundle, or anything named like a helper. A regular app nested in another (Xcode's Simulator) is its own.
func shouldMap(name: String, regular: Bool, nested: Bool) -> Bool {
    looksLikeHelper(name) || (!regular && nested)
}

func parentPid(_ pid: pid_t) -> pid_t? {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
    let p = info.kp_eproc.e_ppid
    return p > 1 ? p : nil
}

/// The process's start time in ms since 1970 (a reused pid has another one).
func startedMs(_ pid: pid_t) -> Int64 {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0 else { return 0 }
    let t = info.kp_proc.p_un.__p_starttime
    return Int64(t.tv_sec) * 1000 + Int64(t.tv_usec) / 1000
}

/// The regular app a helper process belongs to: the running app whose bundle is the outermost bundle around the
/// helper's, else the nearest regular app up the parent-process chain (only for helper-named processes).
func ownerApp(of app: NSRunningApplication) -> NSRunningApplication? {
    let name = app.localizedName ?? app.executableURL?.lastPathComponent ?? ""
    let path = app.bundleURL?.path ?? app.executableURL?.path ?? ""
    let outer = outerBundlePath(path)
    guard shouldMap(name: name, regular: app.activationPolicy == .regular, nested: outer != nil) else { return nil }
    let regular = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && $0.processIdentifier != app.processIdentifier }
    if let outer, let owner = regular.first(where: { $0.bundleURL.map { ($0.path as NSString).standardizingPath } == outer }) { return owner }
    guard looksLikeHelper(name) else { return nil }
    var pid = app.processIdentifier
    for _ in 0..<6 {
        guard let up = parentPid(pid) else { break }
        if let owner = regular.first(where: { $0.processIdentifier == up }) { return owner }
        pid = up
    }
    return nil
}

func attribute(_ el: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    return AXUIElementCopyAttributeValue(el, name as CFString, &value) == .success ? value : nil
}

let ATTRS = ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXValue", "AXHelp", "AXIdentifier",
             "AXEnabled", "AXFocused", "AXPosition", "AXSize", "AXChildren", "AXSelected", "AXPlaceholderValue"]

/// All interesting attributes of an element in one IPC round trip.
/// Some apps report a place or size that is not a number (NaN, infinite) or absurdly large (System Settings
/// on macOS 26 does); turning one into an Int would crash the helper, so such values count as missing.
func sane(_ v: CGFloat) -> Bool { v.isFinite && abs(v) < 1_000_000 }
/// A whole number of points, for anything that may still be odd.
func whole(_ v: CGFloat) -> Int { sane(v) ? Int(v) : 0 }

func fetch(_ el: AXUIElement) -> [String: Any] {
    var raw: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(el, ATTRS as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &raw) == .success,
          let values = raw as? [AnyObject] else { return [:] }
    var out: [String: Any] = [:]
    for (i, v) in values.enumerated() where i < ATTRS.count {
        if CFGetTypeID(v) == AXValueGetTypeID() {
            let axValue = v as! AXValue
            switch AXValueGetType(axValue) {
            case .cgPoint:
                var p = CGPoint.zero
                AXValueGetValue(axValue, .cgPoint, &p)
                if sane(p.x), sane(p.y) { out[ATTRS[i]] = p }
            case .cgSize:
                var s = CGSize.zero
                AXValueGetValue(axValue, .cgSize, &s)
                if sane(s.width), sane(s.height) { out[ATTRS[i]] = s }
            default:
                continue // .axError: the element has no such attribute
            }
        } else {
            out[ATTRS[i]] = v
        }
    }
    return out
}

func text(_ v: Any?) -> String? {
    if let s = v as? String { let t = s.trimmingCharacters(in: .whitespacesAndNewlines); return t.isEmpty ? nil : t }
    if let a = v as? NSAttributedString { return text(a.string) }
    return nil
}

func cut(_ s: String, _ n: Int) -> String { s.count > n ? String(s.prefix(n - 1)) + "…" : s }

func focusedWindow(_ appEl: AXUIElement) -> AXUIElement? {
    if let w = attribute(appEl, "AXFocusedWindow") { return (w as! AXUIElement) }
    if let w = attribute(appEl, "AXMainWindow") { return (w as! AXUIElement) }
    if let ws = attribute(appEl, "AXWindows") as? [AXUIElement], let first = ws.first { return first }
    return nil
}

func root(_ kind: Substring, _ appEl: AXUIElement) -> AXUIElement? {
    kind == "m" ? (attribute(appEl, "AXMenuBar").map { $0 as! AXUIElement }) : focusedWindow(appEl)
}

func frameworks(_ app: NSRunningApplication) -> [String] {
    guard let url = app.bundleURL?.appendingPathComponent("Contents/Frameworks") else { return [] }
    return (try? FileManager.default.contentsOfDirectory(atPath: url.path)) ?? []
}

/// Apps whose windows are Chromium web views (Electron, CEF, Chrome itself).
func isChromium(_ app: NSRunningApplication) -> Bool {
    frameworks(app).contains { $0.contains("Electron") || $0.contains("Chromium") || $0.hasSuffix(" Framework.framework") && ($0.contains("Chrome") || $0.contains("Edge") || $0.contains("Brave")) }
}

func isElectron(_ app: NSRunningApplication) -> Bool {
    frameworks(app).contains { $0.hasPrefix("Electron Framework") }
}

// MARK: - Accessibility switches in other apps
//
// Electron and Chromium apps (VS Code, Slack, Spotify, Steam) build their accessibility tree only when asked to
// (AXManualAccessibility; some also AXEnhancedUserInterface). Handry reads the switch first and turns it on only
// when it is off and only for those apps; what it switched on is written to one small file in the Handry folder
// (`ax-switched.json`: pid + start time + attribute), and `axrestore` switches those back off for processes that
// are still the same ones (the app server calls it when it exits). A switch that was already on (VoiceOver, the
// user) is never recorded and never touched. While Handry runs the switch stays on: switched off, the tree takes
// seconds to come back. (VS Code would then show "Screen Reader Optimized" unless editor.accessibilitySupport is
// "off"; `node cli.js doctor` checks that.)

func handryHome() -> String {
    if let h = ProcessInfo.processInfo.environment["JEVIS_HOME"], !h.isEmpty { return h }
    return NSHomeDirectory() + "/.jevis"
}
var switchedFilePath: String { handryHome() + "/ax-switched.json" }

func readSwitched() -> [[String: Any]] {
    guard let data = FileManager.default.contents(atPath: switchedFilePath),
          let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let list = o["switched"] as? [[String: Any]] else { return [] }
    return list
}

/// Edits the state file under a lock (several helper processes may read apps at the same time); written whole and renamed.
func editSwitched(_ change: (inout [[String: Any]]) -> Void) {
    try? FileManager.default.createDirectory(atPath: handryHome(), withIntermediateDirectories: true)
    let lock = open(switchedFilePath + ".lock", O_CREAT | O_RDWR, 0o600)
    if lock >= 0 { flock(lock, LOCK_EX) }
    defer { if lock >= 0 { flock(lock, LOCK_UN); close(lock) } }
    var list = readSwitched()
    change(&list)
    if list.isEmpty {
        try? FileManager.default.removeItem(atPath: switchedFilePath)
        return
    }
    guard let data = try? JSONSerialization.data(withJSONObject: ["switched": list], options: [.sortedKeys]) else { return }
    let tmp = switchedFilePath + ".\(getpid()).tmp"
    guard (try? data.write(to: URL(fileURLWithPath: tmp))) != nil else { return }
    chmod(tmp, 0o600)
    rename(tmp, switchedFilePath)
}

func recordSwitch(pid: pid_t, started: Int64, bundleId: String, attribute: String) {
    guard started != 0 else { return } // no start time: the process is gone, there is nothing to switch back
    editSwitched { list in
        list.removeAll { ($0["pid"] as? Int) == Int(pid) && ($0["attribute"] as? String) == attribute }
        // entries of processes that are gone go with this write: the file stays small
        list.removeAll { e in
            guard let p = e["pid"] as? Int, let st = e["started"] as? Int64 ?? (e["started"] as? Int).map(Int64.init) else { return true }
            return startedMs(pid_t(p)) != st
        }
        list.append(["pid": Int(pid), "started": started, "bundleId": bundleId, "attribute": attribute, "at": Int(Date().timeIntervalSince1970)])
    }
}

/// Turns one accessibility switch on for an app when it is off: read first; only a switch that was readable and
/// off is set (and recorded). Returns true when this call switched it on.
@discardableResult
func ensureSwitch(_ app: NSRunningApplication, _ attribute: String) -> Bool {
    let el = AXUIElementCreateApplication(app.processIdentifier)
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attribute as CFString, &value) == .success, let flag = value as? Bool, !flag else { return false }
    guard AXUIElementSetAttributeValue(el, attribute as CFString, kCFBooleanTrue) == .success else { return false }
    recordSwitch(pid: app.processIdentifier, started: startedMs(app.processIdentifier), bundleId: app.bundleIdentifier ?? "", attribute: attribute)
    return true
}

/// Electron and Chromium apps only (a native app has no use for it).
func openAccess(_ app: NSRunningApplication) {
    guard isChromium(app) else { return }
    ensureSwitch(app, "AXManualAccessibility")
}

func resolve(_ path: String, _ app: NSRunningApplication) -> AXUIElement {
    openAccess(app)
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    // A freshly switched-on Electron tree takes a moment to fill in.
    for attempt in 0..<4 {
        var parts = path.split(separator: ".")
        if !parts.isEmpty, var el = root(parts.removeFirst(), appEl) {
            var found = true
            for part in parts {
                guard let i = Int(part), let kids = attribute(el, "AXChildren") as? [AXUIElement], i < kids.count else { found = false; break }
                el = kids[i]
            }
            if found { return el }
        }
        if attempt < 3 && isChromium(app) { usleep(300_000) } else { break }
    }
    fail("Öğe artık yok (\(path)). Pencereyi yeniden oku.", code: "STALE")
}

// MARK: - Reading the tree

let ACTIONABLE: Set<String> = ["AXButton", "AXCheckBox", "AXRadioButton", "AXPopUpButton", "AXMenuButton", "AXTextField",
                               "AXTextArea", "AXComboBox", "AXSlider", "AXLink", "AXMenuItem",
                               "AXDisclosureTriangle", "AXIncrementor", "AXCell", "AXRow", "AXTab", "AXSegmentedControl",
                               "AXColorWell", "AXSwitch", "AXToggle", "AXDockItem"]


// MARK: - Menu shortcuts

let MENU_SHORTCUT_ATTRS = ["AXMenuItemCmdChar", "AXMenuItemCmdModifiers", "AXMenuItemCmdVirtualKey", "AXMenuItemCmdGlyph"]
/// Menu glyphs (Carbon's kMenu…Glyph) for keys without a character: delete, arrows, space, return…
let MENU_GLYPH_KEYS: [Int: String] = [0x02: "tab", 0x04: "enter", 0x09: "space", 0x0A: "forwarddelete", 0x0B: "return", 0x17: "delete",
    0x1B: "escape", 0x62: "pageup", 0x64: "left", 0x65: "right", 0x66: "home", 0x68: "up", 0x69: "end", 0x6A: "down", 0x6B: "pagedown",
    0x6F: "f1", 0x70: "f2", 0x71: "f3", 0x72: "f4", 0x73: "f5", 0x74: "f6", 0x75: "f7", 0x76: "f8", 0x77: "f9", 0x78: "f10", 0x79: "f11", 0x7A: "f12"]
/// Key symbols some apps give as the character.
let MENU_SYMBOL_KEYS: [String: String] = ["⎋": "escape", "⌫": "delete", "⌦": "forwarddelete", "←": "left", "→": "right", "↑": "up", "↓": "down",
    "↩": "return", "⏎": "return", "⌤": "enter", "⇥": "tab", "␣": "space", "⇞": "pageup", "⇟": "pagedown", "↖": "home", "↘": "end"]
/// Virtual key codes, when neither a character nor a glyph says the key.
let MENU_VIRTUAL_KEYS: [Int: String] = [48: "tab", 49: "space", 36: "return", 76: "enter", 51: "delete", 117: "forwarddelete", 53: "escape",
    123: "left", 124: "right", 125: "down", 126: "up", 115: "home", 119: "end", 116: "pageup", 121: "pagedown",
    122: "f1", 120: "f2", 99: "f3", 118: "f4", 96: "f5", 97: "f6", 98: "f7", 100: "f8", 101: "f9", 109: "f10", 103: "f11", 111: "f12"]

/// "cmd+shift+z" from a menu item's attributes (char, modifiers, glyph, virtual key), or nil when it has none.
/// Modifiers (kAXMenuItemModifier…): shift 1, option 2, control 4, no command 8. A character is lower-cased; a
/// character that isn't printable (delete, an arrow's private-use code) gives way to the glyph, then the key code.
func shortcutText(char: String?, modifiers: Int?, virtualKey: Int?, glyph: Int?) -> String? {
    var key = ""
    if let c = char, let scalar = c.unicodeScalars.first, c.unicodeScalars.count == 1 {
        let v = scalar.value
        if v == 0x20 { key = "space" }
        // (some apps write the key's symbol: ⎋ escape, ⌫ delete, arrows)
        else if let named = MENU_SYMBOL_KEYS[c] { key = named }
        else if v > 0x20 && v != 0x7F && !(0xF700...0xF8FF).contains(v) { key = c.lowercased() }
    }
    if key.isEmpty, let g = glyph, g > 0, let k = MENU_GLYPH_KEYS[g] { key = k }
    if key.isEmpty, let vk = virtualKey, let k = MENU_VIRTUAL_KEYS[vk] { key = k }
    guard !key.isEmpty else { return nil }
    let m = modifiers ?? 0
    var parts: [String] = []
    if m & 8 == 0 { parts.append("cmd") }
    if m & 4 != 0 { parts.append("ctrl") }
    if m & 2 != 0 { parts.append("option") }
    if m & 1 != 0 { parts.append("shift") }
    parts.append(key)
    return parts.joined(separator: "+")
}

func menuShortcut(_ el: AXUIElement) -> String? {
    var raw: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(el, MENU_SHORTCUT_ATTRS as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &raw) == .success,
          let values = raw as? [AnyObject], values.count == MENU_SHORTCUT_ATTRS.count else { return nil }
    let num: (AnyObject) -> Int? = { CFGetTypeID($0) == AXValueGetTypeID() ? nil : ($0 as? NSNumber)?.intValue }
    let char = CFGetTypeID(values[0]) == AXValueGetTypeID() ? nil : values[0] as? String
    return shortcutText(char: char, modifiers: num(values[1]), virtualKey: num(values[2]), glyph: num(values[3]))
}

/// noWait: no Chromium wait (the caller knows this pid's tree stayed empty after a full wait before).
/// window false: the menus only (the window was just read).
func readTree(app: NSRunningApplication, menus: Bool, maxItems: Int, budget: Double, noWait: Bool = false, window readWindow: Bool = true) -> [String: Any] {
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    openAccess(app)
    let chromium = isChromium(app) && !noWait
    let electron = isElectron(app)
    let deadline = Date().addingTimeInterval(budget + 3)
    var items: [[String: Any]] = []
    // The same control drawn twice at the same spot (virtualized lists) is listed once.
    var seen = Set<String>()
    var texts: [String] = []
    var visited = 0
    var truncated = false

    // Returns the role and label of the node so the caller can use static
    // texts as context for the controls that follow them.
    @discardableResult
    func walk(_ el: AXUIElement, _ path: String, _ depth: Int, _ context: String) -> (String, String?) {
        if items.count >= maxItems || visited >= 6000 || depth > 45 || Date() > deadline { truncated = true; return ("", nil) }
        visited += 1
        let a = fetch(el)
        let role = a["AXRole"] as? String ?? ""
        let title = text(a["AXTitle"])
        let desc = text(a["AXDescription"])
        let label = title ?? desc ?? text(a["AXPlaceholderValue"]) ?? text(a["AXHelp"])
        if (role == "AXStaticText" || role == "AXHeading"), texts.count < 150, let size = a["AXSize"] as? CGSize, size.width > 1,
           let t = text(a["AXValue"]) ?? label, texts.last != t {
            texts.append(cut(t, 160))
        }
        // Menu bar titles are left out on purpose: pressing one opens a menu and
        // blocks the app; menu items can be pressed directly without opening it.
        let disabledMenuItem = role == "AXMenuItem" && (a["AXEnabled"] as? Bool) == false
        let isMenuItem = role == "AXMenuItem" && label != nil && !disabledMenuItem
        let sized = (a["AXSize"] as? CGSize).map { $0.width > 1 && $0.height > 1 } ?? false
        // Web views wrap everything in nameless cells and rows; their contents carry the names.
        let namelessWebCell = chromium && (role == "AXCell" || role == "AXRow") && label == nil && text(a["AXValue"]) == nil
        let pos = a["AXPosition"] as? CGPoint ?? .zero
        let size = a["AXSize"] as? CGSize ?? .zero
        let key = "\(role)|\(label ?? "")|\(whole(pos.x)),\(whole(pos.y)),\(whole(size.width)),\(whole(size.height))"
        if ACTIONABLE.contains(role), !disabledMenuItem, !namelessWebCell, (sized || isMenuItem), !(sized && seen.contains(key)) {
            if sized { seen.insert(key) }
            var item: [String: Any] = ["path": path, "role": String(role.dropFirst(2)), "x": whole(pos.x), "y": whole(pos.y), "w": whole(size.width), "h": whole(size.height)]
            if let label { item["name"] = cut(label, 80) }
            if let sub = a["AXSubrole"] as? String { item["subrole"] = String(sub.dropFirst(2)) }
            if let v = text(a["AXValue"]) { item["value"] = cut(v, 80) } else if let n = a["AXValue"] as? NSNumber { item["value"] = n }
            if let e = a["AXEnabled"] as? Bool, !e { item["disabled"] = true }
            if let f = a["AXFocused"] as? Bool, f { item["focused"] = true }
            if let s = a["AXSelected"] as? Bool, s { item["selected"] = true }
            if !context.isEmpty && context != label { item["ctx"] = cut(context, 60) }
            // a menu item's key ("cmd+shift+z"), asked of menu items only (S19-C: `node cli.js profile check`)
            if isMenuItem, let keys = menuShortcut(el) { item["shortcut"] = keys }
            items.append(item)
        }
        guard let children = a["AXChildren"] as? [AXUIElement] else { return (role, label ?? text(a["AXValue"])) }
        var lastText = ""
        // Menus carry their path ("Dosya > Son Kullanılanlar"); groups their own title.
        var inherited = context
        if role == "AXMenuBarItem" || role == "AXMenuItem", let t = title {
            inherited = context.isEmpty ? t : "\(context) > \(t)"
        } else if ["AXGroup", "AXScrollArea", "AXSheet", "AXTabGroup"].contains(role), let t = title ?? desc {
            inherited = t
        }
        for (i, child) in children.enumerated() {
            let ctx = !lastText.isEmpty ? lastText : inherited
            let (childRole, childText) = walk(child, "\(path).\(i)", depth + 1, ctx)
            // Only a label right before a control describes it.
            lastText = childRole == "AXStaticText" ? (childText ?? "") : ""
        }
        return (role, label ?? text(a["AXValue"]))
    }

    var windowTitle = ""
    var enhanced = false
    var waited = 0
    let window = readWindow ? focusedWindow(appEl) : nil
    if let window {
        windowTitle = text(attribute(window, "AXTitle")) ?? ""
        walk(window, "w", 0, "")
        // Chromium-based apps (Spotify, Slack, Discord…) only expose their
        // controls after AXEnhancedUserInterface is switched on; the tree then
        // builds up over a moment.
        // Electron fills its tree in after AXManualAccessibility alone.
        for _ in 0..<(electron ? 6 : 4) where chromium && items.filter({ $0["name"] != nil }).count < 6 {
            if !electron {
                ensureSwitch(app, "AXEnhancedUserInterface")
                enhanced = true
            }
            usleep(electron ? 500_000 : 700_000)
            waited += 1
            items.removeAll(); texts.removeAll(); seen.removeAll(); visited = 0; truncated = false
            walk(window, "w", 0, "")
            // A CEF window with nothing in it at all after a first wait (Steam: its page lives in a helper
            // process) has no web view that could still fill in.
            if !electron, items.isEmpty, (attribute(window, "AXChildren") as? [AXUIElement])?.isEmpty ?? true { break }
        }
    }
    let windowElements = items.count
    let windowNamed = items.filter { $0["name"] != nil }.count
    if menus, let bar = attribute(appEl, "AXMenuBar") {
        walk(bar as! AXUIElement, "m", 0, "")
    }
    let windowCount = (attribute(appEl, "AXWindows") as? [AXUIElement])?.count ?? 0
    var out: [String: Any] = ["app": app.localizedName ?? "", "pid": app.processIdentifier, "bundleId": app.bundleIdentifier ?? "",
            "window": windowTitle, "windows": windowCount, "enhanced": enhanced,
            "elements": items, "texts": texts, "visited": visited, "truncated": truncated,
            "started": startedMs(app.processIdentifier), "windowElements": windowElements,
            // waited: the Chromium wait ran out and the window still had too few controls
            "waited": waited > 0 && windowNamed < 6]
    if noWait { out["noWait"] = true }
    if let from = mappedFrom { out["helperPid"] = from.processIdentifier; out["helperApp"] = from.localizedName ?? "" }
    return out
}

/// The menu bar's top-level names (without the Apple menu): cheap, nothing is opened.
func menuBarNames(_ app: NSRunningApplication) -> [String] {
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    guard let bar = attribute(appEl, "AXMenuBar"), let kids = attribute(bar as! AXUIElement, "AXChildren") as? [AXUIElement] else { return [] }
    return kids.dropFirst().compactMap { text(attribute($0, "AXTitle")) }
}

// MARK: - Stopping (emergency stop, signals, who is in front) and posting events

// The emergency stop (⌥Esc) writes `<Handry folder>/STOP`; a stop written after this helper started stops what it is
// doing: typing, dragging, gliding (a stat between steps). The same when the process that started the helper is gone
// (an aborted job leaves it orphaned) and on SIGTERM / SIGINT / SIGHUP while input is running. What is held down (the
// left mouse button, modifier keys) is let go first; the answer is { code: "STOPPED", typed?, total?, released }, exit 3.
// The user's own touch ends it the same way (reason "user"): Handry's app, watching the real mouse and keyboard while
// Handry is using them (app/macos/Touch.swift), writes `<Handry folder>/yield.json` { at, kind } when the user touches
// them; written after this helper started, it is read here like the STOP file, but it is not the emergency stop
// (nothing blocks the next command). The app tells our events from the user's by the mark every event posted here carries.
let helperStart = Date()
/// Set on every event this helper posts (eventSourceUserData): "HANDRY" + 1. app/macos/Touch.swift has the same number.
let HANDRY_EVENT_MARK: Int64 = 0x4841_4E44_5259_0001
let helperParent = getppid()
var inputActive = false          // typing / dragging / gliding: a signal waits for the next check instead of ending the process
var signalSeen: Int32 = 0
var simulating = false           // --simulate: the loops run, nothing is posted (tests; the real mouse and keyboard stay out of it)
var simulatePace: UInt32?        // --pace-ms in µs: the wait between steps while simulating
var simulatedPosts = 0
var fakeFrontFile: String?       // --fake-front FILE (simulating only): the pid to treat as the front app
var typingProgress: (typed: Int, total: Int)?
var heldButtonAt: CGPoint?       // the left button is down since this point
var heldKeys: [CGKeyCode] = []   // modifier keys that are down, in the order they went down
var releasedLog: [String] = []
var simulatedMarked = 0          // simulating: how many of the posted events carried HANDRY_EVENT_MARK (all must)

func onStopSignal(_ sig: Int32) {
    if inputActive { signalSeen = sig } else { signal(sig, SIG_DFL); raise(sig) }
}
for sig in [SIGTERM, SIGINT, SIGHUP] { signal(sig, onStopSignal) }

var stopFilePath: String { ProcessInfo.processInfo.environment["JEVIS_STOP_FILE"] ?? handryHome() + "/STOP" }

var yieldFilePath: String { ProcessInfo.processInfo.environment["JEVIS_YIELD_FILE"] ?? handryHome() + "/yield.json" }
/// JEVIS_YIELD=off (the Node side sets it from the "Stop when I touch it" setting): the user's touch does not end anything.
let yieldEnabled = ProcessInfo.processInfo.environment["JEVIS_YIELD"] != "off"
var yieldSeenMtime: Double = 0   // the yield file's time we already looked at (the file is parsed again only when it changed)

/// Did the user touch the mouse or keyboard while this helper ran? `yield.json` { at (ms), kind } written by the app
/// after the helper started. Only the time is read; what was touched is never in the file.
func userTouched() -> Bool {
    guard yieldEnabled else { return false }
    var st = stat()
    guard stat(yieldFilePath, &st) == 0 else { return false }
    let written = Double(st.st_mtimespec.tv_sec) + Double(st.st_mtimespec.tv_nsec) / 1e9
    if written < helperStart.timeIntervalSince1970 - 0.05 || written == yieldSeenMtime { return false }
    yieldSeenMtime = written
    guard let data = FileManager.default.contents(atPath: yieldFilePath),
          let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let at = (o["at"] as? NSNumber)?.doubleValue else { return false }
    return at / 1000 >= helperStart.timeIntervalSince1970 - 0.05
}

/// Why the work should end now: a signal, the parent process gone, a STOP file written after this helper started, or the user touching the mouse or keyboard.
func stopReason() -> String? {
    if signalSeen != 0 { return "signal" }
    if getppid() != helperParent { return "orphan" }
    var st = stat()
    if stat(stopFilePath, &st) == 0 {
        let written = Double(st.st_mtimespec.tv_sec) + Double(st.st_mtimespec.tv_nsec) / 1e9
        if written >= helperStart.timeIntervalSince1970 - 0.05 { return "stop" }
    }
    if behindPid == nil, userTouched() { return "user" } // behind the front window the user works on undisturbed, and so does Handry
    return nil
}

/// Waits like usleep; while simulating, the pace the test asked for.
func nap(_ us: UInt32) { usleep(simulating ? (simulatePace ?? us) : us) }

/// Background mode (`behind …`): the process every event goes to. While it is set nothing reaches the global event
/// stream, so neither the user's pointer nor their keyboard focus is touched. nil: every other command, as always.
var behindPid: pid_t?
var behindGate: (() -> Void)?    // what `behind` looks at between steps, besides the stop (set once its target is known)
var simulatedBehind: [[String: Any]] = [] // simulating: the events that would have gone to that process

/// Posts an event with the mark that tells the app it is Handry's, not the user's (counted instead while simulating).
func post(_ e: CGEvent) {
    e.setIntegerValueField(.eventSourceUserData, value: HANDRY_EVENT_MARK)
    if let pid = behindPid {
        if simulating { simulatedBehind.append(eventFacts(e)) } else { e.postToPid(pid) }
        return
    }
    if simulating {
        simulatedPosts += 1
        if e.getIntegerValueField(.eventSourceUserData) == HANDRY_EVENT_MARK { simulatedMarked += 1 }
    } else { e.post(tap: .cghidEventTap) }
}

/// Where keyboard events come from. Behind the front window a source of its own: with the shared one an event starts
/// with the modifier keys the user is holding in their own app right now.
func keySource() -> CGEventSource? { CGEventSource(stateID: behindPid == nil ? .hidSystemState : .privateState) }

let MODIFIER_NAMES: [CGKeyCode: (name: String, flag: CGEventFlags)] = [55: ("cmd", .maskCommand), 56: ("shift", .maskShift), 58: ("alt", .maskAlternate), 59: ("ctrl", .maskControl)]

/// Lets go of what is held: the left button (dropped back where it went down, so a drag that is cut off drops nothing
/// anywhere new) and the modifier keys, last pressed first.
func releaseHeld() {
    let src = keySource()
    if let at = heldButtonAt {
        if let m = CGEvent(mouseEventSource: src, mouseType: .leftMouseDragged, mouseCursorPosition: at, mouseButton: .left) { post(m) }
        if let u = CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: at, mouseButton: .left) { post(u) }
        releasedLog.append("leftMouseUp")
        heldButtonAt = nil
    }
    var flags: CGEventFlags = []
    for code in heldKeys { if let m = MODIFIER_NAMES[code] { flags.insert(m.flag) } }
    for code in heldKeys.reversed() {
        if let m = MODIFIER_NAMES[code] { flags.remove(m.flag) }
        if let k = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false) { k.flags = flags; post(k) }
        releasedLog.append("keyUp:\(MODIFIER_NAMES[code]?.name ?? String(code))")
    }
    heldKeys.removeAll()
}

/// Ends the process with a STOPPED answer after letting go of what is held.
func stopNow(_ why: String) -> Never {
    releaseHeld()
    var out: [String: Any] = ["error": "Durduruldu (acil durdurma ya da iş iptali).", "code": "STOPPED", "reason": why, "released": releasedLog]
    if let p = typingProgress { out["typed"] = p.typed; out["total"] = p.total }
    emit(out)
    exit(3)
}

/// Between steps of typing, dragging and gliding.
func checkStop() {
    if let why = stopReason() { stopNow(why) }
    behindGate?()
}

/// Is a Handry confirmation dialog open (`<Handry folder>/confirming.json` { pid, until })?
func confirmDialogOpen() -> Bool {
    guard let data = FileManager.default.contents(atPath: handryHome() + "/confirming.json"),
          let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let until = (o["until"] as? NSNumber)?.doubleValue, until > Date().timeIntervalSince1970 * 1000 else { return false }
    guard let pid = (o["pid"] as? NSNumber)?.int32Value else { return true }
    return kill(pid, 0) == 0 || errno == EPERM
}

let HANDRY_BUNDLE = "studio.purpfox.foxie"

var axFrontFailed = false

/// The app in front now (a helper process counts as the app that owns it), nil while nothing is (an app switch in progress).
func frontOwnerPid() -> pid_t? {
    if simulating, let file = fakeFrontFile {
        return pid_t((try? String(contentsOfFile: file, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "")
    }
    var pid: pid_t = 0
    if !axFrontFailed {
        let system = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(system, 0.25)
        var focused: CFTypeRef?
        if AXUIElementCopyAttributeValue(system, kAXFocusedApplicationAttribute as CFString, &focused) == .success, let el = focused, CFGetTypeID(el) == AXUIElementGetTypeID() {
            AXUIElementGetPid(el as! AXUIElement, &pid)
        } else {
            axFrontFailed = true // a hung app or no permission: the slower answer is not asked again between chunks
        }
    }
    if pid == 0 {
        RunLoop.current.run(until: Date().addingTimeInterval(0.001)) // a command-line process only hears of a change when its run loop turns
        pid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
    }
    guard pid != 0 else { return nil }
    return NSRunningApplication(processIdentifier: pid).flatMap(ownerApp(of:))?.processIdentifier ?? pid
}

/// Typing goes to the app that was in front at the start; when another one is in front, or one of Handry's own
/// confirmation dialogs opened (unless the text was meant for Handry itself), the rest must not be sent.
struct FrontWatch {
    let pid: pid_t?
    let forHandry: Bool
    init(forHandry meantForHandry: Bool = false) {
        pid = frontOwnerPid()
        forHandry = meantForHandry || pid.flatMap { NSRunningApplication(processIdentifier: $0)?.bundleIdentifier } == HANDRY_BUNDLE
    }
    /// The name of what came up in front, or nil while nothing changed.
    func changed() -> String? {
        if let start = pid, let now = frontOwnerPid(), now != start {
            return NSRunningApplication(processIdentifier: now)?.localizedName ?? "?"
        }
        if !forHandry, confirmDialogOpen() { return "Handry" }
        return nil
    }
}

func stopFrontChanged(_ name: String) -> Never {
    let typed = typingProgress?.typed ?? 0, total = typingProgress?.total ?? 0
    emit(["error": "Yazma durduruldu: öndeki uygulama değişti (\(name)); \(total) karakterin \(typed)'i yazıldı, kalanı gönderilmedi.", "code": "FRONT_CHANGED",
          "front": name, "typed": typed, "total": total])
    exit(1)
}

// MARK: - Keyboard layout (which key makes a character)
//
// A shortcut such as cmd+, means the character "," under the Command layer of the keyboard layout in use, not the key
// that sits at the "," position on a US keyboard. The layout's own table (UCKeyTranslate over the character keys) says
// which key code makes the character; the layer it was found in says which modifiers must be added (shift, option).
// Named keys (return, arrows, f1…) keep their codes. A character the layout cannot make is an error, not another key.

/// Modifier states for UCKeyTranslate ((EventModifiers >> 8) & 0xFF) and the event flags that make them.
let LAYER_CMD = 1, LAYER_SHIFT = 2, LAYER_OPTION = 8
let PLAIN_LAYERS: [(mods: Int, flags: CGEventFlags, name: String)] = [
    (0, [], "plain"), (LAYER_SHIFT, .maskShift, "shift"), (LAYER_OPTION, .maskAlternate, "option"),
    (LAYER_SHIFT | LAYER_OPTION, [.maskShift, .maskAlternate], "shift+option")
]
let CMD_LAYERS: [(mods: Int, flags: CGEventFlags, name: String)] = PLAIN_LAYERS.map { (LAYER_CMD | $0.mods, $0.flags, "cmd" + ($0.name == "plain" ? "" : "+" + $0.name)) }

/// The character keys, the ISO extra key (10) last: where two keys make the same character the ordinary one wins.
let CHARACTER_KEYS: [CGKeyCode] = (0...50).filter { ![36, 48, 49, 10].contains($0) }.map { CGKeyCode($0) } + [10]

struct KeyChoice { let code: CGKeyCode; let flags: CGEventFlags; let layer: String }

final class KeyboardLayout {
    let id: String
    let ascii: Bool
    private let data: CFData
    private let kbdType = UInt32(LMGetKbdType())

    init?(_ source: TISInputSource) {
        guard let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
        data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue()
        id = TISGetInputSourceProperty(source, kTISPropertyInputSourceID).map { Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String } ?? "?"
        ascii = TISGetInputSourceProperty(source, kTISPropertyInputSourceIsASCIICapable).map { CFBooleanGetValue(Unmanaged<CFBoolean>.fromOpaque($0).takeUnretainedValue()) } ?? false
    }

    /// The one character a key makes under a modifier state (dead keys off), nil for none or a control character.
    func character(_ code: CGKeyCode, _ mods: Int) -> String? {
        var dead: UInt32 = 0
        var length = 0
        var chars = [UniChar](repeating: 0, count: 4)
        guard let bytes = CFDataGetBytePtr(data) else { return nil }
        let status = bytes.withMemoryRebound(to: UCKeyboardLayout.self, capacity: 1) {
            UCKeyTranslate($0, UInt16(code), UInt16(kUCKeyActionDown), UInt32(mods), kbdType, OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, chars.count, &length, &chars)
        }
        guard status == noErr, length > 0 else { return nil }
        let s = String(utf16CodeUnits: chars, count: length)
        guard s.count == 1, let u = s.unicodeScalars.first, u.value >= 0x20, u.value != 0x7f else { return nil }
        return s
    }

    /// The key that makes `ch`: the Command layer first when the combo has Command, then the plain, shift and option layers.
    func find(_ ch: String, command: Bool) -> KeyChoice? {
        for layer in (command ? CMD_LAYERS : []) + PLAIN_LAYERS {
            for code in CHARACTER_KEYS where character(code, layer.mods) == ch {
                return KeyChoice(code: code, flags: layer.flags, layer: layer.name)
            }
        }
        return nil
    }

    /// The unmodified character of every character key (code → character), for tests.
    func table() -> [Int: String] {
        var out: [Int: String] = [:]
        for code in CHARACTER_KEYS { if let c = character(code, 0) { out[Int(code)] = c } }
        return out
    }
}

/// The layout with this id, installed or not selected (nothing is switched); nil when there is none.
func layoutNamed(_ id: String) -> KeyboardLayout? {
    let filter = [kTISPropertyInputSourceID as String: id] as CFDictionary
    guard let list = TISCreateInputSourceList(filter, true)?.takeRetainedValue() as? [TISInputSource], let first = list.first else { return nil }
    return KeyboardLayout(first)
}

/// The layout in use now (else the ASCII-capable one); nil when the system gives none (then the US table is all there is).
func currentLayout() -> KeyboardLayout? {
    if let source = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(), let l = KeyboardLayout(source) { return l }
    if let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let l = KeyboardLayout(source) { return l }
    return nil
}

let KEYCODES: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14,
    "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27,
    "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "return": 36, "enter": 36, "l": 37, "j": 38,
    "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, "`": 50,
    "delete": 51, "backspace": 51, "escape": 53, "esc": 53, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97,
    "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111, "home": 115, "pageup": 116, "forwarddelete": 117,
    "end": 119, "pagedown": 121, "left": 123, "right": 124, "down": 125, "up": 126,
    // the keypad's + and -: the same key on every layout ("=" and "+" sit on shifted digits on some, Turkish-Q among them)
    "plus": 69, "minus": 78
]

struct KeyPlan {
    var code: CGKeyCode
    var flags: CGEventFlags
    var layout: String?
    var via: String      // "named" | "layout" | "us-table"
    var layer: String
}

/// Which key code and flags a combo ("cmd+shift+p", "cmd+,", "alt+x") presses. `layoutId` (tests): a layout by id
/// instead of the one in use. Ends the process with BAD_KEY when the key is unknown or the layout cannot make it.
func planKey(_ combo: String, layoutId: String? = nil) -> KeyPlan {
    var flags: CGEventFlags = []
    var keyName: String?
    for part in combo.lowercased().split(separator: "+").map({ $0.trimmingCharacters(in: .whitespaces) }) {
        switch part {
        case "cmd", "command", "meta": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "option", "opt": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        case "fn": flags.insert(.maskSecondaryFn)
        default: keyName = part
        }
    }
    guard let keyName, !keyName.isEmpty else { fail("Tuş verilmedi: \(combo)", code: "BAD_KEY") }
    var plan: KeyPlan
    if keyName.count > 1 {
        // a named key: its own code, whatever the layout
        guard let code = KEYCODES[keyName] else { fail("Bilinmeyen tuş: \(keyName)", code: "BAD_KEY") }
        plan = KeyPlan(code: code, flags: flags, layout: nil, via: "named", layer: "")
    } else {
        let layout: KeyboardLayout?
        if let layoutId {
            guard let l = layoutNamed(layoutId) else { fail("Klavye düzeni bulunamadı: \(layoutId)", code: "NO_LAYOUT") }
            layout = l
        } else {
            layout = currentLayout()
        }
        if let layout {
            let command = flags.contains(.maskCommand)
            var found = layout.find(keyName, command: command)
            var used = layout
            // a layout that cannot type Latin letters (Russian, Arabic…): macOS itself reads Command shortcuts on the ASCII-capable layout
            if found == nil, !layout.ascii, layoutId == nil,
               let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let ascii = KeyboardLayout(source) {
                found = ascii.find(keyName, command: command)
                used = ascii
            }
            guard let choice = found else {
                emit(["error": "\"\(keyName)\" karakterini \(layout.id) klavye düzeni üretemiyor; \(combo) basılmadı.", "code": "BAD_KEY", "key": keyName, "layout": layout.id, "combo": combo])
                exit(1)
            }
            flags.formUnion(choice.flags)
            plan = KeyPlan(code: choice.code, flags: flags, layout: used.id, via: "layout", layer: choice.layer)
        } else {
            guard let code = KEYCODES[keyName] else { fail("Bilinmeyen tuş: \(keyName)", code: "BAD_KEY") }
            plan = KeyPlan(code: code, flags: flags, layout: nil, via: "us-table", layer: "")
        }
    }
    // A real arrow key comes with the numeric-pad and fn flags (home/end/page keys with fn); system shortcuts
    // such as Mission Control's ^← / ^→ (move between desktops) only answer to events that carry them.
    if [123, 124, 125, 126].contains(plan.code) { plan.flags.insert(.maskNumericPad); plan.flags.insert(.maskSecondaryFn) }
    if [115, 116, 117, 119, 121].contains(plan.code) { plan.flags.insert(.maskSecondaryFn) }
    if [69, 78].contains(plan.code) { plan.flags.insert(.maskNumericPad) }
    return plan
}

func flagNames(_ f: CGEventFlags) -> [String] {
    var out: [String] = []
    if f.contains(.maskControl) { out.append("ctrl") }
    if f.contains(.maskAlternate) { out.append("alt") }
    if f.contains(.maskShift) { out.append("shift") }
    if f.contains(.maskCommand) { out.append("cmd") }
    if f.contains(.maskSecondaryFn) { out.append("fn") }
    if f.contains(.maskNumericPad) { out.append("numpad") }
    return out
}

func sendKey(_ combo: String) {
    let plan = planKey(combo)
    let key = plan.code, flags = plan.flags
    checkStop()
    let wasActive = inputActive
    inputActive = true
    defer { inputActive = wasActive }
    let src = keySource()
    // The modifiers are pressed as keys too, like a hand does: some system shortcuts (moving between desktops)
    // look at which modifier keys are down, not only at the flags on the key itself.
    let modifiers: [(CGEventFlags, CGKeyCode)] = [(.maskControl, 59), (.maskAlternate, 58), (.maskShift, 56), (.maskCommand, 55)]
    let held = modifiers.filter { flags.contains($0.0) }
    var down: CGEventFlags = []
    for (flag, code) in held {
        down.insert(flag)
        let e = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true)!
        e.flags = down
        post(e)
        heldKeys.append(code)
        nap(8000)
    }
    for isDown in [true, false] {
        let e = CGEvent(keyboardEventSource: src, virtualKey: key, keyDown: isDown)!
        e.flags = flags
        post(e)
        nap(12000)
    }
    for (flag, code) in held.reversed() {
        down.remove(flag)
        let e = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false)!
        e.flags = down
        post(e)
        heldKeys.removeAll { $0 == code }
        nap(8000)
    }
}

// MARK: - Human pace
// The pointer glides along a curve instead of appearing on its target, a click
// is held for a moment, and short text is typed key by key with uneven gaps.
// Sites and apps that ask "is this a person?" see real movement and keystrokes.
// Off unless JEVIS_HUMAN=1 (the Node side sets it from human_mode); it is slower.
let humanPace = ProcessInfo.processInfo.environment["JEVIS_HUMAN"] == "1"

func randomIn(_ a: Double, _ b: Double) -> Double { Double.random(in: a...b) }
func gaussian() -> Double { sqrt(-2 * log(1 - Double.random(in: 0..<1))) * cos(2 * Double.pi * Double.random(in: 0..<1)) }
func cursorPosition() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }

func pointerMoved(_ q: CGPoint) {
    if let e = CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: q, mouseButton: .left) { post(e) }
}

/// (--return, background mode) The user lent their mouse for one step: the pointer goes back to where it was, unless
/// they moved it themselves meanwhile.
func giveBack(_ was: CGPoint, leftAt p: CGPoint) {
    nap(60000)
    let now = cursorPosition()
    if simulating || hypot(now.x - p.x, now.y - p.y) <= 4 { pointerMoved(was) }
}

/// Moves the real pointer to p along a curve: slow start, fast middle, slow landing.
func glide(to p: CGPoint) {
    let a = cursorPosition()
    let dx = Double(p.x - a.x), dy = Double(p.y - a.y), dist = hypot(dx, dy)
    guard humanPace, dist >= 3 else { pointerMoved(p); return }
    let wasActive = inputActive
    inputActive = true
    defer { inputActive = wasActive }
    let duration = min(1.4, max(0.18, (0.2 + 0.14 * log2(dist / 40 + 1)) * randomIn(0.85, 1.25)))
    let nx = -dy / dist, ny = dx / dist
    let bow = dist * randomIn(0.04, 0.12) * (Bool.random() ? 1 : -1)
    let ax = Double(a.x), ay = Double(a.y), px = Double(p.x), py = Double(p.y)
    let c1x = ax + dx * 0.3 + nx * bow, c1y = ay + dy * 0.3 + ny * bow
    let c2x = ax + dx * 0.7 + nx * bow * 0.6, c2y = ay + dy * 0.7 + ny * bow * 0.6
    let steps = max(8, Int(duration / 0.009))
    let start = Date()
    for i in 1...steps {
        checkStop()
        let u = Double(i) / Double(steps)
        let s = u * u * u * (u * (6 * u - 15) + 10), m = 1 - s
        var x = m * m * m * ax + 3 * m * m * s * c1x + 3 * m * s * s * c2x + s * s * s * px
        var y = m * m * m * ay + 3 * m * m * s * c1y + 3 * m * s * s * c2y + s * s * s * py
        if i < steps { x += randomIn(-0.6, 0.6); y += randomIn(-0.6, 0.6) }
        let wait = duration * u - Date().timeIntervalSince(start)
        if wait > 0 { nap(UInt32(wait * 1_000_000)) }
        pointerMoved(i < steps ? CGPoint(x: x.rounded(), y: y.rounded()) : p)
    }
}

// MARK: - Typing

struct TextChunk { let units: [UInt16]; let chars: Int }

/// The most UTF-16 units one keyboard event can carry (the system cuts the rest).
let EVENT_UNITS = 20

/// A line cut into pieces of whole characters (emoji, flags, letters with combining marks stay together), each at
/// most `maxUnits` UTF-16 units. A single character longer than an event can carry (a long emoji sequence) goes in
/// pieces cut between its Unicode scalars, never inside a surrogate pair.
func textChunks(_ line: String, maxUnits: Int = 16) -> [TextChunk] {
    var out: [TextChunk] = []
    var units: [UInt16] = []
    var chars = 0
    func flush() { if !units.isEmpty { out.append(TextChunk(units: units, chars: chars)); units = []; chars = 0 } }
    for ch in line {
        let u = Array(String(ch).utf16)
        if u.count > EVENT_UNITS {
            flush()
            var piece: [UInt16] = []
            for scalar in String(ch).unicodeScalars {
                let su = Array(String(scalar).utf16)
                if piece.count + su.count > EVENT_UNITS { out.append(TextChunk(units: piece, chars: 0)); piece = [] }
                piece += su
            }
            out.append(TextChunk(units: piece, chars: 1))
            continue
        }
        if units.count + u.count > maxUnits { flush() }
        units += u
        chars += 1
    }
    flush()
    return out
}

func unitsText(_ u: [UInt16]) -> String { String(utf16CodeUnits: u, count: u.count) }

/// Types a text into the app in front. Between chunks it looks for the emergency stop and, unless `frontCheck` is
/// off, at who is in front: another app in front ends it with FRONT_CHANGED and the count typed so far.
/// Returns what was typed (characters) and the chunks (for simulations).
@discardableResult
func typeText(_ s: String, frontCheck: Bool = true, forHandry: Bool = false) -> (typed: Int, chunks: [String]) {
    let lines = s.components(separatedBy: "\n")
    let human = lines.map { humanPace && $0.count <= 120 }
    let plans = lines.map { textChunks($0) }
    var total = lines.count - 1
    for (n, line) in lines.enumerated() { total += human[n] ? line.count : plans[n].reduce(0) { $0 + $1.chars } }
    typingProgress = (0, total)
    inputActive = true
    defer { inputActive = false }
    let watch = frontCheck ? FrontWatch(forHandry: forHandry) : nil
    let src = keySource()
    var typed = 0
    var sent: [String] = []
    func gate() {
        checkStop()
        if let name = watch?.changed() { stopFrontChanged(name) }
    }
    func advance(_ n: Int) { typed += n; typingProgress = (typed, total) }
    for (n, line) in lines.enumerated() {
        if human[n] {
            // key by key; the text still comes from the unicode string, so the keyboard layout does not matter
            nap(UInt32(randomIn(0.12, 0.3) * 1_000_000))
            for ch in line {
                gate()
                let units = Array(String(ch).utf16)
                let lower = String(ch).lowercased()
                let code: CGKeyCode = ch == " " ? (KEYCODES["space"] ?? 0) : (ch.isASCII ? (KEYCODES[lower] ?? 0) : 0)
                let shift = ch.isASCII && ch.isLetter && ch.isUppercase
                for down in [true, false] {
                    let e = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: down)!
                    if shift { e.flags = .maskShift }
                    e.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
                    post(e)
                    if down { nap(UInt32(randomIn(0.03, 0.075) * 1_000_000)) }
                }
                sent.append(String(ch))
                advance(1)
                var gap = min(0.18, max(0.04, 0.07 + gaussian() * 0.024))
                if Double.random(in: 0..<1) < 0.04 { gap += randomIn(0.2, 0.45) }
                nap(UInt32(gap * 1_000_000))
            }
        } else {
            for chunk in plans[n] {
                gate()
                for down in [true, false] {
                    let e = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: down)!
                    e.keyboardSetUnicodeString(stringLength: chunk.units.count, unicodeString: chunk.units)
                    post(e)
                }
                sent.append(unitsText(chunk.units))
                advance(chunk.chars)
                nap(8000)
            }
        }
        if n < lines.count - 1 {
            gate()
            sendKey("return")
            sent.append("\n")
            advance(1)
        }
    }
    return (typed, sent)
}

func click(_ p: CGPoint, right: Bool = false, double: Bool = false) {
    let button: CGMouseButton = right ? .right : .left
    let (downType, upType): (CGEventType, CGEventType) = right ? (.rightMouseDown, .rightMouseUp) : (.leftMouseDown, .leftMouseUp)
    glide(to: p)
    usleep(humanPace ? UInt32(randomIn(0.07, 0.19) * 1_000_000) : 30000)
    // a signal that comes while the button is down waits until it is up again
    inputActive = true
    for n in 1...(double ? 2 : 1) {
        for type in [downType, upType] {
            let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: button)!
            e.setIntegerValueField(.mouseEventClickState, value: Int64(n))
            post(e)
            usleep(humanPace && type == downType ? UInt32(randomIn(0.045, 0.11) * 1_000_000) : 20000)
        }
    }
    inputActive = false
    if signalSeen != 0 { stopNow("signal") }
}

// MARK: - Drag

let DRAG_MODS: [String: (key: CGKeyCode, flag: CGEventFlags)] = [
    "cmd": (55, .maskCommand), "shift": (56, .maskShift), "alt": (58, .maskAlternate), "ctrl": (59, .maskControl)
]
let DRAG_MOD_NAMES: [String: String] = ["cmd": "cmd", "command": "cmd", "shift": "shift", "alt": "alt", "option": "alt", "opt": "alt", "ctrl": "ctrl", "control": "ctrl"]

/// A drag from a to b (global points) as the list of events to post, each with the wait before it (ms) and the time
/// since the start (t): the pointer goes to a, the modifier keys go down, the left button goes down and is held
/// (apps tell a drag from a click by that), the pointer moves in steps through `via` (about 12 points a step, every
/// ~8 ms, at least 12 steps, each stretch eased into its waypoint), waits over b (a drop target needs a moment to
/// light up), the button comes up exactly at b, the keys come up.
func dragPlan(from a: CGPoint, to b: CGPoint, via: [CGPoint], holdMs: Double, pauseMs: Double, moveMs: Double?, mods: [String], slow: Bool) -> [String: Any] {
    let points = [a] + via + [b]
    let lengths = (1..<points.count).map { hypot(Double(points[$0].x - points[$0 - 1].x), Double(points[$0].y - points[$0 - 1].y)) }
    let length = lengths.reduce(0, +)
    let wanted = max(12, Int((length / 12).rounded(.up)))
    var counts = lengths.map { max(2, Int((Double(wanted) * $0 / max(length, 1)).rounded())) }
    while counts.reduce(0, +) < 12 { counts[counts.count - 1] += 1 }
    let steps = counts.reduce(0, +)
    let scale = slow ? 3.0 : 1.0
    let move = (moveMs ?? min(1500, Double(steps) * 8)) * scale
    let interval = move / Double(steps)
    let hold = holdMs * scale, pause = pauseMs * scale
    let r2 = { (v: Double) in (v * 100).rounded() / 100 }

    var events: [[String: Any]] = []
    var t = 0.0
    var flags: CGEventFlags = []
    func add(_ type: String, _ p: CGPoint?, wait: Double, extra: [String: Any] = [:]) {
        t += wait
        var e: [String: Any] = ["type": type, "wait": r2(wait), "t": Int(t.rounded()), "flags": Int(flags.rawValue)]
        if let p { e["x"] = r2(Double(p.x)); e["y"] = r2(Double(p.y)) }
        for (k, v) in extra { e[k] = v }
        events.append(e)
    }
    add("move", a, wait: 0)
    for m in mods { flags.insert(DRAG_MODS[m]!.flag); add("keyDown", nil, wait: 10, extra: ["key": m]) }
    add("down", a, wait: 30)
    var first = true
    for (i, n) in counts.enumerated() {
        let p0 = points[i], p1 = points[i + 1]
        for j in 1...n {
            let u = Double(j) / Double(n)
            let s = u * u * u * (u * (6 * u - 15) + 10)
            let p = j == n ? p1 : CGPoint(x: Double(p0.x) + Double(p1.x - p0.x) * s, y: Double(p0.y) + Double(p1.y - p0.y) * s)
            add("drag", p, wait: first ? hold + interval : interval, extra: j == n && i < via.count ? ["via": i] : [:])
            first = false
        }
    }
    add("up", b, wait: pause)
    for m in mods.reversed() { flags.remove(DRAG_MODS[m]!.flag); add("keyUp", nil, wait: 10, extra: ["key": m]) }
    return ["steps": steps, "moveMs": Int(move.rounded()), "holdMs": Int(hold.rounded()), "pauseMs": Int(pause.rounded()), "totalMs": Int(t.rounded()), "events": events]
}

/// Posts a drag plan (the real mouse moves; human_mode only changes how the pointer gets to the start). Between events
/// it looks for the emergency stop; a stop (or SIGTERM) lets the button and the modifier keys go before it ends.
func runDrag(_ events: [[String: Any]]) {
    let src = CGEventSource(stateID: .hidSystemState)
    let wasActive = inputActive
    inputActive = true
    defer { inputActive = wasActive }
    for e in events {
        checkStop()
        let wait = e["wait"] as? Double ?? 0
        if wait > 0 { nap(UInt32(wait * 1000)) }
        let p = CGPoint(x: e["x"] as? Double ?? 0, y: e["y"] as? Double ?? 0)
        let flags = CGEventFlags(rawValue: UInt64(e["flags"] as? Int ?? 0))
        let type = e["type"] as? String ?? ""
        switch type {
        case "move":
            glide(to: p)
        case "keyDown", "keyUp":
            guard let m = DRAG_MODS[e["key"] as? String ?? ""], let k = CGEvent(keyboardEventSource: src, virtualKey: m.key, keyDown: type == "keyDown") else { continue }
            k.flags = flags
            post(k)
            if type == "keyDown" { heldKeys.append(m.key) } else { heldKeys.removeAll { $0 == m.key } }
        default:
            let kind: CGEventType = type == "down" ? .leftMouseDown : type == "up" ? .leftMouseUp : .leftMouseDragged
            guard let m = CGEvent(mouseEventSource: src, mouseType: kind, mouseCursorPosition: p, mouseButton: .left) else { continue }
            m.setIntegerValueField(.mouseEventClickState, value: 1)
            m.flags = flags
            post(m)
            if type == "down" { heldButtonAt = p } else if type == "up" { heldButtonAt = nil }
        }
    }
}

/// Who is on top at a screen point: the pid of what a real click there would hit. A window drawn by a helper process
/// (Steam's page: "Steam Helper") may answer no accessibility question; then the topmost ordinary window under the point tells.
func topOwnerPid(at point: CGPoint) -> pid_t {
    var found: AXUIElement?
    var owner: pid_t = 0
    if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &found) == .success, let el = found { AXUIElementGetPid(el, &owner) }
    if owner == 0 {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        if let top = list.first(where: { d in
            guard (d[kCGWindowLayer as String] as? Int) == 0, let b = d[kCGWindowBounds as String] as? NSDictionary,
                  let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return false }
            return r.contains(point)
        }), let p = top[kCGWindowOwnerPID as String] as? pid_t { owner = p }
    }
    return owner
}

/// A helper process counts as the app that owns it.
func ownerOrSelf(_ p: pid_t) -> pid_t {
    NSRunningApplication(processIdentifier: p).flatMap(ownerApp(of:))?.processIdentifier ?? p
}

/// A real click at `point` meant for app `pid` must not land on another app's window that covers it: nil when it
/// is safe, else the NOT_FRONT message (what is on top). Shared by `press` (after AXPress failed) and `pressat`.
func coverProblem(pid: pid_t, at point: CGPoint) -> String? {
    let owner = topOwnerPid(at: point)
    if owner == pid || ownerOrSelf(owner) == pid { return nil }
    let under = owner == 0 ? "" : NSRunningApplication(processIdentifier: owner)?.localizedName.map { " (\($0))" } ?? ""
    return "Tıklanmadı: öğenin üstünde başka bir pencere var\(under)."
}

func center(_ el: AXUIElement) -> CGPoint? {
    let a = fetch(el)
    guard let pos = a["AXPosition"] as? CGPoint, let size = a["AXSize"] as? CGSize else { return nil }
    return CGPoint(x: pos.x + size.width / 2, y: pos.y + size.height / 2)
}

func labelOf(_ el: AXUIElement) -> String {
    let a = fetch(el)
    return [text(a["AXTitle"]), text(a["AXDescription"]), text(a["AXValue"]), text(a["AXPlaceholderValue"])].compactMap { $0 }.joined(separator: " ")
}

// MARK: - Windows under a point

/// The on-screen windows (front first) as [String: Any], and a window's frame.
func screenWindows() -> [[String: Any]] {
    (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
}

func boundsOf(_ w: [String: Any]) -> CGRect {
    let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
    return CGRect(x: (b["X"] as? NSNumber)?.doubleValue ?? 0, y: (b["Y"] as? NSNumber)?.doubleValue ?? 0,
                  width: (b["Width"] as? NSNumber)?.doubleValue ?? 0, height: (b["Height"] as? NSNumber)?.doubleValue ?? 0)
}

/// The window under a screen point (global points, top-left), the front one first; windows of the app named
/// `skip` (Handry's own layers) are left out. Ordinary windows (layer 0) first, then anything else (menu bar, Dock).
func windowUnder(_ point: CGPoint, skip: String?) -> [String: Any]? {
    let candidates = screenWindows().filter { ($0[kCGWindowOwnerName as String] as? String) != skip && (($0[kCGWindowAlpha as String] as? Double) ?? 1) > 0.05 }
    let hits = { (w: [String: Any]) -> Bool in let r = boundsOf(w); return r.contains(point) && r.width > 4 && r.height > 4 }
    guard let w = candidates.first(where: { ($0[kCGWindowLayer as String] as? Int) == 0 && hits($0) }) ?? candidates.first(where: hits) else { return nil }
    return describeWindow(w)
}

/// An ordinary window of app `pid` at a point (or its first one), whatever is on top of it: from the window list.
func windowOf(pid: pid_t, at point: CGPoint) -> [String: Any]? {
    let mine = screenWindows().filter { ($0[kCGWindowOwnerPID as String] as? Int) == Int(pid) && ($0[kCGWindowLayer as String] as? Int) == 0 }
    guard let w = mine.first(where: { boundsOf($0).contains(point) }) ?? mine.first else { return nil }
    return describeWindow(w)
}

func describeWindow(_ w: [String: Any]) -> [String: Any] {
    let r = boundsOf(w)
    let owner = w[kCGWindowOwnerPID as String] as? Int ?? 0
    return ["found": true, "id": w[kCGWindowNumber as String] as? Int ?? 0, "pid": owner, "app": w[kCGWindowOwnerName as String] as? String ?? "",
            "bundleId": NSRunningApplication(processIdentifier: pid_t(owner))?.bundleIdentifier ?? "",
            "title": w[kCGWindowName as String] as? String ?? "", "layer": w[kCGWindowLayer as String] as? Int ?? 0,
            "x": whole(r.minX), "y": whole(r.minY), "w": whole(r.width), "h": whole(r.height)]
}

/// The topmost window of any app at a point (also Handry's own): the bar, a panel, or a full-screen see-through layer.
func windowOnTop(_ point: CGPoint) -> [String: Any]? {
    guard let w = screenWindows().first(where: { boundsOf($0).contains(point) && (($0[kCGWindowAlpha as String] as? Double) ?? 1) > 0.05 }) else { return nil }
    let r = boundsOf(w)
    return ["app": w[kCGWindowOwnerName as String] as? String ?? "", "layer": w[kCGWindowLayer as String] as? Int ?? 0,
            "x": whole(r.minX), "y": whole(r.minY), "w": whole(r.width), "h": whole(r.height)]
}

/// An element climbed up to the control it belongs to (a text inside a button names the button): at most 5 steps.
func actionableAncestor(_ el: AXUIElement) -> (AXUIElement, [String: Any])? {
    var candidate: AXUIElement? = el
    for _ in 0..<5 {
        guard let c = candidate else { return nil }
        let a = fetch(c)
        if a.isEmpty { return nil } // the app stopped answering, or the element is gone
        if ACTIONABLE.contains(a["AXRole"] as? String ?? "") { return (c, a) }
        candidate = attribute(c, "AXParent").map { $0 as! AXUIElement }
    }
    return nil
}

/// What near/pressat say about one control.
func describeControl(_ a: [String: Any], label: String) -> [String: Any] {
    let pos = a["AXPosition"] as? CGPoint ?? .zero, size = a["AXSize"] as? CGSize ?? .zero
    var item: [String: Any] = ["role": String((a["AXRole"] as? String ?? "").dropFirst(2)), "x": whole(pos.x), "y": whole(pos.y), "w": whole(size.width), "h": whole(size.height)]
    if !label.isEmpty { item["name"] = cut(label, 80) }
    if let sub = a["AXSubrole"] as? String { item["subrole"] = String(sub.dropFirst(2)) }
    if let v = text(a["AXValue"]) { item["value"] = cut(v, 80) }
    if let e = a["AXEnabled"] as? Bool, !e { item["disabled"] = true }
    if let f = a["AXFocused"] as? Bool, f { item["focused"] = true }
    if let s = a["AXSelected"] as? Bool, s { item["selected"] = true }
    return item
}

func labelFrom(_ a: [String: Any]) -> String {
    [text(a["AXTitle"]), text(a["AXDescription"]), text(a["AXValue"]), text(a["AXPlaceholderValue"]), text(a["AXHelp"])].compactMap { $0 }.first ?? ""
}

/// Distance from a point to a rect (0 inside).
func distance(_ p: CGPoint, _ r: CGRect) -> CGFloat {
    let dx = max(r.minX - p.x, 0, p.x - r.maxX), dy = max(r.minY - p.y, 0, p.y - r.maxY)
    return (dx * dx + dy * dy).squareRoot()
}

/// frontInfo's window is the app's focused window (or the app has no accessibility window to compare with): not a guess by size.
var windowExact = true

/// The app's version and build, for what background mode learned about it.
func versionOf(_ app: NSRunningApplication) -> String {
    let info = app.bundleURL.flatMap { Bundle(url: $0)?.infoDictionary } ?? [:]
    return [info["CFBundleShortVersionString"], info["CFBundleVersion"]].compactMap { $0 as? String }.joined(separator: " ")
}

/// The app and its window in front: { app, pid, bundleId, window, windowId, bounds, helperPid? }.
func frontInfo(_ app: NSRunningApplication) -> [String: Any] {
    // A helper's window (Steam's page drawn by "Steam Helper"): the owner app is named, the window is the helper's.
    let windowOwner = mappedFrom ?? app
    let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var mine = windows.filter { ($0[kCGWindowOwnerPID as String] as? pid_t) == windowOwner.processIdentifier && ($0[kCGWindowLayer as String] as? Int) == 0 }
    let sizeable = { (d: [String: Any]) -> Bool in
        guard let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return false }
        return r.width >= 200 && r.height >= 150
    }
    // The app named, not its helper ("Steam"): its page may be a window of its helper process ("Steam Helper").
    if mappedFrom == nil, !mine.contains(where: sizeable) {
        let helpers = windows.filter { d in
            guard (d[kCGWindowLayer as String] as? Int) == 0, sizeable(d), let p = d[kCGWindowOwnerPID as String] as? pid_t, p != app.processIdentifier,
                  let other = NSRunningApplication(processIdentifier: p) else { return false }
            return ownerApp(of: other)?.processIdentifier == app.processIdentifier
        }
        if let first = helpers.first, let p = first[kCGWindowOwnerPID as String] as? pid_t, let helper = NSRunningApplication(processIdentifier: p) {
            mappedFrom = helper
            return frontInfo(app)
        }
    }
    // Without the focused window (no Accessibility permission) the biggest one, not a full-screen app's thin strips.
    let area = { (d: [String: Any]) -> CGFloat in
        guard let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return 0 }
        return r.width * r.height
    }
    var win = mine.max { area($0) < area($1) }
    let appEl = AXUIElementCreateApplication(windowOwner.processIdentifier)
    var out: [String: Any] = ["app": app.localizedName ?? "", "pid": app.processIdentifier, "bundleId": app.bundleIdentifier ?? ""]
    if let from = mappedFrom {
        out["helperPid"] = from.processIdentifier
        out["helperApp"] = from.localizedName ?? ""
        if let name = win?[kCGWindowName as String] as? String, !name.isEmpty { out["window"] = name }
    }
    if let w = focusedWindow(appEl) {
        out["window"] = text(attribute(w, "AXTitle")) ?? (out["window"] as? String) ?? ""
        // The on-screen window that is the focused one (full-screen apps add strips above it).
        let a = fetch(w)
        if let pos = a["AXPosition"] as? CGPoint, let size = a["AXSize"] as? CGSize, let same = mine.first(where: { d in
            guard let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return false }
            return abs(r.minX - pos.x) < 2 && abs(r.minY - pos.y) < 2 && abs(r.width - size.width) < 2 && abs(r.height - size.height) < 2
        }) { win = same } else { windowExact = false }
    }
    if let id = win?[kCGWindowNumber as String] as? Int { out["windowId"] = id }
    if let b = win?[kCGWindowBounds as String] as? [String: Any] { out["bounds"] = b }
    return out
}


// MARK: - What is visible (the window list only)

/// Handry's own windows and the system's surfaces are not "something showing".
let NOT_SHOWING_BUNDLES: Set<String> = ["studio.purpfox.foxie", "com.apple.dock", "com.apple.controlcenter", "com.apple.notificationcenterui",
    "com.apple.Spotlight", "com.apple.screencaptureui", "com.apple.screenshot.launcher", "com.apple.systemuiserver", "com.apple.WindowManager",
    "com.apple.wallpaper.agent", "com.apple.loginwindow", "com.apple.TextInputMenuAgent", "com.apple.TextInputSwitcher"]
let NOT_SHOWING_OWNERS: Set<String> = ["Window Server", "WindowServer", "Dock", "Control Center", "Kontrol Merkezi", "Notification Center",
    "Bildirim Merkezi", "Spotlight", "screencaptureui", "Screenshot", "Ekran Resmi", "SystemUIServer", "WindowManager", "loginwindow", "Wallpaper"]

/// { front: { app, bundleId, pid, windows }, windows: [{ app, bundleId, pid, title, x, y, w, h }] (front to back, ≤ 12), desktop }.
func visibleInfo() -> [String: Any] {
    let front = NSWorkspace.shared.frontmostApplication.map { ownerApp(of: $0) ?? $0 }
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var apps: [pid_t: NSRunningApplication?] = [:] // a pid's app (a helper's owner), looked up once
    func appOf(_ pid: pid_t) -> NSRunningApplication? {
        if let known = apps[pid] { return known }
        let app = NSRunningApplication(processIdentifier: pid).map { ownerApp(of: $0) ?? $0 }
        apps[pid] = app
        return app
    }
    var windows: [[String: Any]] = []
    var frontCount = 0
    for d in list {
        guard (d[kCGWindowLayer as String] as? Int) == 0, let pid = d[kCGWindowOwnerPID as String] as? pid_t,
              let b = d[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary),
              r.width >= 120, r.height >= 80, ((d[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1) > 0 else { continue }
        let ownerName = d[kCGWindowOwnerName as String] as? String ?? ""
        if NOT_SHOWING_OWNERS.contains(ownerName) { continue }
        let app = appOf(pid)
        if let id = app?.bundleIdentifier, NOT_SHOWING_BUNDLES.contains(id) { continue }
        if let app, let front, app.processIdentifier == front.processIdentifier { frontCount += 1 }
        if windows.count < 12 {
            windows.append(["app": app?.localizedName ?? ownerName, "bundleId": app?.bundleIdentifier ?? "", "pid": app?.processIdentifier ?? pid,
                            "title": d[kCGWindowName as String] as? String ?? "",
                            "x": whole(r.minX), "y": whole(r.minY), "w": whole(r.width), "h": whole(r.height)])
        }
    }
    let frontOut: [String: Any] = ["app": front?.localizedName ?? "", "bundleId": front?.bundleIdentifier ?? "", "pid": front?.processIdentifier ?? 0, "windows": frontCount]
    return ["front": frontOut, "windows": windows, "desktop": windows.isEmpty]
}

// MARK: - Seeing the words in a window (Vision, on this Mac)
//
// For windows without a control list (Steam's page, games, canvases): the window is captured in memory
// (ScreenCaptureKit, the same Screen Recording permission `capture` needs) and its text recognized by Vision.
// A line whose words stand far apart ("MAĞAZA     KÜTÜPHANE     TOPLULUK", a tab bar) is cut into separate items,
// so each can be clicked by itself.

/// The recognition languages this Mac has, of Turkish and English (Turkish first when it has it).
func ocrLanguages() -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    let supported = (try? request.supportedRecognitionLanguages()) ?? ["en-US"]
    let wanted = ["tr-TR", "en-US"].filter { supported.contains($0) }
    return wanted.isEmpty ? ["en-US"] : wanted
}

/// The words of a line and their boxes when Vision's substring boxes look wrong (each word as wide as the line,
/// or words on top of each other, which Vision gives for some lines): placed along the line by their characters.
func spreadWords(_ s: String, _ words: [(Range<String.Index>, (Double, Double, Double, Double))], line: (Double, Double, Double, Double)) -> [(Range<String.Index>, (Double, Double, Double, Double))] {
    guard words.count > 1 else { return words }
    var bad = words.contains { $0.1.2 >= line.2 * 0.85 }
    for k in 1..<words.count where words[k].1.0 + words[k].1.2 / 2 <= words[k - 1].1.0 + words[k - 1].1.2 { bad = true }
    guard bad else { return words }
    let total = Double(max(1, s.count))
    return words.map { w in
        let a = Double(s.distance(from: s.startIndex, to: w.0.lowerBound)), b = Double(s.distance(from: s.startIndex, to: w.0.upperBound))
        return (w.0, (line.0 + line.2 * a / total, line.1, line.2 * (b - a) / total, line.3))
    }
}

/// Items { text, x, y, w, h (image pixels, top-left origin), confidence, words? }, top to bottom, then left to right.
/// words: [{ text, x, y, w, h }] for an item of two or more words, each word's own box (a click goes to the word).
func recognizeText(_ image: CGImage, fast: Bool) -> [[String: Any]] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = fast ? .fast : .accurate
    request.usesLanguageCorrection = false // UI words, names: no "corrections"
    request.recognitionLanguages = ocrLanguages()
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    do { try handler.perform([request]) } catch { return [] }
    let W = Double(image.width), H = Double(image.height)
    func px(_ b: CGRect) -> (Double, Double, Double, Double) {
        (Double(b.minX) * W, (1 - Double(b.maxY)) * H, Double(b.width) * W, Double(b.height) * H)
    }
    var out: [[String: Any]] = []
    for obs in request.results ?? [] {
        guard let cand = obs.topCandidates(1).first else { continue }
        let s = cand.string
        let line = px(obs.boundingBox)
        func item(_ text: String, _ r: (Double, Double, Double, Double), _ ws: [(Range<String.Index>, (Double, Double, Double, Double))] = []) {
            let t = text.trimmingCharacters(in: .whitespaces)
            guard !t.isEmpty, r.2 > 0, r.3 > 0 else { return }
            var o: [String: Any] = ["text": t, "x": r.0, "y": r.1, "w": r.2, "h": r.3, "confidence": (Double(cand.confidence) * 100).rounded() / 100]
            if ws.count > 1 { o["words"] = ws.map { ["text": String(s[$0.0]), "x": $0.1.0, "y": $0.1.1, "w": $0.1.2, "h": $0.1.3] as [String: Any] } }
            out.append(o)
        }
        // the words and their boxes
        var words: [(Range<String.Index>, (Double, Double, Double, Double))] = []
        var i = s.startIndex
        while i < s.endIndex {
            while i < s.endIndex, s[i].isWhitespace { i = s.index(after: i) }
            guard i < s.endIndex else { break }
            var j = i
            while j < s.endIndex, !s[j].isWhitespace { j = s.index(after: j) }
            if let b = try? cand.boundingBox(for: i..<j)?.boundingBox { words.append((i..<j, px(b))) }
            i = j
        }
        words = spreadWords(s, words, line: line)
        // cut where the gap between two words is wider than about two letters of this line's height
        var groups: [[(Range<String.Index>, (Double, Double, Double, Double))]] = []
        for w in words {
            if let last = groups.last?.last, w.1.0 - (last.1.0 + last.1.2) <= line.3 * 1.6 { groups[groups.count - 1].append(w) }
            else { groups.append([w]) }
        }
        if groups.count <= 1 { item(s, line, words); continue }
        for g in groups {
            let x0 = g.map { $0.1.0 }.min()!, x1 = g.map { $0.1.0 + $0.1.2 }.max()!
            let y0 = g.map { $0.1.1 }.min()!, y1 = g.map { $0.1.1 + $0.1.3 }.max()!
            item(String(s[g.first!.0.lowerBound..<g.last!.0.upperBound]), (x0, y0, x1 - x0, y1 - y0), g)
        }
    }
    // rows (centres within half a line of each other), each left to right
    let sorted = out.sorted { ($0["y"] as! Double) + ($0["h"] as! Double) / 2 < ($1["y"] as! Double) + ($1["h"] as! Double) / 2 }
    var rows: [[[String: Any]]] = []
    for it in sorted {
        let cy = (it["y"] as! Double) + (it["h"] as! Double) / 2
        if let first = rows.last?.first, abs(cy - ((first["y"] as! Double) + (first["h"] as! Double) / 2)) < (first["h"] as! Double) * 0.6 {
            rows[rows.count - 1].append(it)
        } else { rows.append([it]) }
    }
    return rows.flatMap { $0.sorted { ($0["x"] as! Double) < ($1["x"] as! Double) } }
}

/// A cheap fingerprint of a picture (32×32 grey, FNV-1a): the same window showing the same thing gives the same one.
func imageHash(_ image: CGImage) -> String {
    let n = 32
    var pixels = [UInt8](repeating: 0, count: n * n)
    pixels.withUnsafeMutableBytes { buf in
        guard let ctx = CGContext(data: buf.baseAddress, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
        ctx.interpolationQuality = .low
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: n, height: n))
    }
    var h: UInt64 = 0xcbf29ce484222325
    for p in pixels { h = (h ^ UInt64(p >> 2)) &* 0x100000001b3 } // the low bits are noise (a blinking caret stays out mostly)
    return String(h, radix: 16)
}

/// A picture of one window (by its CGWindowID), shadow left out. scale: pixels per point (nil: the display's).
func captureWindow(_ id: CGWindowID, width: Double, height: Double, scale: Double?) -> (CGImage?, String?) {
    guard #available(macOS 14.0, *) else { return (nil, "macOS 14 gerekir") }
    var image: CGImage?
    var problem: String? = "zaman aşımı"
    let done = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
        guard let content else { problem = error?.localizedDescription ?? "ekran içeriği alınamadı"; done.signal(); return }
        guard let window = content.windows.first(where: { $0.windowID == id }) else { problem = "pencere ekranda değil"; done.signal(); return }
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let config = SCStreamConfiguration()
        let k = CGFloat(scale ?? Double(filter.pointPixelScale))
        config.width = max(1, Int(CGFloat(width) * k))
        config.height = max(1, Int(CGFloat(height) * k))
        config.scalesToFit = true
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { img, error in
            image = img
            problem = img == nil ? (error?.localizedDescription ?? "görüntü alınamadı") : nil
            done.signal()
        }
    }
    _ = done.wait(timeout: .now() + 10)
    return (image, problem)
}

/// The test picture: a dark Steam-like bar with three tabs far apart, a green "Oyna" button, Turkish letters and
/// small text, drawn at 2× (as a Retina capture would be). → { file, w, h, drawn: [{ text, x, y, size }] }.
func makeFixture(_ file: String) -> [String: Any] {
    let W = 1600, H = 520
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { fail("Çizilemedi", code: "FIXTURE") }
    func fill(_ r: CGRect, _ c: (CGFloat, CGFloat, CGFloat)) { ctx.setFillColor(CGColor(red: c.0, green: c.1, blue: c.2, alpha: 1)); ctx.fill(CGRect(x: r.minX, y: CGFloat(H) - r.maxY, width: r.width, height: r.height)) }
    var drawn: [[String: Any]] = []
    func draw(_ s: String, x: CGFloat, top: CGFloat, size: CGFloat, bold: Bool = false, color: (CGFloat, CGFloat, CGFloat) = (0.92, 0.93, 0.95)) {
        let font = CTFontCreateWithName((bold ? "HelveticaNeue-Bold" : "HelveticaNeue") as CFString, size, nil)
        let attr = NSAttributedString(string: s, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font,
                                                              NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: color.0, green: color.1, blue: color.2, alpha: 1)])
        let line = CTLineCreateWithAttributedString(attr)
        ctx.textMatrix = .identity
        ctx.textPosition = CGPoint(x: x, y: CGFloat(H) - top - size)
        CTLineDraw(line, ctx)
        var entry: [String: Any] = ["text": s, "x": Int(x), "y": Int(top), "size": Int(size)]
        // where each word of a line with several lies (pixels), so a test can check the word boxes
        let parts = s.split(separator: " ", omittingEmptySubsequences: true)
        if parts.count > 1 {
            entry["words"] = parts.map { p -> [String: Any] in
                let a = s.utf16.distance(from: s.utf16.startIndex, to: p.startIndex.samePosition(in: s.utf16)!)
                let b = s.utf16.distance(from: s.utf16.startIndex, to: p.endIndex.samePosition(in: s.utf16)!)
                let x0 = CTLineGetOffsetForStringIndex(line, a, nil), x1 = CTLineGetOffsetForStringIndex(line, b, nil)
                return ["text": String(p), "x": Int(x + x0), "w": Int(x1 - x0)]
            }
        }
        drawn.append(entry)
    }
    fill(CGRect(x: 0, y: 0, width: W, height: H), (0.11, 0.13, 0.17))
    fill(CGRect(x: 0, y: 0, width: W, height: 110), (0.09, 0.10, 0.13))
    draw("MAĞAZA", x: 80, top: 34, size: 40, bold: true)
    draw("KÜTÜPHANE", x: 520, top: 34, size: 40, bold: true)
    draw("TOPLULUK", x: 1020, top: 34, size: 40, bold: true)
    fill(CGRect(x: 80, y: 200, width: 260, height: 90), (0.33, 0.65, 0.15))
    draw("Oyna", x: 160, top: 222, size: 40, bold: true, color: (1, 1, 1))
    draw("İndirmeler ve Güncellemeler", x: 520, top: 230, size: 32)
    draw("Şu an çevrimiçi: Çağrı, Işıl, Öykü", x: 80, top: 400, size: 22) // 11 pt at 2×
    // tabs set close together (Steam's real tab row came back as one line): read as one item, each word its own box
    draw("MAĞAZA KÜTÜPHANE TOPLULUK", x: 520, top: 132, size: 28, bold: true)
    guard let image = ctx.makeImage(), let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: file) as CFURL, "public.png" as CFString, 1, nil) else { fail("Yazılamadı", code: "FIXTURE") }
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else { fail("Yazılamadı", code: "FIXTURE") }
    return ["file": file, "w": W, "h": H, "drawn": drawn]
}

// MARK: - Frames (the watcher's fast mode)

let lineLock = NSLock()
/// One output line; the picture requests are answered from another thread.
func emitLine(_ obj: Any) { lineLock.lock(); emit(obj); lineLock.unlock() }

func jpegData(_ image: CGImage, quality: Double) -> Data? {
    let data = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    return CGImageDestinationFinalize(dest) ? data as Data : nil
}

/// frac (fractions of the picture, top-left) cut out and made at most `limit` pixels long (never enlarged).
func smallCopy(_ image: CGImage, frac: CGRect, limit: Int) -> CGImage? {
    let W = CGFloat(image.width), H = CGFloat(image.height)
    let r = CGRect(x: (frac.minX * W).rounded(), y: (frac.minY * H).rounded(), width: max(1, (frac.width * W).rounded()), height: max(1, (frac.height * H).rounded())).intersection(CGRect(x: 0, y: 0, width: W, height: H))
    guard !r.isEmpty else { return nil }
    let part = r.width == W && r.height == H ? image : image.cropping(to: r)
    guard let part else { return nil }
    let k = min(1, CGFloat(limit) / max(r.width, r.height))
    if k >= 1 { return part }
    let w = max(1, Int((r.width * k).rounded())), h = max(1, Int((r.height * k).rounded()))
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    ctx.interpolationQuality = .medium
    ctx.draw(part, in: CGRect(x: 0, y: 0, width: w, height: h))
    return ctx.makeImage()
}

/// A picture as gw×gh grey averages.
func greyCells(_ image: CGImage, _ gw: Int, _ gh: Int) -> [UInt8] {
    var px = [UInt8](repeating: 0, count: gw * gh)
    px.withUnsafeMutableBytes { buf in
        guard let ctx = CGContext(data: buf.baseAddress, width: gw, height: gh, bitsPerComponent: 8, bytesPerRow: gw, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
        ctx.interpolationQuality = .medium
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: gw, height: gh))
    }
    return px
}

/// The window with this id as ScreenCaptureKit gives it, or why not.
@available(macOS 14.0, *)
func shareableWindow(_ id: Int) -> (SCWindow?, String?) {
    var found: SCWindow?
    var problem: String? = "zaman aşımı"
    let done = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
        defer { done.signal() }
        guard let content else { problem = error?.localizedDescription ?? "ekran içeriği alınamadı"; return }
        found = content.windows.first(where: { Int($0.windowID) == id })
        problem = found == nil ? "pencere ekranda değil" : nil
    }
    _ = done.wait(timeout: .now() + 5)
    return (found, problem)
}

/// The whole window in memory, just large enough: a photo's size, or the watched part at the eye's size.
@available(macOS 14.0, *)
func windowImage(_ window: SCWindow, frac: CGRect, limit: Int, photoMax: Int) -> (CGImage?, String?) {
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let W = window.frame.width, H = window.frame.height
    let k = min(CGFloat(filter.pointPixelScale), max(CGFloat(photoMax) / max(W, H, 1), CGFloat(limit) / max(frac.width * W, frac.height * H, 1)))
    let config = SCStreamConfiguration()
    config.width = max(1, Int(W * k))
    config.height = max(1, Int(H * k))
    config.scalesToFit = true
    config.showsCursor = false
    config.ignoreShadowsSingleWindow = true
    var image: CGImage?
    var problem: String? = "zaman aşımı"
    let done = DispatchSemaphore(value: 0)
    SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { img, error in
        image = img
        problem = img == nil ? (error?.localizedDescription ?? "görüntü alınamadı") : nil
        done.signal()
    }
    _ = done.wait(timeout: .now() + 5)
    return (image, problem)
}

/// A drawn 1600×900 "window" t ms after the start (tests; nothing is captured): still; noise (a faint flicker);
/// moving (a block going round without end); moment (a block that is there from 600 to 1400 ms only).
func syntheticImage(_ kind: String, _ t: Double) -> CGImage? {
    let W = 1600, H = 900
    guard let ctx = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    func fill(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ g: Double) { ctx.setFillColor(CGColor(red: g, green: g, blue: g, alpha: 1)); ctx.fill(CGRect(x: x, y: Double(H) - y - h, width: w, height: h)) }
    fill(0, 0, Double(W), Double(H), 0.9)
    fill(100, 100, 300, 300, 0.3)
    switch kind {
    case "noise": if Int(t / 200) % 2 == 1 { fill(800, 400, 4, 24, 0.4) }
    case "moving": fill(500 + 400 * (1 + sin(t / 400)), 500, 200, 200, 0.1)
    case "moment": if t >= 600 && t < 1400 { fill(1000, 500, 300, 300, 0.1) }
    default: break
    }
    return ctx.makeImage()
}

func runFrames() -> Never {
    let synthetic = option("--synthetic")
    let wantId = Int(option("--window") ?? "") ?? 0
    let parts = (option("--rect") ?? "").split(separator: ",").compactMap { Double($0) }
    let frac = parts.count == 4 ? CGRect(x: max(0, min(0.999, parts[0])), y: max(0, min(0.999, parts[1])), width: max(0.001, min(1, parts[2])), height: max(0.001, min(1, parts[3]))) : CGRect(x: 0, y: 0, width: 1, height: 1)
    let limit = max(128, min(1024, Int(option("--max") ?? "") ?? 512))
    let photoMax = max(limit, min(2560, Int(option("--photo-max") ?? "") ?? 1600))
    let every = Double(max(100, Int(option("--every") ?? "") ?? 160)) / 1000 // at most 10 a second
    let total = Double(Int(option("--for") ?? "") ?? 60000) / 1000
    let keepSeconds = 15.0 // the larger copies stay this long, for a picture asked for after the eye has answered
    let pauseFile = option("--pause-file")
    let commands = flag("--commands")
    if synthetic == nil {
        guard wantId > 0 else { fail("Kullanım: frames --window ID", code: "BAD_ARGS") }
        guard #available(macOS 14.0, *) else { fail("Bu macOS'ta ekran yakalama yok (macOS 14 gerekir).", code: "UNSUPPORTED") }
    }
    signal(SIGPIPE, SIG_DFL) // nobody reads any more: the process just ends
    _ = CGMainDisplayID()

    func dialogOpen() -> Bool {
        guard let pauseFile, let data = FileManager.default.contents(atPath: pauseFile),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let until = (o["until"] as? NSNumber)?.doubleValue, until > Date().timeIntervalSince1970 * 1000 else { return false }
        guard let pid = (o["pid"] as? NSNumber)?.int32Value else { return true }
        return kill(pid, 0) == 0 || errno == EPERM
    }

    var kept: [(n: Int, at: Double, jpeg: Data)] = []
    let keptLock = NSLock()
    if commands {
        // "picture ID N MAX [FX,FY,FW,FH]" on stdin → { picture: ID, jpeg, w, h } (or gone: true); stdin closing ends us
        Thread.detachNewThread {
            while let line = readLine() {
                let p = line.split(separator: " ")
                guard p.count >= 4, p[0] == "picture", let id = Int(p[1]), let n = Int(p[2]), let size = Int(p[3]) else { continue }
                autoreleasepool {
                    let f = p.count > 4 ? p[4].split(separator: ",").compactMap { Double($0) } : []
                    let cut = f.count == 4 ? CGRect(x: f[0], y: f[1], width: f[2], height: f[3]) : CGRect(x: 0, y: 0, width: 1, height: 1)
                    keptLock.lock(); let jpeg = kept.first(where: { $0.n == n })?.jpeg; keptLock.unlock()
                    guard let jpeg, let src = CGImageSourceCreateWithData(jpeg as CFData, nil), let image = CGImageSourceCreateImageAtIndex(src, 0, nil) else { emitLine(["picture": id, "gone": true]); return }
                    if f.count != 4 && size >= max(image.width, image.height) { emitLine(["picture": id, "jpeg": jpeg.base64EncodedString(), "w": image.width, "h": image.height]); return }
                    guard let small = smallCopy(image, frac: cut, limit: size), let out = jpegData(small, quality: 0.75) else { emitLine(["picture": id, "gone": true]); return }
                    emitLine(["picture": id, "jpeg": out.base64EncodedString(), "w": small.width, "h": small.height])
                }
            }
            exit(0)
        }
    }

    let t0 = Date()
    var window: Any?
    var lastList = Date.distantPast
    var last: [UInt8] = []
    var lastFine: [UInt8] = []
    var lastFrameAt = Date.distantPast
    var lastLineAt = Date.distantPast
    var n = 0
    /// The picture now; a problem is said in one line and ends the stream.
    func grab() -> (CGImage, CGRect)? {
        if let synthetic { return syntheticImage(synthetic, Date().timeIntervalSince(t0) * 1000).map { ($0, CGRect(x: 0, y: 0, width: 800, height: 450)) } }
        guard #available(macOS 14.0, *) else { return nil }
        // the window list again now and then: a window that moved or closed is seen
        if Date().timeIntervalSince(lastList) > 1 {
            let (found, problem) = shareableWindow(wantId)
            guard let found else { emitLine(["error": "Pencere yakalanamadı: \(problem ?? "?")", "code": problem == "pencere ekranda değil" ? "NO_WINDOW" : "CAPTURE"]); exit(0) }
            window = found
            lastList = Date()
        }
        guard let w = window as? SCWindow else { return nil }
        let (image, problem) = windowImage(w, frac: frac, limit: limit, photoMax: photoMax)
        guard let image else { emitLine(["error": "Pencere yakalanamadı: \(problem ?? "?")", "code": "CAPTURE"]); exit(0) }
        return (image, w.frame)
    }
    while Date().timeIntervalSince(t0) < total {
        if getppid() != helperParent { exit(0) }
        let tick = Date()
        if dialogOpen() {
            emitLine(["paused": true])
            Thread.sleep(forTimeInterval: every)
            continue
        }
        autoreleasepool {
            guard let (image, frame) = grab() else { return }
            // (the dialog opened while this one was being taken: it is not used)
            if dialogOpen() { return }
            guard let small = smallCopy(image, frac: frac, limit: limit) else { return }
            let long = CGFloat(max(small.width, small.height))
            let gw = max(2, Int((32 * CGFloat(small.width) / long).rounded())), gh = max(2, Int((32 * CGFloat(small.height) / long).rounded()))
            let cells = greyCells(small, gw, gh)
            let fine = greyCells(small, gw * 4, gh * 4)
            let moved = last.count != cells.count || zip(last, cells).contains { abs(Int($0) - Int($1)) >= 6 }
            // a change too small for the cells (one digit) still gives a picture now and then, for the regular look
            let tiny = !moved && tick.timeIntervalSince(lastFrameAt) >= 3 && zip(lastFine, fine).contains { abs(Int($0) - Int($1)) >= 12 }
            let at = Int(tick.timeIntervalSince1970 * 1000)
            guard moved || tiny else {
                if tick.timeIntervalSince(lastLineAt) >= 1 { emitLine(["same": true, "at": at]); lastLineAt = Date() }
                return
            }
            let big = max(image.width, image.height) > photoMax ? smallCopy(image, frac: CGRect(x: 0, y: 0, width: 1, height: 1), limit: photoMax) : image
            guard let jpeg = jpegData(small, quality: 0.7), let big, let photo = jpegData(big, quality: 0.85) else { return }
            n += 1
            last = cells; lastFine = fine; lastFrameAt = tick
            keptLock.lock()
            kept.append((n: n, at: tick.timeIntervalSince1970, jpeg: photo))
            kept.removeAll { tick.timeIntervalSince1970 - $0.at > keepSeconds && $0.n != n }
            keptLock.unlock()
            emitLine(["n": n, "at": at, "ms": Int(Date().timeIntervalSince(tick) * 1000), "gw": gw, "gh": gh, "cells": cells.map { String(format: "%02x", $0) }.joined(),
                      "w": small.width, "h": small.height, "bigW": big.width, "bigH": big.height, "jpeg": jpeg.base64EncodedString(),
                      "bounds": ["X": frame.minX, "Y": frame.minY, "Width": frame.width, "Height": frame.height]])
            lastLineAt = Date()
        }
        let rest = every - Date().timeIntervalSince(tick)
        if rest > 0 { Thread.sleep(forTimeInterval: rest) }
    }
    exit(0)
}

// MARK: - Behind the front window (background mode)
//
// `behind …` acts on a window of an app that is NOT in front: it never activates the app, never moves the user's pointer
// and never posts to the global event stream. Accessibility first; else events sent to that one process.
//
// Documented by Apple: CGEvent.postToPid; NSEvent.mouseEvent(… windowNumber:) and NSEvent.cgEvent; the fields
// mouseEventWindowUnderMousePointer (91), …ThatCanHandleThisEvent (92), clickState and eventSourceUserData.
// Only observed (AppKit on macOS 26, and other tools' reports), not documented:
//   - AppKit takes the window of a CGEvent from raw field 51. The two documented fields alone leave NSEvent.windowNumber
//     at 0 and a window behind drops the click. An NSEvent built with a windowNumber carries field 51 by itself, so clicks
//     are built that way; scroll events have no such constructor and field 51 is written directly.
//   - that an app which is not active handles such events at all: ordinary AppKit controls do; views that refuse the
//     "first mouse" (many SwiftUI and custom views, WebKit pages), Chrome's page area and games often drop clicks. Hence
//     accessibility first, a look at the window afterwards and a memory per app on the Node side (core/background.js).
//   - keys go to the app's own key window whatever window was meant; so its focused window and element are compared first
//     and before every chunk.
// Dragging is not here: a drag session follows the real pointer. Right clicks neither: the menu would open over the
// user's own window and take their clicks.
//
// --in-front: the same ways in an app that may be in front, so that background mode never needs the user's mouse. The
// app being in front, or the user being in it, is then no reason to stop (core/yield.js waits for their hands); menus may
// open; a right click asks for the control's own menu (AXShowMenu); the window is the app's topmost one at the point.

let FIELD_WINDOW_NUMBER = CGEventField(rawValue: 51)! // observed, see above
var fakeFocusFile: String?       // --fake-focus FILE (simulating only): "ok" while the intended field still has the focus

/// What a simulated event was (tests): its kind, the window AppKit would see, the place, the flags, the mark.
func eventFacts(_ e: CGEvent) -> [String: Any] {
    var out: [String: Any] = ["type": Int(e.type.rawValue), "flags": Int(e.flags.rawValue), "marked": e.getIntegerValueField(.eventSourceUserData) == HANDRY_EVENT_MARK]
    if e.type != .keyDown && e.type != .keyUp && e.type != .flagsChanged {
        out["window"] = NSEvent(cgEvent: e)?.windowNumber ?? 0
        out["x"] = Double(e.location.x); out["y"] = Double(e.location.y)
        out["click"] = Int(e.getIntegerValueField(.mouseEventClickState))
    }
    return out
}

func focusedElement(_ app: NSRunningApplication) -> AXUIElement? {
    openAccess(app)
    return attribute(AXUIElementCreateApplication(app.processIdentifier), "AXFocusedUIElement").map { $0 as! AXUIElement }
}

/// A step that can't be done with the app behind. hands/desktop.js words the reason for the model, in both languages.
func needsFront(_ why: String) -> Never {
    emit(["error": "NEEDS_FRONT: \(why)", "code": "NEEDS_FRONT", "why": why])
    exit(1)
}

/// Is the element in the window with this frame? (An app with two windows at one point answers for either.)
func isIn(_ el: AXUIElement, _ window: CGRect) -> Bool {
    guard let w = attribute(el, "AXWindow"), let r = frameOf(w as! AXUIElement) else { return true } // no window named: nothing against it
    return abs(r.minX - window.minX) < 2 && abs(r.minY - window.minY) < 2 && abs(r.width - window.width) < 2 && abs(r.height - window.height) < 2
}

func frameOf(_ el: AXUIElement) -> CGRect? {
    let a = fetch(el)
    guard let pos = a["AXPosition"] as? CGPoint, let size = a["AXSize"] as? CGSize else { return nil }
    return CGRect(origin: pos, size: size)
}

func settable(_ el: AXUIElement, _ name: String) -> Bool {
    var yes = DarwinBoolean(false)
    return AXUIElementIsAttributeSettable(el, name as CFString, &yes) == .success && yes.boolValue
}

func actionNames(_ el: AXUIElement) -> [String] {
    var names: CFArray?
    return AXUIElementCopyActionNames(el, &names) == .success ? (names as? [String] ?? []) : []
}

/// Does pressing it open a system menu? It would open over whatever the user is doing and take their next click.
/// (In a Chromium page a pop-up button without a value opens a part of the page instead; one with a value is a select.)
func opensMenu(_ a: [String: Any], chromium: Bool) -> Bool {
    switch a["AXRole"] as? String {
    case "AXMenuButton": return !chromium
    case "AXPopUpButton": return !chromium || text(a["AXValue"]) != nil
    default: return false
    }
}

/// Presses a control through accessibility: its press, or what stands for one. nil: it has nothing of the kind.
func pressQuietly(_ el: AXUIElement, _ a: [String: Any], double: Bool) -> String? {
    let role = a["AXRole"] as? String ?? ""
    if double { // "open" (a Finder row) is the only accessibility action that means a double click
        return actionNames(el).contains("AXOpen") && AXUIElementPerformAction(el, "AXOpen" as CFString) == .success ? "AXOpen" : nil
    }
    if AXUIElementPerformAction(el, kAXPressAction as CFString) == .success { return "AXPress" }
    if role == "AXMenuItem", AXUIElementPerformAction(el, kAXPickAction as CFString) == .success { return "AXPick" }
    if role == "AXRow" || role == "AXCell" {
        var row: AXUIElement? = el
        for _ in 0..<3 {
            guard let r = row else { break }
            if settable(r, "AXSelected"), AXUIElementSetAttributeValue(r, "AXSelected" as CFString, kCFBooleanTrue) == .success { return "AXSelected" }
            row = attribute(r, "AXParent").map { $0 as! AXUIElement }
        }
    }
    if ["AXTextField", "AXTextArea", "AXComboBox"].contains(role), AXUIElementSetAttributeValue(el, "AXFocused" as CFString, kCFBooleanTrue) == .success { return "AXFocused" }
    return nil
}

/// A left click sent to one process, meant for one of its windows (see above for the fields).
func clickBehind(_ p: CGPoint, window: Int, double: Bool) {
    for n in 1...(double ? 2 : 1) {
        for (type, cgType) in [(NSEvent.EventType.leftMouseDown, CGEventType.leftMouseDown), (.leftMouseUp, .leftMouseUp)] {
            guard let e = NSEvent.mouseEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window,
                                             context: nil, eventNumber: 0, clickCount: n, pressure: type == .leftMouseDown ? 1 : 0)?.cgEvent
                    ?? CGEvent(mouseEventSource: nil, mouseType: cgType, mouseCursorPosition: p, mouseButton: .left) else { continue }
            e.location = p
            e.flags = []
            e.setIntegerValueField(.mouseEventClickState, value: Int64(n))
            e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
            e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
            post(e)
            nap(20000)
        }
    }
}

/// The app's topmost window on the screen at a point (a sheet and a popover are windows of their own) and the process that drew it.
func ownWindow(of pid: pid_t, at p: CGPoint) -> (number: Int, owner: pid_t, frame: CGRect)? {
    for w in screenWindows() {
        guard let owner = w[kCGWindowOwnerPID as String] as? pid_t, let number = w[kCGWindowNumber as String] as? Int, boundsOf(w).contains(p),
              (w[kCGWindowAlpha as String] as? Double) ?? 1 > 0.05, owner == pid || ownerOrSelf(owner) == pid else { continue }
        return (number, owner, boundsOf(w))
    }
    return nil
}

/// Opens the context menu of what is at a point, without the pointer. A menu keeps its app busy until it closes, so
/// "no answer in time" means it opened.
func openContextMenu(_ hit: AXUIElement) -> Bool {
    var el: AXUIElement? = hit
    for _ in 0..<8 {
        guard let e = el else { return false }
        if actionNames(e).contains("AXShowMenu") {
            AXUIElementSetMessagingTimeout(e, 0.8)
            let r = AXUIElementPerformAction(e, "AXShowMenu" as CFString)
            return r == .success || r == .cannotComplete
        }
        el = attribute(e, "AXParent").map { $0 as! AXUIElement }
    }
    return false
}

func scrollBehind(_ dy: Int32, _ dx: Int32, at p: CGPoint, window: Int) {
    let steps = max(1, Int((max(abs(dy), abs(dx)) + 199) / 200))
    for _ in 0..<steps {
        checkStop()
        if let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy / Int32(steps), wheel2: dx / Int32(steps), wheel3: 0) {
            e.location = p
            e.flags = []
            e.setIntegerValueField(FIELD_WINDOW_NUMBER, value: Int64(window))
            e.setIntegerValueField(.mouseEventWindowUnderMousePointer, value: Int64(window))
            e.setIntegerValueField(.mouseEventWindowUnderMousePointerThatCanHandleThisEvent, value: Int64(window))
            post(e)
        }
        nap(16000)
    }
}

/// Moves one scroll bar by `pixels` of content (positive: towards the end). nil: no bar that can be moved this way;
/// false: it is already at that end.
func moveBar(_ area: AXUIElement, _ name: String, pixels: Double, visible: Double, content: Double?) -> Bool? {
    guard pixels != 0, let raw = attribute(area, name) else { return nil }
    let bar = raw as! AXUIElement
    guard let before = (attribute(bar, "AXValue") as? NSNumber)?.doubleValue else { return nil }
    if (pixels > 0 && before >= 0.9999) || (pixels < 0 && before <= 0.0001) { return false }
    let now = { (attribute(bar, "AXValue") as? NSNumber)?.doubleValue ?? before }
    if settable(bar, "AXValue"), let content, content > visible + 1 {
        let next = min(1, max(0, before + pixels / (content - visible)))
        if AXUIElementSetAttributeValue(bar, "AXValue" as CFString, NSNumber(value: next)) == .success, abs(now() - before) > 0.00001 { return true }
    }
    // its page buttons, as often as the distance asks for
    let wanted = pixels > 0 ? "AXIncrementPage" : "AXDecrementPage"
    guard let page = (attribute(bar, "AXChildren") as? [AXUIElement])?.first(where: { attribute($0, "AXSubrole") as? String == wanted }) else { return nil }
    for _ in 0..<min(10, max(1, Int((abs(pixels) / max(1, visible)).rounded(.up)))) {
        checkStop()
        guard AXUIElementPerformAction(page, kAXPressAction as CFString) == .success else { break }
    }
    return abs(now() - before) > 0.00001 ? true : nil
}

/// Scrolls what is under a point through its scroll area's bars. nil: there are none.
func scrollQuietly(_ hit: AXUIElement, dy: Double, dx: Double) -> Bool? {
    var el: AXUIElement? = hit
    for _ in 0..<12 {
        guard let e = el else { return nil }
        if attribute(e, "AXRole") as? String == "AXScrollArea", let r = frameOf(e) {
            let inner = (attribute(e, "AXContents") as? [AXUIElement])?.first.flatMap(frameOf)
            // wheel numbers: negative is down / right
            let v = moveBar(e, "AXVerticalScrollBar", pixels: -dy, visible: r.height, content: inner.map { $0.height })
            let h = moveBar(e, "AXHorizontalScrollBar", pixels: -dx, visible: r.width, content: inner.map { $0.width })
            if v == true || h == true { return true }
            if v == false || h == false { return false }
        }
        el = attribute(e, "AXParent").map { $0 as! AXUIElement }
    }
    return nil
}

/// Puts text into a field through accessibility and looks whether it is there. nil: this field doesn't take it.
func writeQuietly(_ el: AXUIElement, _ value: String, replace: Bool) -> String? {
    let read = { attribute(el, "AXValue") as? String ?? (attribute(el, "AXValue") as? NSAttributedString)?.string }
    guard let before = read() ?? (replace ? "" : nil) else { return nil } // can't be checked: keys are the honest way
    let squeezed = { (s: String) in s.trimmingCharacters(in: .whitespacesAndNewlines) }
    let secret = attribute(el, "AXSubrole") as? String == "AXSecureTextField" // shows dots: only their number can be compared
    if secret, !replace { return nil }
    let same = { (s: String) in secret ? s.count == value.count : squeezed(s) == squeezed(value) }
    // a web page's field answers a moment later; giving up too early would write the text twice
    let shows = { (done: (String) -> Bool) -> Bool in
        for _ in 0..<10 { if let v = read(), done(v) { return true }; usleep(50000) }
        return false
    }
    if replace, settable(el, "AXValue"), AXUIElementSetAttributeValue(el, "AXValue" as CFString, value as CFString) == .success, shows(same) { return "AXValue" }
    guard settable(el, "AXSelectedText") else { return nil }
    if replace {
        var all = CFRange(location: 0, length: (read() ?? "").utf16.count)
        if let range = AXValueCreate(.cfRange, &all) { AXUIElementSetAttributeValue(el, "AXSelectedTextRange" as CFString, range) }
    }
    guard AXUIElementSetAttributeValue(el, "AXSelectedText" as CFString, value as CFString) == .success else { return nil }
    return shows({ replace ? same($0) : $0 != before && $0.contains(value) }) ? "AXSelectedText" : nil
}

/// Is the user working in that window right now, with the app still behind (scrolling it under the pointer)?
func userIsIn(_ window: Int) -> Bool {
    let recent = [CGEventType.scrollWheel, .leftMouseDown, .rightMouseDown].contains { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) < 1.5 }
    guard recent else { return false }
    let at = cursorPosition()
    return screenWindows().first { ($0[kCGWindowLayer as String] as? Int) == 0 && boundsOf($0).contains(at) }?[kCGWindowNumber as String] as? Int == window
}

func runBehind() {
    let windowText = option("--window"), expect = option("--expect"), atText = option("--at"), focusPath = option("--focus")
    let double = flag("--double"), noAx = flag("--no-ax"), noEvents = flag("--no-events")
    let inFront = flag("--in-front"), right = flag("--right")
    if flag("--simulate") {
        simulating = true
        simulatePace = option("--pace-ms").flatMap { Double($0) }.map { UInt32(max(0, $0) * 1000) }
        fakeFrontFile = option("--fake-front")
        fakeFocusFile = option("--fake-focus")
    }
    let what = args.isEmpty ? "" : args.removeFirst()
    guard let pidText = pidOpt, let pid = pid_t(pidText), var window = windowText.flatMap({ Int($0) }) ?? (inFront ? 0 : nil) else { fail("Kullanım: behind press|click|text|key|scroll … --pid N --window ID (ya da --in-front)", code: "BAD_ARGS") }
    let app: NSRunningApplication? = simulating ? nil : targetApp(pid: String(pid), name: nil)
    var frame = CGRect.infinite
    behindPid = pid
    /// (--in-front) The window under the point, before an event goes there.
    func aim(_ p: CGPoint) {
        guard inFront, !simulating else { return }
        guard let w = ownWindow(of: pid, at: p) else { needsFront("outside") }
        window = w.number; behindPid = w.owner; frame = w.frame
    }
    if !simulating, !inFront {
        // events go to the process that drew the window (Steam's page belongs to "Steam Helper")
        guard let w = screenWindows().first(where: { ($0[kCGWindowNumber as String] as? Int) == window }), let owner = w[kCGWindowOwnerPID as String] as? pid_t,
              owner == pid || ownerOrSelf(owner) == pid else { needsFront("window") }
        behindPid = owner
        frame = boundsOf(w)
    }
    // Looked at before the first step and between all of them: the approval card, the app coming to the front, the user working in it.
    let watch = {
        if confirmDialogOpen() { fail("Onay penceresi açık; arkada da hiçbir şey yapılmaz.", code: "WAIT_USER") }
        if !inFront, frontOwnerPid() == pid || (!simulating && userIsIn(window)) {
            releaseHeld()
            var out: [String: Any] = ["error": "Kullanıcı bu uygulamaya geçti; arkadaki iş durdu.", "code": "TARGET_IN_USE"]
            if let p = typingProgress { out["typed"] = p.typed; out["total"] = p.total }
            emit(out)
            exit(1)
        }
    }
    behindGate = watch
    checkStop()
    var done: [String: Any] = ["ok": true]

    /// Keys only go out while the app's own focus is where they are meant for: the window, and the element.
    func holdFocus(_ wanted: AXUIElement?) {
        var ok: () -> Bool
        if simulating {
            ok = { fakeFocusFile.flatMap { try? String(contentsOfFile: $0, encoding: .utf8) }?.hasPrefix("ok") ?? true }
        } else {
            let app = app!
            let appEl = AXUIElementCreateApplication(app.processIdentifier)
            let win = focusedWindow(appEl), start = focusedElement(app)
            guard let win, let r = frameOf(win), abs(r.minX - frame.minX) < 2, abs(r.minY - frame.minY) < 2, abs(r.width - frame.width) < 2, abs(r.height - frame.height) < 2 else {
                needsFront("other_window")
            }
            guard let start else { needsFront("focus_unknown") }
            if let wanted, !CFEqual(wanted, start) { needsFront("focus_field") }
            ok = { focusedElement(app).map { CFEqual($0, start) } == true && focusedWindow(appEl).map { CFEqual($0, win) } == true }
        }
        behindGate = {
            watch()
            guard ok() else {
                releaseHeld()
                var out: [String: Any] = ["error": "Arkadaki uygulamada odak başka yere geçti; kalan tuşlar gönderilmedi.", "code": "FOCUS_MOVED"]
                if let p = typingProgress { out["typed"] = p.typed; out["total"] = p.total }
                emit(out)
                exit(1)
            }
        }
        checkStop()
    }
    func say(_ way: String, _ method: String, at p: CGPoint?) {
        done["way"] = way; done["method"] = method
        if let p, sane(p.x), sane(p.y) { done["x"] = whole(p.x); done["y"] = whole(p.y) }
        if inFront, let p { done["window"] = simulating ? window : ownWindow(of: pid, at: p)?.number ?? window }
    }
    func noWay(_ why: String) -> Never { needsFront(noEvents ? "no_effect" : why) }

    switch what {
    case "press", "click":
        var el: AXUIElement?, info: [String: Any] = [:], p: CGPoint?
        var menu = false, under: AXUIElement?
        if what == "press" {
            guard let path = args.first else { fail("Yol verilmedi.", code: "BAD_ARGS") }
            menu = path.hasPrefix("m")
            guard let app else { fail("press denenemez", code: "BAD_ARGS") }
            let e = resolve(path, app)
            if let expect, !expect.isEmpty, !labelOf(e).lowercased().contains(expect.lowercased()) {
                fail("Pencere değişmiş: \(path) artık \"\(expect)\" değil. Yeniden oku.", code: "STALE")
            }
            el = e; info = fetch(e); p = menu ? nil : center(e); under = e
        } else {
            guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: behind click <x> <y>", code: "BAD_ARGS") }
            let at = CGPoint(x: x, y: y)
            p = at
            aim(at)
            if let app {
                var found: AXUIElement?
                let appEl = AXUIElementCreateApplication(behindPid ?? app.processIdentifier)
                AXUIElementSetMessagingTimeout(appEl, 1.0)
                if AXUIElementCopyElementAtPosition(appEl, Float(x), Float(y), &found) == .success, let hit = found, inFront || isIn(hit, frame) {
                    under = hit
                    if let (e, a) = actionableAncestor(hit) { el = e; info = a }
                }
            }
        }
        if right {
            guard inFront else { needsFront("menu") }
            guard let under, openContextMenu(under) else { needsFront("right") }
            say("ax", "AXShowMenu", at: p)
            break
        }
        if let app, !inFront, el != nil, opensMenu(info, chromium: isChromium(app)) { needsFront("menu") }
        if let el, !noAx, let method = pressQuietly(el, info, double: double) { say("ax", method, at: p); break }
        guard !menu, !noEvents, let p else { noWay("no_press") }
        aim(p)
        guard frame.contains(p) else { needsFront("outside") }
        checkStop()
        inputActive = true
        clickBehind(p, window: window, double: double)
        inputActive = false
        say("event", "click", at: p)

    case "text":
        guard args.count >= 2 else { fail("Kullanım: behind text <yol|-> <metin>", code: "BAD_ARGS") }
        let value = args[1], replace = args[0] != "-"
        var el: AXUIElement?
        if let app {
            el = replace ? resolve(args[0], app) : focusedElement(app)
            if replace, let e = el { AXUIElementSetAttributeValue(e, "AXFocused" as CFString, kCFBooleanTrue); usleep(60000) }
            guard let e = el, isIn(e, frame) else { needsFront("no_field") }
        }
        // a line break is a key press (it may send a message), so such text goes as keys
        if let el, !noAx, replace || !value.contains("\n"), let method = writeQuietly(el, value, replace: replace) { say("ax", method, at: center(el)); break }
        guard !noEvents else { noWay("no_effect") }
        holdFocus(replace ? el : nil)
        if replace { sendKey("cmd+a") }
        if replace, value.isEmpty { sendKey("delete") } // an empty text clears the field
        let r = typeText(value, frontCheck: false)
        done["typed"] = r.typed
        say("event", "keys", at: el.flatMap(center))

    case "key":
        guard let combo = args.first else { fail("Tuş verilmedi.", code: "BAD_ARGS") }
        guard !noEvents else { noWay("no_effect") }
        holdFocus(focusPath.flatMap { path in app.map { resolve(path, $0) } })
        sendKey(combo)
        say("event", "keys", at: app.flatMap(focusedElement).flatMap(center))

    case "scroll":
        let at = (atText ?? "").split(separator: ",").compactMap { Double($0) }
        guard at.count == 2, let dy = Int32(args.first ?? "") else { fail("Kullanım: behind scroll <dy> [dx] --at x,y", code: "BAD_ARGS") }
        let dx = Int32(args.count > 1 ? args[1] : "") ?? 0, p = CGPoint(x: at[0], y: at[1])
        aim(p)
        if !noAx, app != nil {
            var found: AXUIElement?
            if AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(behindPid ?? pid), Float(p.x), Float(p.y), &found) == .success, let hit = found, inFront || isIn(hit, frame),
               let moved = scrollQuietly(hit, dy: Double(dy), dx: Double(dx)) {
                done["moved"] = moved
                say("ax", "AXScrollBar", at: p)
                break
            }
        }
        guard !noEvents else { noWay("no_effect") }
        guard frame.contains(p) else { needsFront("outside") }
        scrollBehind(dy, dx, at: p, window: window)
        say("event", "wheel", at: p)

    default:
        fail("Bilinmeyen: behind \(what)", code: "BAD_ARGS")
    }
    if simulating { done["simulated"] = true; done["posted"] = simulatedPosts; done["behind"] = simulatedBehind }
    emit(done)
}

// MARK: - Commands

let command = args.isEmpty ? "help" : args.removeFirst()
let pidOpt = option("--pid")
let appOpt = option("--app")
// (background mode) --no-pointer: the user's own pointer is never moved; what needs it answers NEEDS_POINTER.
// --return: they lent it, and it goes back afterwards.
let mayClick = ["press", "setvalue", "click", "scroll", "drag"].contains(command)
let noPointer = mayClick && flag("--no-pointer"), returnPointer = mayClick && flag("--return")
let pointerWas = returnPointer ? cursorPosition() : .zero

switch command {
case "trusted":
    let prompt = flag("--prompt")
    let opts = ["AXTrustedCheckOptionPrompt": prompt] as CFDictionary
    let trusted = AXIsProcessTrustedWithOptions(opts)
    var screen = CGPreflightScreenCaptureAccess()
    if prompt && !screen { screen = CGRequestScreenCaptureAccess() }
    emit(["trusted": trusted, "screenRecording": screen])

case "apps":
    let apps = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    emit(["apps": apps.map { ["name": $0.localizedName ?? "", "pid": $0.processIdentifier, "bundleId": $0.bundleIdentifier ?? "", "active": $0.isActive] }])

case "owner":
    // Dry: how a process at this path with this name is mapped (no running app needed); --pid: the real mapping.
    if let path = option("--path") {
        let name = option("--name") ?? (((path as NSString).lastPathComponent as NSString).deletingPathExtension)
        let policy = option("--policy") ?? "accessory"
        let outer = outerBundlePath(path)
        var out: [String: Any] = ["name": name, "helper": looksLikeHelper(name), "map": shouldMap(name: name, regular: policy == "regular", nested: outer != nil)]
        if let outer { out["outer"] = outer }
        emit(out)
    } else {
        let app = findApp(pid: pidOpt, name: appOpt)
        var out: [String: Any] = ["app": app.localizedName ?? "", "pid": app.processIdentifier, "path": app.bundleURL?.path ?? ""]
        if let owner = ownerApp(of: app) { out["owner"] = owner.localizedName ?? ""; out["ownerPid"] = owner.processIdentifier; out["ownerBundleId"] = owner.bundleIdentifier ?? "" }
        emit(out)
    }

case "shortcut":
    // Dry: the menu-shortcut text from given attribute values (tests); nothing is read.
    let char = option("--char"), mods = option("--mods").flatMap { Int($0) }, vkey = option("--vkey").flatMap { Int($0) }, glyph = option("--glyph").flatMap { Int($0) }
    if let keys = shortcutText(char: char, modifiers: mods, virtualKey: vkey, glyph: glyph) { emit(["shortcut": keys]) } else { emit(["shortcut": NSNull()]) }

case "menubar":
    let app = targetApp(pid: pidOpt, name: appOpt)
    var out: [String: Any] = ["app": app.localizedName ?? "", "pid": app.processIdentifier, "bundleId": app.bundleIdentifier ?? "", "menus": menuBarNames(app)]
    if let from = mappedFrom { out["helperPid"] = from.processIdentifier }
    emit(out)

case "frontmost":
    // --behind: for background mode; the app's version too, and a window id only when it is surely the focused window
    let strict = flag("--behind")
    let app = targetApp(pid: pidOpt, name: appOpt)
    var out = frontInfo(app)
    if strict {
        if !windowExact { out.removeValue(forKey: "windowId"); out.removeValue(forKey: "bounds") }
        out["version"] = versionOf(app)
        if isChromium(app) { out["chromium"] = true }
    }
    emit(out)

case "visible":
    // What is showing: the front app (and how many of its windows are on the screen) and the normal windows on the
    // screen, front to back. Only the window list: no picture, no accessibility walk.
    emit(visibleInfo())

case "ocr":
    // ocr [--app|--pid] [--window ID] [--scale S] [--fast]: the words visible in the app's front window, read from
    // a picture of it on this Mac (Vision), with boxes in global screen points. --image PNG: a file instead (boxes in
    // its pixels; nothing is captured). --make-fixture PNG: draws a test picture (Steam-like bar, Turkish letters).
    let fast = flag("--fast")
    let scaleOpt = Double(option("--scale") ?? "")
    let windowOpt = option("--window")
    let unlessHash = option("--unless-hash")
    if let fixture = option("--make-fixture") {
        emit(makeFixture(fixture))
    } else if let file = option("--image") {
        guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: file) as CFURL, nil), let image = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fail("Görüntü okunamadı: \(file)", code: "BAD_ARGS") }
        let t0 = Date()
        let items = recognizeText(image, fast: fast)
        emit(["image": ["w": image.width, "h": image.height], "ms": ["capture": 0, "recognize": Int(Date().timeIntervalSince(t0) * 1000)], "items": items, "languages": ocrLanguages(), "hash": imageHash(image)])
    } else {
        let app = targetApp(pid: pidOpt, name: appOpt)
        var info = frontInfo(app)
        if let w = windowOpt, let id = Int(w) { info["windowId"] = id }
        guard let windowId = info["windowId"] as? Int, let b = info["bounds"] as? [String: Any],
              let bx = (b["X"] as? NSNumber)?.doubleValue, let by = (b["Y"] as? NSNumber)?.doubleValue,
              let bw = (b["Width"] as? NSNumber)?.doubleValue, let bh = (b["Height"] as? NSNumber)?.doubleValue, bw > 0, bh > 0 else {
            fail("Önde okunacak bir pencere yok.", code: "NO_WINDOW")
        }
        let t0 = Date()
        let (image, problem) = captureWindow(CGWindowID(windowId), width: bw, height: bh, scale: scaleOpt)
        guard let image else { fail("Pencere yakalanamadı: \(problem ?? "?")", code: "CAPTURE") }
        let t1 = Date()
        let hash = imageHash(image)
        info["hash"] = hash
        if let unlessHash, unlessHash == hash {
            // the same picture as last time: no recognition (the caller keeps what it read then)
            info["unchanged"] = true
            info["ms"] = ["capture": Int(t1.timeIntervalSince(t0) * 1000), "recognize": 0]
            info["items"] = []
            emit(info)
            exit(0)
        }
        let raw = recognizeText(image, fast: fast)
        let t2 = Date()
        // image pixels → global screen points
        let kx = bw / Double(image.width), ky = bh / Double(image.height)
        func toScreen(_ r: [String: Any]) -> [String: Any] {
            var o = r
            o["x"] = Int((bx + (r["x"] as! Double) * kx).rounded()); o["y"] = Int((by + (r["y"] as! Double) * ky).rounded())
            o["w"] = Int(((r["w"] as! Double) * kx).rounded()); o["h"] = Int(((r["h"] as! Double) * ky).rounded())
            if let ws = r["words"] as? [[String: Any]] { o["words"] = ws.map(toScreen) }
            return o
        }
        let items: [[String: Any]] = raw.map(toScreen)
        info["image"] = ["w": image.width, "h": image.height]
        info["ms"] = ["capture": Int(t1.timeIntervalSince(t0) * 1000), "recognize": Int(t2.timeIntervalSince(t1) * 1000)]
        info["items"] = items
        emit(info)
    }

case "sig":
    // sig [--app|--pid] [--window ID] [--rect FX,FY,FW,FH] [--grid N] [--every MS --for MS]: a small grey picture of
    // an app's front window (or of one part of it: fractions of the window) as cells (hex, one byte each, rows top to
    // bottom) and a hash of them, for desktop_wait change: true. Captured in memory at a low size; nothing is written.
    // With --window the window is found by its id alone (no accessibility call). --every: one line per picture, every
    // MS, for at most --for MS (the caller stops reading and ends the process when it has what it waits for); the
    // window list is asked once, so a picture takes a few tens of ms instead of a new process each time.
    guard #available(macOS 14.0, *) else { fail("Bu macOS'ta ekran yakalama yok (macOS 14 gerekir).", code: "UNSUPPORTED") }
    _ = CGMainDisplayID() // ScreenCaptureKit needs the window server connection made first
    let t0 = Date()
    var wantId = Int(option("--window") ?? "")
    var head: [String: Any] = [:]
    if wantId == nil {
        let info = frontInfo(targetApp(pid: pidOpt, name: appOpt))
        guard let id = info["windowId"] as? Int else { fail("Önde okunacak bir pencere yok.", code: "NO_WINDOW") }
        wantId = id
        head = ["app": info["app"] ?? "", "pid": info["pid"] ?? 0, "window": info["window"] ?? ""]
    }
    let parts = (option("--rect") ?? "").split(separator: ",").compactMap { Double($0) }
    let frac = parts.count == 4 ? CGRect(x: max(0, min(1, parts[0])), y: max(0, min(1, parts[1])), width: max(0.001, min(1, parts[2])), height: max(0.001, min(1, parts[3]))) : CGRect(x: 0, y: 0, width: 1, height: 1)
    let grid = max(4, min(64, Int(option("--grid") ?? "") ?? 32))
    let every = Int(option("--every") ?? "")
    let total = Double(Int(option("--for") ?? "") ?? 60000) / 1000
    // --pause-file: Handry's confirmation dialog file (~/.jevis/confirming.json { pid, until }); while it is open no
    // picture is taken (a line { paused: true } instead), like the other desktop tools
    let pauseFile = option("--pause-file")
    func dialogOpen() -> Bool {
        guard let pauseFile, let data = FileManager.default.contents(atPath: pauseFile),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let until = (o["until"] as? NSNumber)?.doubleValue, until > Date().timeIntervalSince1970 * 1000 else { return false }
        guard let pid = (o["pid"] as? NSNumber)?.int32Value else { return true }
        return kill(pid, 0) == 0 || errno == EPERM
    }
    if dialogOpen() && every == nil { fail("Onay penceresi açıkken görüntü alınmıyor.", code: "WAIT_USER") }
    func findWindow() -> (SCWindow?, String?) {
        var found: SCWindow?
        var problem: String? = "zaman aşımı"
        let done = DispatchSemaphore(value: 0)
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
            defer { done.signal() }
            guard let content else { problem = error?.localizedDescription ?? "ekran içeriği alınamadı"; return }
            found = content.windows.first(where: { Int($0.windowID) == wantId! })
            problem = found == nil ? "pencere ekranda değil" : nil
        }
        _ = done.wait(timeout: .now() + 5)
        return (found, problem)
    }
    func signature(_ window: SCWindow) -> ([String: Any]?, String?) {
        let started = Date()
        let frame = window.frame
        let local = CGRect(x: frac.minX * frame.width, y: frac.minY * frame.height, width: frac.width * frame.width, height: frac.height * frame.height)
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let config = SCStreamConfiguration()
        // small: the longer side at most 256 pixels (a change of a few points still moves the average of its cells)
        let k = min(1, 256 / max(local.width, local.height, 1))
        config.sourceRect = local
        config.width = max(1, Int(local.width * k))
        config.height = max(1, Int(local.height * k))
        config.scalesToFit = true
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        let long = max(local.width, local.height, 1)
        let gw = max(2, Int((CGFloat(grid) * local.width / long).rounded()))
        let gh = max(2, Int((CGFloat(grid) * local.height / long).rounded()))
        var cells: [UInt8]?
        var problem: String? = "zaman aşımı"
        let done = DispatchSemaphore(value: 0)
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { img, error in
            defer { done.signal() }
            guard let img else { problem = error?.localizedDescription ?? "görüntü alınamadı"; return }
            var px = [UInt8](repeating: 0, count: gw * gh)
            px.withUnsafeMutableBytes { buf in
                guard let ctx = CGContext(data: buf.baseAddress, width: gw, height: gh, bitsPerComponent: 8, bytesPerRow: gw, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return }
                ctx.interpolationQuality = .medium // an average of each cell, not one sampled pixel
                ctx.draw(img, in: CGRect(x: 0, y: 0, width: gw, height: gh))
            }
            cells = px
            problem = nil
        }
        _ = done.wait(timeout: .now() + 5)
        guard let cells else { return (nil, problem) }
        var h: UInt64 = 0xcbf29ce484222325
        for p in cells { h = (h ^ UInt64(p >> 2)) &* 0x100000001b3 }
        var out = head
        out["windowId"] = wantId!
        out["bounds"] = ["X": frame.minX, "Y": frame.minY, "Width": frame.width, "Height": frame.height]
        out["gw"] = gw; out["gh"] = gh
        out["cells"] = cells.map { String(format: "%02x", $0) }.joined()
        out["hash"] = String(h, radix: 16)
        out["ms"] = Int(Date().timeIntervalSince(started) * 1000)
        return (out, nil)
    }
    let (first, missing) = findWindow()
    guard var window = first else { fail("Pencere yakalanamadı: \(missing ?? "?")", code: missing == "pencere ekranda değil" ? "NO_WINDOW" : "CAPTURE") }
    guard let every else {
        let (sig, problem) = signature(window)
        guard var sig else { fail("Pencere yakalanamadı: \(problem ?? "?")", code: "CAPTURE") }
        sig["ms"] = Int(Date().timeIntervalSince(t0) * 1000) // the whole call, the window list included
        emit(sig)
        exit(0)
    }
    signal(SIGPIPE, SIG_IGN)
    var lastList = Date()
    while Date().timeIntervalSince(t0) < total {
        let tick = Date()
        if dialogOpen() {
            emit(["paused": true])
            Thread.sleep(forTimeInterval: Double(max(every, 20)) / 1000)
            continue
        }
        // the window list again now and then: a window that moved or closed is seen
        if tick.timeIntervalSince(lastList) > 1.0 {
            let (again, problem) = findWindow()
            guard let again else { emit(["error": "Pencere yakalanamadı: \(problem ?? "?")", "code": problem == "pencere ekranda değil" ? "NO_WINDOW" : "CAPTURE"]); exit(0) }
            window = again
            lastList = Date()
        }
        let (sig, problem) = signature(window)
        if let sig { emit(sig) } else { emit(["error": "Pencere yakalanamadı: \(problem ?? "?")", "code": "CAPTURE"]); exit(0) }
        let rest = Double(max(every, 20)) / 1000 - Date().timeIntervalSince(tick)
        if rest > 0 { Thread.sleep(forTimeInterval: rest) }
    }
    exit(0)

case "frames":
    // frames --window ID [--rect FX,FY,FW,FH] [--max 512] [--photo-max 1600] [--every MS] [--for MS] [--pause-file F]
    // [--commands]: for the watcher's fast mode. A small JPEG of the window (or of that part of it) each time it
    // differs from the last one given, with its time and grey cells as `sig` gives them, one JSON line each;
    // { same } once a second while nothing changes, { paused } while Handry's confirmation dialog is open. All in
    // memory: nothing is written. The last 15 s stay here in a larger size (the whole window, long side ≤ photo-max):
    // "picture ID N MAX [rect]" on stdin (--commands) gives one of them, whole or a part. Ends when the window leaves
    // the screen, when stdin closes, when the parent process goes. --synthetic: drawn pictures, no capture (tests).
    runFrames()

case "tree":
    let menus = flag("--menus")
    let onlyMenus = flag("--only-menus")
    var noWait = flag("--no-wait")
    // "--no-wait-for 123:1734360000000,…": pids (with their start time) whose tree stayed empty after a full wait
    let emptyMarks = option("--no-wait-for") ?? ""
    let app = targetApp(pid: pidOpt, name: appOpt)
    if !noWait, !emptyMarks.isEmpty {
        let mine = "\(app.processIdentifier):\(startedMs(app.processIdentifier))"
        noWait = emptyMarks.split(separator: ",").contains { $0 == mine }
    }
    // Web-view apps list their whole library in a sidebar before the page itself.
    let maxItems = Int(option("--max") ?? "") ?? (isChromium(app) ? 900 : 400)
    let budget = Double(option("--budget") ?? "") ?? 2.5
    emit(readTree(app: app, menus: menus || onlyMenus, maxItems: maxItems, budget: budget, noWait: noWait || onlyMenus, window: !onlyMenus))

case "press":
    let expect = option("--expect")
    guard let path = args.first else { fail("Yol verilmedi.", code: "BAD_ARGS") }
    let app = targetApp(pid: pidOpt, name: appOpt)
    let el = resolve(path, app)
    if let expect, !expect.isEmpty, !labelOf(el).lowercased().contains(expect.lowercased()) {
        fail("Pencere değişmiş: \(path) artık \"\(expect)\" değil. Yeniden oku.", code: "STALE")
    }
    if AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
        emit(["ok": true, "method": "AXPress"])
    } else if noPointer {
        fail("Bu öğeye fare olmadan basılamıyor.", code: "NEEDS_POINTER")
    } else if let p = center(el) {
        // no accessibility press: a real click, only when nothing of another app covers the element
        if let problem = coverProblem(pid: app.processIdentifier, at: p) { fail(problem, code: "NOT_FRONT") }
        click(p)
        if returnPointer { giveBack(pointerWas, leftAt: p) }
        emit(["ok": true, "method": "click", "x": whole(p.x), "y": whole(p.y)])
    } else {
        fail("Öğeye basılamadı.", code: "PRESS_FAILED")
    }

case "focus":
    guard let path = args.first else { fail("Yol verilmedi.", code: "BAD_ARGS") }
    let el = resolve(path, targetApp(pid: pidOpt, name: appOpt))
    emit(["ok": AXUIElementSetAttributeValue(el, "AXFocused" as CFString, kCFBooleanTrue) == .success])

case "setvalue":
    guard args.count >= 2 else { fail("Kullanım: setvalue <yol> <metin>", code: "BAD_ARGS") }
    let el = resolve(args[0], targetApp(pid: pidOpt, name: appOpt))
    let value = args[1]
    AXUIElementSetAttributeValue(el, "AXFocused" as CFString, kCFBooleanTrue)
    var method = "AXValue"
    if AXUIElementSetAttributeValue(el, "AXValue" as CFString, value as CFString) != .success || text(attribute(el, "AXValue")) != value.trimmingCharacters(in: .whitespacesAndNewlines) {
        // The keyboard fallback types into the front app: it must be the target app.
        let target = targetApp(pid: pidOpt, name: appOpt)
        if NSWorkspace.shared.frontmostApplication?.processIdentifier != target.processIdentifier {
            target.activate(options: [])
            usleep(300000)
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier else {
            fail("\(target.localizedName ?? "Uygulama") öne getirilemedi; klavyeyle yazılmadı.", code: "NOT_FRONT")
        }
        // the field gets the keys only when the focus is in it: without the pointer that is looked at, not assumed
        let focused = { focusedElement(target).map { CFEqual($0, el) } == true }
        if noPointer {
            if !focused(), let p = center(el), let w = ownWindow(of: target.processIdentifier, at: p) {
                behindPid = w.owner
                clickBehind(p, window: w.number, double: false)
                behindPid = nil
                usleep(80000)
            }
            guard focused() else { fail("O alan fare olmadan odağa alınamadı.", code: "NEEDS_POINTER") }
        } else if let p = center(el) {
            click(p)
            if returnPointer { giveBack(pointerWas, leftAt: p) }
        }
        usleep(80000)
        sendKey("cmd+a")
        typeText(value)
        method = "keyboard"
    }
    emit(["ok": true, "method": method, "value": text(attribute(el, "AXValue")) ?? ""])

case "type":
    // type <text> [--no-front-check] [--dry-run | --simulate [--pace-ms N] [--fake-front FILE]]: the text goes to the app in
    // front; between chunks (whole characters, at most 16 UTF-16 units) the emergency stop and the front app are looked at.
    // --dry-run prints the chunks; --simulate runs the loop and posts nothing (tests).
    let dry = flag("--dry-run"), simulate = flag("--simulate"), noFrontCheck = flag("--no-front-check")
    let paceText = option("--pace-ms"), fakeFront = option("--fake-front"), forHandry = flag("--front-is-handry")
    guard let s = args.first else { fail("Metin verilmedi.", code: "BAD_ARGS") }
    if dry {
        let lines = s.components(separatedBy: "\n")
        let chunks = lines.map { textChunks($0) }
        emit(["ok": true, "dryRun": true, "lines": lines.count, "chars": s.count,
              "chunks": chunks.map { line in line.map { ["text": unitsText($0.units), "units": $0.units.count, "chars": $0.chars] as [String: Any] } },
              "maxUnits": chunks.flatMap { $0 }.map { $0.units.count }.max() ?? 0])
        break
    }
    if simulate {
        simulating = true
        simulatePace = paceText.flatMap { Double($0) }.map { UInt32(max(0, $0) * 1000) }
        fakeFrontFile = fakeFront
    }
    let result = typeText(s, frontCheck: !noFrontCheck, forHandry: forHandry)
    var out: [String: Any] = ["ok": true, "typed": result.typed]
    if simulate { out["simulated"] = true; out["chunks"] = result.chunks; out["posted"] = simulatedPosts; out["marked"] = simulatedMarked }
    emit(out)

case "key":
    guard let combo = args.first else { fail("Tuş verilmedi.", code: "BAD_ARGS") }
    if flag("--simulate") { simulating = true } // tests: the key goes through the same loop and is not posted
    sendKey(combo)
    emit(simulating ? ["ok": true, "simulated": true, "posted": simulatedPosts, "marked": simulatedMarked] as [String: Any] : ["ok": true] as [String: Any])

case "keyplan":
    // keyplan <combo> [--layout ID]: dry; which key code and flags the combo would press on the layout in use (or on
    // the layout with this id, installed or not: nothing is switched). keyplan --table: the unmodified character of every key.
    let layoutId = option("--layout")
    if flag("--table") {
        guard let layout = layoutId.flatMap(layoutNamed) ?? (layoutId == nil ? currentLayout() : nil) else { fail("Klavye düzeni bulunamadı: \(layoutId ?? "?")", code: "NO_LAYOUT") }
        emit(["layout": layout.id, "ascii": layout.ascii, "base": Dictionary(uniqueKeysWithValues: layout.table().map { (String($0.key), $0.value) })])
        break
    }
    guard let combo = args.first else { fail("Tuş verilmedi.", code: "BAD_ARGS") }
    // The first CGEvent of a process sets up the event system (~20 ms); a key press pays it anyway. "ms" is the
    // lookup after that (the layout, ~400 translations at most), "setupMs" the setup.
    let t00 = Date()
    _ = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 0, keyDown: true)
    let t0 = Date()
    let plan = planKey(combo, layoutId: layoutId)
    var out: [String: Any] = ["ok": true, "dryRun": true, "combo": combo, "code": Int(plan.code), "flags": Int(plan.flags.rawValue), "modifiers": flagNames(plan.flags), "via": plan.via]
    if let l = plan.layout { out["layout"] = l; out["layer"] = plan.layer }
    out["ms"] = (Date().timeIntervalSince(t0) * 1000 * 100).rounded() / 100
    out["setupMs"] = (t0.timeIntervalSince(t00) * 1000).rounded()
    emit(out)

case "cover":
    // cover <x> <y> [--pid N]: dry; who is on top at a screen point and, with --pid, whether a click there meant for that
    // app would be refused (another app's window covers it): the check `press` and `pressat` make before a real click.
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: cover <x> <y> [--pid N]", code: "BAD_ARGS") }
    let point = CGPoint(x: x, y: y)
    let top = topOwnerPid(at: point)
    var out: [String: Any] = ["ok": true, "dryRun": true, "frontPid": Int(frontOwnerPid() ?? 0), "topPid": Int(top), "topApp": NSRunningApplication(processIdentifier: top)?.localizedName ?? "", "ownerPid": Int(ownerOrSelf(top))]
    if let pidOpt, let pid = pid_t(pidOpt) {
        let problem = coverProblem(pid: pid, at: point)
        out["covered"] = problem != nil
        if let problem { out["message"] = problem }
    }
    emit(out)

case "axrecord":
    // axrecord --pid N --attr A: writes the record `ax-switched.json` takes when Handry switches an attribute on (tests; nothing is switched).
    guard let pidText = pidOpt, let pid = pid_t(pidText), let attr = option("--attr") else { fail("Kullanım: axrecord --pid N --attr A", code: "BAD_ARGS") }
    recordSwitch(pid: pid, started: startedMs(pid), bundleId: NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "", attribute: attr)
    emit(["ok": true, "file": switchedFilePath, "started": startedMs(pid)])

case "axrestore":
    // axrestore [--dry-run]: switches off what Handry switched on (`ax-switched.json`) in processes that are still the
    // same ones (pid and start time); the record is emptied. A process that is gone, or that took the switch away, is only dropped.
    let dry = flag("--dry-run")
    let entries = readSwitched()
    var restored = 0, gone = 0, failed = 0
    var detail: [[String: Any]] = []
    for e in entries {
        guard let pid = (e["pid"] as? NSNumber)?.int32Value, let attr = e["attribute"] as? String, let started = (e["started"] as? NSNumber)?.int64Value else { gone += 1; continue }
        let same = (kill(pid, 0) == 0 || errno == EPERM) && startedMs(pid) == started
        var row: [String: Any] = ["pid": Int(pid), "attribute": attr, "bundleId": e["bundleId"] as? String ?? "", "sameProcess": same]
        if !same { gone += 1; row["result"] = "gone" }
        else if dry { row["result"] = "would restore" }
        else if AXUIElementSetAttributeValue(AXUIElementCreateApplication(pid), attr as CFString, kCFBooleanFalse) == .success { restored += 1; row["result"] = "restored" }
        else { failed += 1; row["result"] = "failed" }
        detail.append(row)
    }
    if !dry { editSwitched { $0.removeAll() } }
    emit(["ok": true, "dryRun": dry, "recorded": entries.count, "restored": restored, "gone": gone, "failed": failed, "entries": detail])

case "click":
    // click <x> <y> [--pid N]: with --pid, only when that app is in front and
    // owns what is under the point (checked right before the click).
    let right = flag("--right"), double = flag("--double")
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: click <x> <y>", code: "BAD_ARGS") }
    if let pidOpt, let pid = pid_t(pidOpt) {
        let front = NSWorkspace.shared.frontmostApplication
        let owner = topOwnerPid(at: CGPoint(x: x, y: y))
        let mapped = { (p: pid_t) -> pid_t in NSRunningApplication(processIdentifier: p).flatMap(ownerApp(of:))?.processIdentifier ?? p }
        guard let front, front.processIdentifier == pid || mapped(front.processIdentifier) == pid, owner == pid || mapped(owner) == pid else {
            let under = NSRunningApplication(processIdentifier: owner)?.localizedName ?? "başka bir şey"
            fail("Tıklanmadı: o noktada artık hedef pencere yok (önde \(front?.localizedName ?? "?"), altında \(under)).", code: "NOT_FRONT")
        }
    }
    click(CGPoint(x: x, y: y), right: right, double: double)
    if returnPointer { giveBack(pointerWas, leftAt: CGPoint(x: x, y: y)) }
    emit(["ok": true])

case "glide":
    // glide <x> <y> [--trace]: only moves the pointer. --trace reports what the pointer really did.
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: glide <x> <y>", code: "BAD_ARGS") }
    if flag("--simulate") { simulating = true; simulatePace = option("--pace-ms").flatMap { Double($0) }.map { UInt32(max(0, $0) * 1000) } }
    let from = cursorPosition(), started = Date()
    glide(to: CGPoint(x: x, y: y))
    let final = cursorPosition()
    emit(["ok": true, "from": [from.x, from.y], "final": [final.x, final.y], "ms": Int(Date().timeIntervalSince(started) * 1000)])

case "cursor":
    let c = cursorPosition()
    emit(["ok": true, "x": c.x, "y": c.y])

case "scroll":
    // scroll <dy> [dx] [--at x,y]: with --at the pointer moves there first; the scroll goes to what is under it.
    let at = option("--at")?.split(separator: ",").compactMap { Double($0) }
    let dy = Int32(args.first ?? "") ?? -300
    let dx = Int32(args.count > 1 ? args[1] : "") ?? 0
    if flag("--simulate") { simulating = true } // tests: nothing is posted
    if let at, at.count == 2 {
        glide(to: CGPoint(x: at[0], y: at[1]))
        usleep(humanPace ? UInt32(randomIn(0.06, 0.16) * 1_000_000) : 60000)
    }
    // In steps like a real wheel: some apps drop one huge event.
    let steps = max(1, Int((max(abs(dy), abs(dx)) + 199) / 200))
    for _ in 0..<steps {
        checkStop() // the user touching the mouse ends a long scroll too
        if let e = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: dy / Int32(steps), wheel2: dx / Int32(steps), wheel3: 0) { post(e) }
        usleep(simulating ? 1000 : 16000)
    }
    if returnPointer, let at, at.count == 2 { giveBack(pointerWas, leftAt: CGPoint(x: at[0], y: at[1])) }
    emit(simulating ? ["ok": true, "simulated": true, "posted": simulatedPosts, "marked": simulatedMarked] as [String: Any] : ["ok": true] as [String: Any])

case "drag":
    // drag <x1> <y1> <x2> <y2> [--via x,y;x,y…] [--hold ms] [--pause ms] [--ms move-ms] [--mods alt,cmd,shift,ctrl]
    //      [--slow] [--pid N] [--dry-run]: left button, global points. With --pid, only when that app is in front and owns
    // what is under the start (checked right before). --dry-run prints the planned events and posts nothing.
    let dry = flag("--dry-run"), slow = flag("--slow")
    let viaText = option("--via"), holdText = option("--hold"), pauseText = option("--pause"), msText = option("--ms"), modsText = option("--mods")
    guard args.count >= 4, let x1 = Double(args[0]), let y1 = Double(args[1]), let x2 = Double(args[2]), let y2 = Double(args[3]) else {
        fail("Kullanım: drag <x1> <y1> <x2> <y2> [--via x,y;x,y] [--hold ms] [--pause ms] [--ms ms] [--mods alt,cmd,shift,ctrl] [--slow] [--dry-run]", code: "BAD_ARGS")
    }
    var via: [CGPoint] = []
    for part in (viaText ?? "").split(separator: ";") {
        let n = part.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard n.count == 2 else { fail("Ara nokta anlaşılmadı: \(part) (x,y olmalı).", code: "BAD_ARGS") }
        via.append(CGPoint(x: n[0], y: n[1]))
    }
    guard via.count <= 8 else { fail("En çok 8 ara nokta verilebilir (\(via.count) verildi).", code: "BAD_ARGS") }
    var mods: [String] = []
    for raw in (modsText ?? "").lowercased().split(separator: ",") {
        guard let m = DRAG_MOD_NAMES[raw.trimmingCharacters(in: .whitespaces)] else { fail("Bilinmeyen tuş: \(raw) (alt, cmd, shift, ctrl).", code: "BAD_ARGS") }
        if !mods.contains(m) { mods.append(m) }
    }
    let hold = min(2000, max(0, Double(holdText ?? "") ?? 120))
    let pause = min(3000, max(0, Double(pauseText ?? "") ?? 150))
    let moveMs = msText.flatMap { Double($0) }.map { min(10000, max(50, $0)) }
    let a = CGPoint(x: x1, y: y1), b = CGPoint(x: x2, y: y2)
    var plan = dragPlan(from: a, to: b, via: via, holdMs: hold, pauseMs: pause, moveMs: moveMs, mods: mods, slow: slow)
    plan["from"] = [x1, y1]; plan["to"] = [x2, y2]; plan["via"] = via.map { [Double($0.x), Double($0.y)] }; plan["modifiers"] = mods
    if dry {
        plan["ok"] = true; plan["dryRun"] = true
        emit(plan)
        break
    }
    // --simulate [--pace-ms N]: the events are run through the same loop (stop checks, held button and keys) and not posted
    if flag("--simulate") {
        simulating = true
        simulatePace = option("--pace-ms").flatMap { Double($0) }.map { UInt32(max(0, $0) * 1000) }
        runDrag(plan["events"] as? [[String: Any]] ?? [])
        if returnPointer { giveBack(pointerWas, leftAt: b) }
        plan.removeValue(forKey: "events")
        plan["ok"] = true; plan["simulated"] = true; plan["posted"] = simulatedPosts; plan["marked"] = simulatedMarked
        emit(plan)
        break
    }
    if let pidOpt, let pid = pid_t(pidOpt) {
        let front = NSWorkspace.shared.frontmostApplication
        var found: AXUIElement?
        var owner: pid_t = 0
        if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(x1), Float(y1), &found) == .success, let el = found { AXUIElementGetPid(el, &owner) }
        guard front?.processIdentifier == pid, owner == pid else {
            let under = NSRunningApplication(processIdentifier: owner)?.localizedName ?? "başka bir şey"
            fail("Sürüklenmedi: başlangıç noktasında artık hedef pencere yok (önde \(front?.localizedName ?? "?"), altında \(under)).", code: "NOT_FRONT")
        }
    }
    runDrag(plan["events"] as? [[String: Any]] ?? [])
    if returnPointer { giveBack(pointerWas, leftAt: b) }
    plan.removeValue(forKey: "events")
    plan["ok"] = true
    emit(plan)

case "record":
    // record <seconds> <out.wav>: 16 kHz mono 16-bit WAV, the format whisper.cpp reads.
    let seconds = Double(args.first ?? "") ?? 5
    let out = args.count > 1 ? args[1] : NSTemporaryDirectory() + "jevis-record.wav"
    if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
        var answered = false
        AVCaptureDevice.requestAccess(for: .audio) { _ in answered = true }
        let until = Date().addingTimeInterval(60)
        while !answered && Date() < until { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
    }
    guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else {
        fail("Mikrofon izni yok. Sistem Ayarları › Gizlilik ve Güvenlik › Mikrofon bölümünden Handry'yi çalıştıran uygulamaya izin ver.", code: "NO_PERMISSION")
    }
    let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
                                   AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false]
    guard let recorder = try? AVAudioRecorder(url: URL(fileURLWithPath: out), settings: settings), recorder.record(forDuration: seconds) else {
        fail("Kayıt başlatılamadı.", code: "MIC")
    }
    RunLoop.current.run(until: Date().addingTimeInterval(seconds + 0.3))
    recorder.stop()
    emit(["ok": true, "file": out, "seconds": seconds])

case "displays":
    // displays: the active displays (the main one first) with their UUIDs, to find them in com.apple.spaces.
    var count: UInt32 = 0
    CGGetActiveDisplayList(0, nil, &count)
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
    CGGetActiveDisplayList(count, &ids, &count)
    let mainId = CGMainDisplayID()
    let shown = ids.sorted { a, _ in a == mainId }.map { id -> [String: Any] in
        let uuid = CGDisplayCreateUUIDFromDisplayID(id)?.takeRetainedValue()
        let b = CGDisplayBounds(id) // global points, top-left origin: the same as the pointer's
        return ["id": Int(id), "uuid": uuid.map { CFUUIDCreateString(nil, $0) as String } ?? "", "main": id == mainId,
                "x": whole(b.origin.x), "y": whole(b.origin.y), "w": whole(b.width), "h": whole(b.height)]
    }
    emit(["ok": true, "displays": shown])

case "wallpapers":
    // wallpapers: the desktop picture each display shows now. The Dock names it "Wallpaper-<uuid>", the uuid of
    // the shown desktop (Space) in com.apple.spaces, so even two empty desktops tell apart. Names need Screen Recording.
    let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
    let shown = info.compactMap { w -> [String: Any]? in
        guard let name = w[kCGWindowName as String] as? String, name.hasPrefix("Wallpaper-") else { return nil }
        let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
        return ["uuid": String(name.dropFirst("Wallpaper-".count)), "x": (b["X"] as? NSNumber)?.intValue ?? 0, "y": (b["Y"] as? NSNumber)?.intValue ?? 0]
    }
    emit(["ok": true, "wallpapers": shown])

case "allwindows":
    // allwindows [--pid P]: normal windows on every desktop (Space), not only the current one
    // (the accessibility tree only shows the current desktop). Titles need Screen Recording.
    let info = (CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
    let wantedPid = pidOpt.flatMap { Int($0) }
    let found = info.compactMap { w -> [String: Any]? in
        guard (w[kCGWindowLayer as String] as? Int) == 0 else { return nil }
        let owner = w[kCGWindowOwnerPID as String] as? Int ?? 0
        if let wantedPid, owner != wantedPid { return nil }
        let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
        let width = (b["Width"] as? NSNumber)?.intValue ?? 0
        let height = (b["Height"] as? NSNumber)?.intValue ?? 0
        guard width >= 120, height >= 80 else { return nil }
        return ["id": w[kCGWindowNumber as String] as? Int ?? 0, "pid": owner, "app": w[kCGWindowOwnerName as String] as? String ?? "", "title": w[kCGWindowName as String] as? String ?? "",
                "onScreen": (w[kCGWindowIsOnscreen as String] as? Bool) ?? false, "w": width, "h": height,
                "x": (b["X"] as? NSNumber)?.intValue ?? 0, "y": (b["Y"] as? NSNumber)?.intValue ?? 0]
    }
    emit(["ok": true, "windows": found])

case "windows":
    let app = targetApp(pid: pidOpt, name: appOpt)
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attribute(appEl, "AXWindows") as? [AXUIElement]) ?? []
    let focused = attribute(appEl, "AXFocusedWindow")
    emit(["app": app.localizedName ?? "", "pid": app.processIdentifier, "windows": windows.enumerated().map { i, w -> [String: Any] in
        let a = fetch(w)
        let pos = a["AXPosition"] as? CGPoint ?? .zero
        let size = a["AXSize"] as? CGSize ?? .zero
        return ["index": i, "title": text(a["AXTitle"]) ?? "", "focused": focused.map { CFEqual($0, w) } ?? false,
                "minimized": (attribute(w, "AXMinimized") as? Bool) ?? false,
                "x": whole(pos.x), "y": whole(pos.y), "w": whole(size.width), "h": whole(size.height)]
    }])

case "setframe":
    // setframe <x> <y> <w> <h> [--title T]: moves and resizes one window of the app (the first, or the first whose
    // title contains T). Uses the accessibility API directly: AppleScript's "set position" fails on many windows.
    let baslik = option("--title")
    guard args.count >= 4, let fx = Double(args[0]), let fy = Double(args[1]), let fw = Double(args[2]), let fh = Double(args[3]) else { fail("Kullanım: setframe <x> <y> <w> <h>", code: "BAD_ARGS") }
    let app = targetApp(pid: pidOpt, name: appOpt)
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attribute(appEl, "AXWindows") as? [AXUIElement]) ?? []
    guard let win = windows.first(where: { baslik == nil || (text(attribute($0, "AXTitle")) ?? "").localizedCaseInsensitiveContains(baslik!) }) else { fail("Böyle bir pencere yok.", code: "NOT_FOUND") }
    AXUIElementSetAttributeValue(win, "AXMinimized" as CFString, kCFBooleanFalse)
    var konum = CGPoint(x: fx, y: fy)
    var boyut = CGSize(width: fw, height: fh)
    // boyut, konum, boyut: bazı uygulamalar boyutu eski konumdaki ekrana göre kısıyor
    AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &boyut)!)
    let yer = AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &konum)!)
    // sabit boyutlu pencereler (Hesap Makinesi gibi) sadece taşınır; boyut hatası yok sayılır
    AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &boyut)!)
    if yer != .success { fail("Pencere yerleştirilemedi (kod \(yer.rawValue)). Pencere tam ekranda ya da yerleştirmeye kapalı olabilir.", code: "NOT_SETTABLE") }
    let son = fetch(win)
    let p2 = son["AXPosition"] as? CGPoint ?? .zero
    let s2 = son["AXSize"] as? CGSize ?? .zero
    emit(["ok": true, "title": text(son["AXTitle"]) ?? "", "x": whole(p2.x), "y": whole(p2.y), "w": whole(s2.width), "h": whole(s2.height)])

case "minimize":
    // minimize [--title T]: sends one window of the app (the first, or the first whose title contains T) to the Dock.
    let baslik = option("--title")
    let app = targetApp(pid: pidOpt, name: appOpt)
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attribute(appEl, "AXWindows") as? [AXUIElement]) ?? []
    guard let win = windows.first(where: { baslik == nil || (text(attribute($0, "AXTitle")) ?? "").localizedCaseInsensitiveContains(baslik!) }) else { fail("Böyle bir pencere yok.", code: "NOT_FOUND") }
    let sonuc = AXUIElementSetAttributeValue(win, "AXMinimized" as CFString, kCFBooleanTrue)
    if sonuc != .success { fail("Pencere küçültülemedi (kod \(sonuc.rawValue)).", code: "NOT_SETTABLE") }
    emit(["ok": true, "title": text(attribute(win, "AXTitle")) ?? ""])

case "raise":
    // raise <index>: brings one window of the app to the front.
    let app = targetApp(pid: pidOpt, name: appOpt)
    let appEl = AXUIElementCreateApplication(app.processIdentifier)
    let windows = (attribute(appEl, "AXWindows") as? [AXUIElement]) ?? []
    guard let i = Int(args.first ?? ""), i >= 0, i < windows.count else { fail("Böyle bir pencere yok.", code: "NOT_FOUND") }
    let w = windows[i]
    AXUIElementSetAttributeValue(w, "AXMinimized" as CFString, kCFBooleanFalse)
    AXUIElementPerformAction(w, kAXRaiseAction as CFString)
    AXUIElementSetAttributeValue(w, "AXMain" as CFString, kCFBooleanTrue)
    // on another display "main" isn't enough for the keyboard: the window takes focus too
    AXUIElementSetAttributeValue(w, "AXFocused" as CFString, kCFBooleanTrue)
    AXUIElementSetAttributeValue(appEl, "AXFrontmost" as CFString, kCFBooleanTrue)
    // not .activateAllWindows: that brings every window of the app up and the last one takes focus back
    app.activate(options: [])
    AXUIElementPerformAction(w, kAXRaiseAction as CFString)
    emit(["ok": true, "title": text(attribute(w, "AXTitle")) ?? ""])

case "hit":
    // hit <x> <y>: what is under a screen point (points), for checking a click.
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: hit <x> <y>", code: "BAD_ARGS") }
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(x), Float(y), &found) == .success, var el = found else {
        emit(["found": false]); break
    }
    // A text inside a button names the button: climb to the control.
    var candidate: AXUIElement? = el
    for _ in 0..<5 {
        guard let c = candidate else { break }
        if ACTIONABLE.contains(attribute(c, "AXRole") as? String ?? "") { el = c; break }
        candidate = attribute(c, "AXParent").map { $0 as! AXUIElement }
    }
    var pid: pid_t = 0
    AXUIElementGetPid(el, &pid)
    emit(["found": true, "role": String((attribute(el, "AXRole") as? String ?? "").dropFirst(2)), "name": cut(labelOf(el), 80),
          "pid": pid, "app": NSRunningApplication(processIdentifier: pid)?.localizedName ?? ""])

case "automation":
    // automation <bundleId>: may the app running Handry send that app Apple
    // Events? Only looks; never shows the permission question.
    guard let bundle = args.first else { fail("Kullanım: automation <bundleId>", code: "BAD_ARGS") }
    var target = AEAddressDesc()
    let bytes = Array(bundle.utf8)
    AECreateDesc(DescType(typeApplicationBundleID), bytes, bytes.count, &target)
    let status = AEDeterminePermissionToAutomateTarget(&target, AEEventClass(typeWildCard), AEEventID(typeWildCard), false)
    AEDisposeDesc(&target)
    let states: [OSStatus: String] = [noErr: "granted", -1743: "denied", -1744: "ask", -600: "not_running"]
    emit(["bundleId": bundle, "state": states[status] ?? "unknown", "status": Int(status)])

case "focused":
    // Which app has the keyboard focus (a non-activating panel can have it
    // while another app is "in front"). --pid N: that app's own focused element and window, in front or not.
    if let pidText = pidOpt, let pid = pid_t(pidText) {
        let app = targetApp(pid: String(pid), name: nil)
        guard let el = focusedElement(app) else { emit(["found": false]); break }
        let a = fetch(el)
        emit(["found": true, "pid": pid, "app": app.localizedName ?? "", "role": String((a["AXRole"] as? String ?? "").dropFirst(2)),
              "name": cut([text(a["AXTitle"]), text(a["AXDescription"]), text(a["AXPlaceholderValue"])].compactMap { $0 }.joined(separator: " "), 80)])
        break
    }
    guard let raw = attribute(AXUIElementCreateSystemWide(), "AXFocusedUIElement") else { emit(["found": false]); break }
    let el = raw as! AXUIElement
    var owner: pid_t = 0
    AXUIElementGetPid(el, &owner)
    emit(["found": true, "pid": owner, "app": NSRunningApplication(processIdentifier: owner)?.localizedName ?? "",
          "role": String((attribute(el, "AXRole") as? String ?? "").dropFirst(2))])

case "screen":
    // The main display in points (the unit clicks use) and its pixel scale.
    let frame = NSScreen.screens.first?.frame ?? .zero
    emit(["x": whole(frame.origin.x), "y": whole(frame.origin.y), "w": whole(frame.width), "h": whole(frame.height),
          "scale": NSScreen.screens.first?.backingScaleFactor ?? 1])

case "activate":
    let app = targetApp(pid: pidOpt, name: appOpt)
    emit(["ok": app.activate(options: [.activateAllWindows]), "app": app.localizedName ?? ""])

case "under":
    // under <x> <y> [--skip NAME]: the window under a screen point (global points, top-left), the front one first;
    // windows of the app named NAME (Handry's own layers) are skipped. Titles need Screen Recording.
    let skip = option("--skip")
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: under <x> <y> [--skip NAME]", code: "BAD_ARGS") }
    emit(windowUnder(CGPoint(x: x, y: y), skip: skip) ?? ["found": false])

case "hitin":
    // hitin <x> <y> --pid N: the control of app N at a screen point, asked of that app only, so a layer of
    // another app on top (Handry's pen) doesn't get in the way. A text inside a button names the button.
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]), let pidText = pidOpt, let pid = pid_t(pidText) else {
        fail("Kullanım: hitin <x> <y> --pid N", code: "BAD_ARGS")
    }
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateApplication(pid), Float(x), Float(y), &found) == .success, var el = found else {
        emit(["found": false]); break
    }
    var candidate: AXUIElement? = el
    for _ in 0..<5 {
        guard let c = candidate else { break }
        if ACTIONABLE.contains(attribute(c, "AXRole") as? String ?? "") { el = c; break }
        candidate = attribute(c, "AXParent").map { $0 as! AXUIElement }
    }
    let a = fetch(el)
    let pos = a["AXPosition"] as? CGPoint, size = a["AXSize"] as? CGSize
    var out: [String: Any] = ["found": true, "role": String((a["AXRole"] as? String ?? "").dropFirst(2)), "name": cut(labelOf(el), 80)]
    if let sub = a["AXSubrole"] as? String { out["subrole"] = String(sub.dropFirst(2)) }
    if let v = text(a["AXValue"]) { out["value"] = cut(v, 80) }
    if let help = text(a["AXHelp"]) { out["help"] = cut(help, 120) }
    if let pos, let size { out["frame"] = ["x": whole(pos.x), "y": whole(pos.y), "w": whole(size.width), "h": whole(size.height)] }
    emit(out)

case "capture":
    // capture <x> <y> <w> <h> --out FILE [--without NAME]: a PNG of that part of the screen (global points, one
    // display) at the display's pixels; --without leaves out the windows of the app named NAME, so what is under
    // Handry's own layers can be seen. Needs Screen Recording and macOS 14.
    let out = option("--out")
    let without = option("--without")
    guard args.count >= 4, let out, let x = Double(args[0]), let y = Double(args[1]), let w = Double(args[2]), let h = Double(args[3]), w > 0, h > 0 else {
        fail("Kullanım: capture <x> <y> <w> <h> --out FILE [--without NAME]", code: "BAD_ARGS")
    }
    guard #available(macOS 14.0, *) else { fail("Bu macOS'ta ekran yakalama yok (macOS 14 gerekir).", code: "UNSUPPORTED") }
    var problem: String? = "zaman aşımı"
    var size = CGSize.zero
    let done = DispatchSemaphore(value: 0)
    SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, error in
        guard let content else { problem = error?.localizedDescription ?? "ekran içeriği alınamadı"; done.signal(); return }
        let rect = CGRect(x: x, y: y, width: w, height: h)
        guard let display = content.displays.first(where: { $0.frame.contains(CGPoint(x: rect.midX, y: rect.midY)) }) ?? content.displays.first else {
            problem = "ekran bulunamadı"; done.signal(); return
        }
        let left = content.applications.filter { $0.applicationName == without }
        let filter = SCContentFilter(display: display, excludingApplications: left, exceptingWindows: [])
        let config = SCStreamConfiguration()
        let local = rect.intersection(display.frame).offsetBy(dx: -display.frame.minX, dy: -display.frame.minY)
        let scale = CGFloat(filter.pointPixelScale)
        config.sourceRect = local
        config.width = max(1, Int(local.width * scale))
        config.height = max(1, Int(local.height * scale))
        config.showsCursor = false
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { image, error in
            defer { done.signal() }
            guard let image else { problem = error?.localizedDescription ?? "görüntü alınamadı"; return }
            guard let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: out) as CFURL, "public.png" as CFString, 1, nil) else { problem = "dosya yazılamadı"; return }
            CGImageDestinationAddImage(dest, image, nil)
            problem = CGImageDestinationFinalize(dest) ? nil : "dosya yazılamadı"
            size = CGSize(width: image.width, height: image.height)
        }
    }
    _ = done.wait(timeout: .now() + 10)
    if let problem { fail("Ekran yakalanamadı: \(problem)", code: "CAPTURE") }
    emit(["ok": true, "file": out, "w": Int(size.width), "h": Int(size.height)])

case "near":
    // near <x> <y> [--radius R] [--skip NAME] [--budget S]: what is around a screen point, for the eyes (Beam): the
    // window under it (NAME's windows skipped), the topmost window there (any app), what is exactly at the point and
    // the clickable controls within R points. The app's tree is never walked: points around it are hit-tested,
    // nearest first (points inside a control or a plain text already found are skipped), then the neighbours of what
    // was found (the rest of a keypad, a toolbar), all within about S seconds. Each question to the app waits at most
    // 0.2 s, and one that times out ends the search ("timedOut"), so an app that doesn't answer can't hold it.
    // --pid N: ask that app, whatever window is on top there (tests, with the app in the background).
    let skip = option("--skip")
    let radius = CGFloat(Double(option("--radius") ?? "") ?? 120)
    let budget = Double(option("--budget") ?? "") ?? 0.35
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]) else { fail("Kullanım: near <x> <y> [--radius R] [--skip NAME] [--budget S]", code: "BAD_ARGS") }
    let started = Date()
    let point = CGPoint(x: x, y: y)
    var out: [String: Any] = ["x": whole(point.x), "y": whole(point.y), "radius": whole(radius), "trusted": AXIsProcessTrusted()]
    if let top = windowOnTop(point) { out["top"] = top }
    let forced = pidOpt.flatMap { pid_t($0) }
    guard let win = forced.map({ windowOf(pid: $0, at: point) }) ?? windowUnder(point, skip: skip), let pidInt = win["pid"] as? Int, pidInt > 0 else {
        out["found"] = false
        emit(out)
        break
    }
    out["found"] = true
    out["window"] = win
    let pid = pid_t(pidInt)
    let layer = win["layer"] as? Int ?? 0
    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.2)
    // an ordinary window: ask its app only (a layer on top doesn't get in the way); the menu bar, the Dock: the system
    let root: AXUIElement = layer == 0 ? AXUIElementCreateApplication(pid) : AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(root, 0.2)
    if layer == 0, let app = NSRunningApplication(processIdentifier: pid), isChromium(app) { openAccess(app) }
    let ownPids = Set(NSWorkspace.shared.runningApplications.filter { skip != nil && $0.localizedName == skip }.map { $0.processIdentifier })
    var controls: [(el: AXUIElement, rect: CGRect, item: [String: Any])] = []
    var plain: [CGRect] = [] // texts, pictures: nothing to press inside them
    var timedOut = false
    var probes = 0
    let deadline = started.addingTimeInterval(budget)

    func known(_ el: AXUIElement) -> Bool { controls.contains { CFEqual($0.el, el) } }
    func add(_ el: AXUIElement, _ a: [String: Any]) {
        guard !known(el), let pos = a["AXPosition"] as? CGPoint, let size = a["AXSize"] as? CGSize, size.width > 1, size.height > 1 else { return }
        let rect = CGRect(origin: pos, size: size)
        let d = distance(point, rect)
        guard d <= radius else { return }
        var item = describeControl(a, label: labelFrom(a))
        item["d"] = whole(d)
        controls.append((el, rect, item))
    }
    func hit(_ p: CGPoint) -> AXUIElement? {
        var found: AXUIElement?
        let err = AXUIElementCopyElementAtPosition(root, Float(p.x), Float(p.y), &found)
        if err == .cannotComplete { timedOut = true }
        guard err == .success, let el = found else { return nil }
        if layer != 0 { var owner: pid_t = 0; AXUIElementGetPid(el, &owner); if ownPids.contains(owner) { return nil } }
        return el
    }
    /// One point: the control there (climbing from a text inside it), or the plain thing there remembered.
    func look(_ p: CGPoint, exact: Bool) {
        guard let el = hit(p) else { return }
        var candidate: AXUIElement? = el
        var first: [String: Any]?
        for _ in 0..<5 {
            guard let c = candidate else { break }
            let a = fetch(c)
            if a.isEmpty { if first == nil { timedOut = timedOut || exact }; break }
            if first == nil { first = a }
            if ACTIONABLE.contains(a["AXRole"] as? String ?? "") {
                add(c, a)
                if exact, var u = first.map({ describeControl($0, label: labelFrom($0)) }) { u["control"] = describeControl(a, label: labelFrom(a)); out["under"] = u }
                return
            }
            candidate = attribute(c, "AXParent").map { $0 as! AXUIElement }
        }
        guard let a = first else { return }
        if exact { out["under"] = describeControl(a, label: labelFrom(a)) }
        if (a["AXChildren"] as? [AXUIElement])?.isEmpty ?? true, let pos = a["AXPosition"] as? CGPoint, let size = a["AXSize"] as? CGSize, size.width * size.height < 60000 {
            plain.append(CGRect(origin: pos, size: size))
        }
    }
    look(point, exact: true)
    // rings of points around it, nearest first, every other ring turned half a step
    let rings: [(CGFloat, Int)] = [(0.12, 6), (0.25, 8), (0.4, 12), (0.57, 16), (0.77, 20), (1.0, 24)]
    probing: for (ring, (k, n)) in rings.enumerated() {
        for i in 0..<n {
            if timedOut || Date() > deadline { break probing }
            let angle = (Double(i) + (ring % 2 == 1 ? 0.5 : 0)) / Double(n) * 2 * Double.pi
            let p = CGPoint(x: point.x + radius * k * CGFloat(cos(angle)), y: point.y + radius * k * CGFloat(sin(angle)))
            if controls.contains(where: { $0.rect.contains(p) && $0.rect.width * $0.rect.height < 20000 }) || plain.contains(where: { $0.contains(p) }) { continue }
            probes += 1
            look(p, exact: false)
        }
    }
    // the neighbours of the nearest ones: the rest of their group (keys of a keypad, buttons of a toolbar)
    var groups: [AXUIElement] = []
    let nearest = controls.sorted { distance(point, $0.rect) < distance(point, $1.rect) }.prefix(4).map { $0.el }
    neighbours: for el in nearest {
        if timedOut || Date() > deadline.addingTimeInterval(0.15) { break }
        guard let raw = attribute(el, "AXParent") else { continue }
        let parent = raw as! AXUIElement
        if groups.contains(where: { CFEqual($0, parent) }) { continue }
        groups.append(parent)
        for kid in ((attribute(parent, "AXChildren") as? [AXUIElement]) ?? []).prefix(80) where !known(kid) {
            if Date() > deadline.addingTimeInterval(0.15) { break neighbours }
            let a = fetch(kid)
            if ACTIONABLE.contains(a["AXRole"] as? String ?? "") { add(kid, a) }
        }
    }
    out["controls"] = controls.sorted { distance(point, $0.rect) < distance(point, $1.rect) }.prefix(40).map { $0.item }
    out["probes"] = probes
    out["timedOut"] = timedOut
    out["ms"] = Int(Date().timeIntervalSince(started) * 1000)
    emit(out)

case "pressat":
    // pressat <x> <y> --pid N [--expect TEXT] [--press-only]: presses the control of app N at a screen point: its
    // accessibility press (needs neither the pointer nor the window in front), or a click at its middle when it has
    // none and nothing of another app covers it (not with --press-only). --expect: words of its label, checked first
    // (the screen may have changed since it was seen).
    let expect = option("--expect")
    let pressOnly = flag("--press-only")
    guard args.count >= 2, let x = Double(args[0]), let y = Double(args[1]), let pidText = pidOpt, let pid = pid_t(pidText) else {
        fail("Kullanım: pressat <x> <y> --pid N [--expect TEXT] [--press-only]", code: "BAD_ARGS")
    }
    let appEl = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(appEl, 1.0)
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(appEl, Float(x), Float(y), &found) == .success, let hitEl = found, let (el, a) = actionableAncestor(hitEl) else {
        fail("O noktada basılacak bir şey yok (ekran değişmiş olabilir).", code: "STALE")
    }
    let label = labelFrom(a)
    if let expect, !expect.isEmpty {
        let wanted = expect.lowercased()
        guard labelOf(el).lowercased().contains(wanted) || label.lowercased().contains(wanted) else {
            fail("Ekran değişmiş: o noktada artık \"\(expect)\" yok (\(cut(label, 60))).", code: "STALE")
        }
    }
    let info = describeControl(a, label: label)
    if AXUIElementPerformAction(el, kAXPressAction as CFString) == .success {
        emit(["ok": true, "method": "AXPress", "control": info])
        break
    }
    if pressOnly { fail("Bu öğeye erişilebilirlikle basılamıyor.", code: "PRESS_FAILED") }
    guard let middle = center(el) else { fail("Öğeye basılamadı.", code: "PRESS_FAILED") }
    if let problem = coverProblem(pid: pid, at: middle) { fail(problem, code: "NOT_FRONT") }
    click(middle)
    emit(["ok": true, "method": "click", "x": whole(middle.x), "y": whole(middle.y), "control": info])

case "behind":
    runBehind()

default:
    emit(["commands": ["trusted", "apps", "frontmost", "visible", "tree", "press", "focus", "setvalue", "type", "key", "keyplan", "click", "drag", "scroll", "behind", "activate", "axrestore"]])
}
