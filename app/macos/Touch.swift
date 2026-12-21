// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Ben dokununca dur" / "Stop when I touch it": while Handry is really using the mouse or the keyboard and the USER
// touches the real mouse or keyboard, Handry stops at once instead of fighting the user. This file is the app's half:
// it tells the user's own input from Handry's and writes `~/.jevis/yield.json` { at (ms), kind: "mouse" | "key" }.
// The helper (hands/ax-helper/main.swift) reads that file between steps and ends typing / dragging / gliding midway
// (reason "user"); core/yield.js makes the tool answers and holds the next model input back until the user is still.
//
// Telling them apart: every event the helper posts carries HANDRY_EVENT_MARK in eventSourceUserData. The global
// NSEvent monitors below see events going to other apps (never Handry's own windows); the mark is read from the
// event's CGEvent. No event tap, no new permission: the app already has Accessibility (and Overlay.swift already
// watches key presses globally). Only preflights are used, nothing here can ask for a permission; without
// Accessibility the feature is quietly off and `yield-status.json` says so (the doctor shows it).
//
// Listening only happens while Handry is using input: `~/.jevis/input.json` { at, until, kind } is written by
// hands/desktop.js before each input command, `until` covering the action plus a short gap between a job's tool
// calls. The monitors exist only while that is fresh; while idle only that small file is looked at, 5 times a second.
//
// What counts as a touch (TouchDetector): a real click, a scroll, more than 12 px of mouse movement within 300 ms,
// any key press except a lone modifier (not delivered at all), ⌥Esc (the emergency stop) and Handry's own hotkeys
// (⌥Space, ⌥⇧Space, ⌥⇧P). Our own events (marked) never count; moves and scrolls without a mark within 150 ms of one
// of ours are taken for their echoes. Clicks and key presses are never echoes of ours (every key and button we post is
// marked), so they count even right after our own event: the user typing over Handry's typing must be seen.
// Handry's own windows, the confirmation card (a separate process: ~/.jevis/confirming.json) and the moments right
// after it closes are never counted. Nothing that was typed or clicked is looked at or kept: only "touched", the kind
// and the time.
// Fail-safe: nothing counts until one of Handry's own events was seen WITH its mark (`armed`). If a Mac doesn't let us
// read the mark, the feature simply never starts, instead of taking Handry's own typing for the user and stopping it.
import AppKit
import ApplicationServices

/// Set on every event the helper posts (eventSourceUserData): "HANDRY" + 1. hands/ax-helper/main.swift has the same number.
let HANDRY_EVENT_MARK: Int64 = 0x4841_4E44_5259_0001

// MARK: - What an event is (no AppKit objects: made-up events drive the tests)

struct TouchEvent {
    enum Kind { case move, click, scroll, key }
    var kind: Kind
    var at: Double                // seconds
    var dx = 0.0, dy = 0.0        // mouse movement since the last event (points)
    var keyCode: UInt16 = 0
    var option = false, shift = false, command = false, control = false
    var mark: Int64 = 0           // eventSourceUserData
    var own = false               // going to Handry's own windows, or Handry is the active app
}

extension TouchEvent {
    /// From a real NSEvent (a global monitor's). The mark is read from the underlying CGEvent.
    init?(_ ns: NSEvent, at: Double, own: Bool) {
        switch ns.type {
        case .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged:
            self.init(kind: .move, at: at, dx: Double(ns.deltaX), dy: Double(ns.deltaY))
        case .leftMouseDown, .rightMouseDown, .otherMouseDown:
            self.init(kind: .click, at: at)
        case .scrollWheel:
            self.init(kind: .scroll, at: at)
        case .keyDown:
            let f = ns.modifierFlags
            self.init(kind: .key, at: at, keyCode: ns.keyCode, option: f.contains(.option), shift: f.contains(.shift), command: f.contains(.command), control: f.contains(.control))
        default:
            return nil
        }
        mark = ns.cgEvent?.getIntegerValueField(.eventSourceUserData) ?? 0
        self.own = own
    }
}

// MARK: - The detector

final class TouchDetector {
    static let grace = 0.15       // unmarked moves and scrolls this soon after one of ours are its echoes
    static let moveWindow = 0.3   // movement is added up over this long …
    static let moveLimit = 12.0   // … and counts as a touch above this many points

    private var lastOwn = -1000.0
    private var moves: [(t: Double, d: Double)] = []
    /// Nothing counts before this time (seconds): the confirmation card's own clicks and the moments after.
    var ignoreUntil = 0.0

    /// Handry's own hotkeys (Handry.swift › registerHotKeys): ⌥Space and ⌥⇧Space, ⌥Esc (the emergency stop), ⌥⇧P.
    static func isHandryHotkey(_ e: TouchEvent) -> Bool {
        guard e.option, !e.command, !e.control else { return false }
        switch e.keyCode {
        case 49: return true          // space: ⌥Space, ⌥⇧Space
        case 53: return true          // escape: ⌥Esc (with anything)
        case 35: return e.shift       // p: ⌥⇧P
        default: return false
        }
    }

    /// "mouse", "key" or nil: does this event show that the user touched the mouse or the keyboard?
    func feed(_ e: TouchEvent) -> String? {
        if e.mark == HANDRY_EVENT_MARK { lastOwn = e.at; return nil }
        if e.own || e.at < ignoreUntil { return nil }
        switch e.kind {
        case .key:
            return TouchDetector.isHandryHotkey(e) ? nil : "key"
        case .click:
            return "mouse"
        case .scroll:
            return e.at - lastOwn < Self.grace ? nil : "mouse"
        case .move:
            if e.at - lastOwn < Self.grace { moves.removeAll(); return nil }
            moves.append((e.at, hypot(e.dx, e.dy)))
            moves.removeAll { e.at - $0.t > Self.moveWindow }
            return moves.reduce(0) { $0 + $1.d } > Self.moveLimit ? "mouse" : nil
        }
    }

    func reset() { moves.removeAll() }
}

// MARK: - The app's side

final class UserTouch {
    let dir: String
    var clock: () -> Double = { Date().timeIntervalSince1970 }
    let detector = TouchDetector()

    private var monitors: [Any] = []
    private var timer: Timer?
    private(set) var watching = false
    private var statusKey = ""
    private var pendingKind: String?
    private var pendingAt = 0.0
    private var lastWrite = 0.0
    private(set) var writes = 0
    /// One of our own marked events came through the monitor: the mark is readable here, so an unmarked one is the user's.
    private(set) var armed = false
    private var ticks = 0

    init(dir: String = "\(HOME)/.jevis") { self.dir = dir }

    private func path(_ name: String) -> String { (dir as NSString).appendingPathComponent(name) }
    private func json(_ name: String) -> [String: Any]? {
        guard let data = FileManager.default.contents(atPath: path(name)) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    // MARK: Setting (the menu item writes yield-setting.json; config `yield.enabled` and JEVIS_YIELD=off count as in core/yield.js)

    static func enabled(dir: String, projectConfig: String? = nil) -> Bool {
        let env = ProcessInfo.processInfo.environment["JEVIS_YIELD"]?.lowercased()
        if env == "off" { return false }
        if env == "on" { return true }
        func read(_ file: String) -> [String: Any]? {
            guard let data = FileManager.default.contents(atPath: file) else { return nil }
            return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        }
        if let menu = read((dir as NSString).appendingPathComponent("yield-setting.json")), let on = menu["enabled"] as? Bool { return on }
        for file in [(dir as NSString).appendingPathComponent("config.json"), projectConfig].compactMap({ $0 }) {
            if let cfg = read(file)?["yield"] as? [String: Any], let on = cfg["enabled"] as? Bool { return on }
        }
        return true
    }

    var isEnabled: Bool {
        let project = ["handry.config.json", "jevis.config.json"].map { "\(ROOT)/\($0)" }.first { FileManager.default.fileExists(atPath: $0) }
        return UserTouch.enabled(dir: dir, projectConfig: project)
    }

    /// The menu item: on = true (the default), off = false.
    func setEnabled(_ on: Bool) {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: ["enabled": on], options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: path("yield-setting.json")), options: .atomic)
        }
        reconcile()
    }

    // MARK: When to listen

    /// Handry is using input (or about to): `input.json` is fresh.
    func signalFresh(now: Double) -> Bool {
        guard let until = (json("input.json")?["until"] as? NSNumber)?.doubleValue else { return false }
        return until > now * 1000
    }

    /// A Handry confirmation card is open (`confirming.json` { pid, until }): its clicks are the user answering Handry.
    func confirming(now: Double) -> Bool {
        guard let o = json("confirming.json"), let until = (o["until"] as? NSNumber)?.doubleValue, until > now * 1000 else { return false }
        guard let pid = (o["pid"] as? NSNumber)?.int32Value else { return true }
        return kill(pid, 0) == 0 || errno == EPERM
    }

    /// Without Accessibility Handry cannot put input in either, and the monitors would see no keys: quietly off.
    func trusted() -> Bool { AXIsProcessTrusted() }

    func start() {
        reconcile()
        timer = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in self?.tick() }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        removeMonitors()
        writeStatus(state: "off", reason: "stopped")
    }

    /// Five times a second: listen or not, the card, a touch waiting to be written.
    func tick() {
        let now = clock()
        ticks += 1
        // idle (nearly always): only the signal is looked at; the setting and the permission every 5 s
        if !watching, ticks % 25 != 0, !signalFresh(now: now) { return }
        reconcile()
        let c = confirming(now: now)
        if c { detector.ignoreUntil = now + 0.8 } // while the card is open and for a moment after it closes

        if pendingKind != nil, now - lastWrite >= 0.2 { flush() }
    }

    /// Adds or removes the monitors by the setting, the permission and the signal; writes the status when it changes.
    func reconcile() {
        let now = clock()
        let on = isEnabled
        let ok = trusted()
        let want = on && ok && signalFresh(now: now)
        if want && !watching { addMonitors() }
        if !want && watching { removeMonitors() }
        writeStatus(state: !on ? "disabled" : !ok ? "off" : "on", reason: !on ? "setting" : !ok ? "accessibility" : "")
    }

    private func addMonitors() {
        let mask: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel, .keyDown]
        if let m = NSEvent.addGlobalMonitorForEvents(matching: mask, handler: { [weak self] ns in self?.handle(ns) }) { monitors.append(m) }
        watching = true
        detector.reset()
    }

    private func removeMonitors() {
        for m in monitors { NSEvent.removeMonitor(m) }
        monitors = []
        watching = false
        pendingKind = nil
    }

    // MARK: Events

    /// Events that go to Handry's own windows are not the user touching Handry's work: the bar they type a command into,
    /// the big window, the island. (A global monitor is not given them anyway; this is for the status item and the like.)
    private func isOwn(_ ns: NSEvent) -> Bool {
        guard let app = NSApp else { return false }
        if app.isActive || ns.window != nil || app.window(withWindowNumber: ns.windowNumber) != nil { return true }
        let p = NSEvent.mouseLocation
        return app.windows.contains { $0.isVisible && !$0.ignoresMouseEvents && $0.frame.contains(p) }
    }

    private func handle(_ ns: NSEvent) {
        guard let e = TouchEvent(ns, at: clock(), own: isOwn(ns)) else { return }
        process(e)
    }

    /// One event (real or made up). Writes yield.json for a touch.
    func process(_ e: TouchEvent) {
        if e.mark == HANDRY_EVENT_MARK, !armed { armed = true; statusKey = "" } // (the status file says so too)
        guard armed || e.mark == HANDRY_EVENT_MARK else { return }
        guard let kind = detector.feed(e) else { return }
        pendingKind = kind
        pendingAt = clock()
        if pendingAt - lastWrite >= 0.2 { flush() }
    }

    /// yield.json: { at, kind } and nothing else (not what was typed, which key, or where).
    func flush() {
        guard let kind = pendingKind else { return }
        pendingKind = nil
        lastWrite = pendingAt
        writes += 1
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: ["at": Int(pendingAt * 1000), "kind": kind], options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: path("yield.json")), options: .atomic)
        }
    }

    // MARK: Status (the doctor line)

    /// `yield-status.json`: whether touches can be seen. `keys`: Accessibility is there (a global key monitor needs it);
    /// `listen`: Input Monitoring is granted too (a preflight, never a question) — without it some Macs show no keys.
    private func writeStatus(state: String, reason: String) {
        let listen = CGPreflightListenEventAccess()
        let key = "\(state)|\(reason)|\(listen)"
        guard key != statusKey else { return }
        statusKey = key
        let out: [String: Any] = ["at": Int(clock() * 1000), "state": state, "reason": reason, "mouse": state == "on", "keys": state == "on", "listen": listen, "armed": armed]
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: path("yield-status.json")), options: .atomic)
        }
    }

    // MARK: Test

    /// Handry --test-yield <dir>: the detector on made-up events (thresholds, marks, grace, hotkeys, own windows), the mark read back
    /// from real CGEvents (created, never posted) through NSEvent, and this class on files in <dir> (the signal, the setting, the
    /// confirmation card, the throttled yield.json). No monitor is added, no event is posted, no window. One JSON line; exits 1 when something is wrong.
    static func runTest(dir: String) -> Never {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        var out: [String: Any] = [:]
        var ok = true
        func check(_ name: String, _ good: Bool, _ note: Any = "") { out[name] = good ? "ok" : "FAIL \(note)"; if !good { ok = false } }

        func ev(_ kind: TouchEvent.Kind, _ t: Double, dx: Double = 0, dy: Double = 0, key: UInt16 = 0, opt: Bool = false, shift: Bool = false, cmd: Bool = false, mark: Int64 = 0, own: Bool = false) -> TouchEvent {
            TouchEvent(kind: kind, at: t, dx: dx, dy: dy, keyCode: key, option: opt, shift: shift, command: cmd, mark: mark, own: own)
        }
        func run(_ events: [TouchEvent]) -> [String?] { let d = TouchDetector(); return events.map { d.feed($0) } }

        // thresholds: a small bump never, more than 12 px within 300 ms, slow drift never
        check("bump", run([ev(.move, 1.00, dx: 3, dy: 3), ev(.move, 1.05, dx: 2, dy: 2)]) == [nil, nil])
        check("movePast12", run([ev(.move, 1.00, dx: 5), ev(.move, 1.10, dx: 5), ev(.move, 1.20, dx: 5)]) == [nil, nil, "mouse"])
        check("slowDrift", run([ev(.move, 1.0, dx: 8), ev(.move, 1.5, dx: 8), ev(.move, 2.0, dx: 8), ev(.move, 2.5, dx: 8)]) == [nil, nil, nil, nil])
        check("click", run([ev(.click, 1)]) == ["mouse"])
        check("scroll", run([ev(.scroll, 1)]) == ["mouse"])
        check("key", run([ev(.key, 1, key: 0)]) == ["key"])
        // never: the emergency stop and Handry's own hotkeys; the same key with another modifier is a touch
        check("optionEscape", run([ev(.key, 1, key: 53, opt: true), ev(.key, 2, key: 53, opt: true, shift: true)]) == [nil, nil])
        check("hotkeys", run([ev(.key, 1, key: 49, opt: true), ev(.key, 2, key: 49, opt: true, shift: true), ev(.key, 3, key: 35, opt: true, shift: true)]) == [nil, nil, nil])
        check("notHotkeys", run([ev(.key, 1, key: 49), ev(.key, 2, key: 35, opt: true), ev(.key, 3, key: 49, opt: true, cmd: true), ev(.key, 4, key: 0, opt: true)]) == ["key", "key", "key", "key"])
        // marks and the grace
        let m = HANDRY_EVENT_MARK
        check("ownMarked", run([ev(.key, 1, mark: m), ev(.click, 1.1, mark: m), ev(.move, 1.2, dx: 50, mark: m), ev(.scroll, 1.3, mark: m)]) == [nil, nil, nil, nil])
        check("echoWithin150", run([ev(.click, 1.0, mark: m), ev(.move, 1.05, dx: 40), ev(.scroll, 1.10)]) == [nil, nil, nil])
        check("afterGrace", run([ev(.click, 1.0, mark: m), ev(.move, 1.20, dx: 30)]) == [nil, "mouse"])
        check("clicksAndKeysDuringOurs", run([ev(.key, 1.00, key: 0, mark: m), ev(.key, 1.05, key: 1), ev(.click, 1.06, mark: m), ev(.click, 1.07)]) == [nil, "key", nil, "mouse"])
        check("ownWindow", run([ev(.key, 1, own: true), ev(.click, 1, own: true), ev(.move, 1, dx: 90, own: true)]) == [nil, nil, nil])
        let d = TouchDetector(); d.ignoreUntil = 5
        check("ignoreUntil", [d.feed(ev(.click, 4.9)), d.feed(ev(.click, 5.1))].map { $0 ?? "-" } == ["-", "mouse"])

        // the mark through real CGEvents (made, never posted) and NSEvent
        func realMark(_ make: () -> CGEvent?, marked: Bool) -> Int64? {
            guard let c = make() else { return nil }
            if marked { c.setIntegerValueField(.eventSourceUserData, value: HANDRY_EVENT_MARK) }
            guard let ns = NSEvent(cgEvent: c), let t = TouchEvent(ns, at: 1, own: false) else { return nil }
            return t.mark
        }
        let src = CGEventSource(stateID: .hidSystemState)
        let key = { CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true) }
        let click = { CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: CGPoint(x: 5, y: 5), mouseButton: .left) }
        let scroll = { CGEvent(scrollWheelEvent2Source: src, units: .pixel, wheelCount: 2, wheel1: 3, wheel2: 0, wheel3: 0) }
        check("markThroughNSEvent", realMark(key, marked: true) == m && realMark(click, marked: true) == m && realMark(scroll, marked: true) == m, [realMark(key, marked: true) as Any, realMark(click, marked: true) as Any, realMark(scroll, marked: true) as Any])
        check("userEventsUnmarked", realMark(key, marked: false) == 0 && realMark(click, marked: false) == 0 && realMark(scroll, marked: false) == 0)

        // this class, on files in <dir>
        let home = (dir as NSString).appendingPathComponent("home")
        try? FileManager.default.removeItem(atPath: home)
        try? FileManager.default.createDirectory(atPath: home, withIntermediateDirectories: true)
        let u = UserTouch(dir: home)
        var t = 1000.0
        u.clock = { t }
        func write(_ name: String, _ obj: [String: Any]) {
            if let data = try? JSONSerialization.data(withJSONObject: obj) { try? data.write(to: URL(fileURLWithPath: (home as NSString).appendingPathComponent(name)), options: .atomic) }
        }
        check("noSignal", !u.signalFresh(now: t))
        write("input.json", ["at": Int(t * 1000), "until": Int((t + 3) * 1000), "kind": "key"])
        check("signalFresh", u.signalFresh(now: t) && u.signalFresh(now: t + 2.9) && !u.signalFresh(now: t + 3.1))
        check("enabledDefault", UserTouch.enabled(dir: home))
        write("yield-setting.json", ["enabled": false])
        check("settingOff", !UserTouch.enabled(dir: home))
        write("yield-setting.json", ["enabled": true])
        check("settingOn", UserTouch.enabled(dir: home))
        write("config.json", ["yield": ["enabled": false]])
        try? FileManager.default.removeItem(atPath: (home as NSString).appendingPathComponent("yield-setting.json"))
        check("configOff", !UserTouch.enabled(dir: home))
        write("yield-setting.json", ["enabled": true])
        check("menuBeatsConfig", UserTouch.enabled(dir: home))
        write("confirming.json", ["pid": Int(getpid()), "until": Int((t + 60) * 1000)])
        check("confirmingOpen", u.confirming(now: t))
        write("confirming.json", ["pid": Int(getpid()), "until": Int((t - 1) * 1000)])
        check("confirmingExpired", !u.confirming(now: t))
        try? FileManager.default.removeItem(atPath: (home as NSString).appendingPathComponent("confirming.json"))

        // a touch is written as { at, kind } only; a second one within 200 ms waits and is written by the next tick
        let yieldFile = (home as NSString).appendingPathComponent("yield.json")
        u.process(ev(.key, t - 5, key: 0)); u.process(ev(.click, t - 5))
        check("notArmedYet", !u.armed && u.writes == 0 && !FileManager.default.fileExists(atPath: yieldFile))
        u.process(ev(.key, t - 4, key: 0, mark: m))
        check("armedByOwnMark", u.armed && u.writes == 0)
        u.process(ev(.key, t, key: 0))
        let first = (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: yieldFile)))) as? [String: Any] ?? [:]
        check("yieldWritten", first.keys.sorted() == ["at", "kind"] && first["kind"] as? String == "key" && abs(((first["at"] as? NSNumber)?.doubleValue ?? 0) - t * 1000) < 2, first)
        t += 0.05
        u.process(ev(.click, t))
        let second = (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: yieldFile)))) as? [String: Any] ?? [:]
        check("throttled", u.writes == 1 && second["kind"] as? String == "key")
        t += 0.2
        u.flush()
        let third = (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: yieldFile)))) as? [String: Any] ?? [:]
        check("trailingWrite", u.writes == 2 && third["kind"] as? String == "mouse" && abs(((third["at"] as? NSNumber)?.doubleValue ?? 0) - (t - 0.2) * 1000) < 2, third)
        // our own events and the emergency stop write nothing
        let before = u.writes
        u.process(ev(.key, t + 1, key: 0, mark: m))
        u.process(ev(.key, t + 1, key: 53, opt: true))
        check("ownWritesNothing", u.writes == before && u.flushIfAny() == false)
        out["ok"] = ok
        out["mark"] = String(m, radix: 16)
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
        exit(ok ? 0 : 1)
    }

    /// Test helper: is a touch still waiting to be written?
    func flushIfAny() -> Bool { pendingKind != nil }
}
