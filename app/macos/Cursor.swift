// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's pointer ("Handry İmleci"): while Handry itself moves or clicks the mouse,
// a purple pointer of its own takes the place of the Mac's cursor; at all other
// times the user's cursor is left alone. hands/desktop.js writes ~/.jevis/mouse.json
// { at, until, kind, x, y } (ms) just before it uses the mouse; the pointer shows
// while now < until and fades out ~0.4 s after.
// Setting: ~/.jevis/cursor.json { "mode": "off" | "mouse" | "always", "scale": 1.5…4 }
// (also written by the server; the old "active" reads as "mouse"). The scale sizes the
// pointer (2.5 = 38 pt, the launch video's pointer; ≈ 1.8× the system arrow).
// The system cursor is hidden under ours through SkyLight's "SetsCursorInBackground"
// connection property and CGDisplayHideCursor, always balanced: it is shown again on
// fade-out, at quit, on ⌥Esc, and at the latest 30 s after the last signal. Without the
// property, nothing is hidden: ours is drawn under the system arrow, like a halo.
// Background mode (core/background.js) writes the same file with second: true and windowId: Handry works in a window
// behind the user's. The user's cursor is then left alone and SecondPointer (below) draws a pointer of its own there.
// SkyLight's cursor-scale calls stay available (--test-cursor) but are no longer used.
import AppKit

/// SkyLight's private calls, loaded with dlopen/dlsym; missing ones are nil.
enum SkyLight {
    typealias ConnFn = @convention(c) () -> Int32
    typealias GetFn = @convention(c) (Int32, UnsafeMutablePointer<Float>) -> Int32
    typealias SetFn = @convention(c) (Int32, Float) -> Int32
    typealias PropFn = @convention(c) (Int32, Int32, CFString, CFTypeRef) -> Int32

    private static let handle = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
    private static func sym<T>(_ names: [String], _: T.Type) -> T? {
        guard let handle else { return nil }
        for n in names { if let p = dlsym(handle, n) { return unsafeBitCast(p, to: T.self) } }
        return nil
    }
    static let conn = sym(["SLSMainConnectionID", "CGSMainConnectionID"], ConnFn.self)
    static let getScale = sym(["SLSGetCursorScale", "CGSGetCursorScale"], GetFn.self)
    static let setScale = sym(["SLSSetCursorScale", "CGSSetCursorScale"], SetFn.self)
    static let setProperty = sym(["SLSSetConnectionProperty", "CGSSetConnectionProperty"], PropFn.self)

    static var scaleSymbols: Bool { conn != nil && getScale != nil && setScale != nil }
    static var hideRoute: Bool { conn != nil && setProperty != nil }

    static func readScale() -> (code: Int32, scale: Float) {
        guard let conn, let getScale else { return (-1, 0) }
        var value: Float = 0
        let code = getScale(conn(), &value)
        return (code, value)
    }

    @discardableResult
    static func writeScale(_ value: Float) -> Int32 {
        guard let conn, let setScale, value.isFinite, value >= 1, value <= 16 else { return -1 }
        return setScale(conn(), value)
    }

    /// Lets this (background) app hide the cursor. False: hiding would not work, so it is not tried.
    static func allowHidingInBackground() -> Bool {
        guard let conn, let setProperty else { return false }
        let c = conn()
        return setProperty(c, c, "SetsCursorInBackground" as CFString, kCFBooleanTrue) == 0
    }

    /// An earlier build scaled the cursor and died while it was big: back to the scale it had.
    static func recoverScale() {
        let file = "\(HOME)/.jevis/cursor-restore.json"
        guard let data = FileManager.default.contents(atPath: file),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let value = (json["scale"] as? NSNumber)?.floatValue else { return }
        if scaleSymbols, writeScale(value) == 0 { try? FileManager.default.removeItem(atPath: file) }
    }
}

/// When Handry's pointer shows and when the system cursor is hidden; no drawing, so it runs headless too.
final class PointerMachine {
    enum State: String { case hidden, shown, fading }
    static let grace = 0.4, fadeTime = 0.2, maxHide = 30.0

    private(set) var state = State.hidden
    private(set) var hides = 0, shows = 0
    private(set) var systemHidden = false
    private var fadeStart = 0.0
    var canHide = true
    var hideSystem: () -> Void = {}
    var showSystem: () -> Void = {}

    /// now, signalAt, until: seconds. A signal counts at most 30 s after it was written.
    func step(now: Double, mode: String, signalAt: Double, until: Double) {
        let usesMouse = mode != "off" && signalAt > 0 && now - signalAt <= Self.maxHide && now < min(until, signalAt + Self.maxHide) + Self.grace
        let want = usesMouse || mode == "always"
        switch state {
        case .hidden: if want { state = .shown }
        case .shown: if !want { state = .fading; fadeStart = now }
        case .fading:
            if want { state = .shown } else if now - fadeStart >= Self.fadeTime { state = .hidden }
        }
        // hidden only while Handry uses the mouse and ours is fully there; back as soon as ours starts to fade
        setSystemHidden(state == .shown && usesMouse && canHide)
    }

    func alpha(now: Double) -> Double {
        switch state {
        case .shown: return 1
        case .fading: return max(0, 1 - (now - fadeStart) / Self.fadeTime)
        case .hidden: return 0
        }
    }

    func reset() {
        setSystemHidden(false)
        state = .hidden
    }

    private func setSystemHidden(_ on: Bool) {
        guard on != systemHidden else { return }
        systemHidden = on
        if on { hides += 1; hideSystem() } else { shows += 1; showSystem() }
    }
}

final class HandryPointer {
    static let sizes: [Double] = [2, 2.5, 3.5]
    static let purple = NSColor(srgbRed: 0x7a / 255, green: 0x4b / 255, blue: 0xbd / 255, alpha: 1)      // the hand's cuff
    static let deep = NSColor(srgbRed: 0x55 / 255, green: 0x30 / 255, blue: 0x8f / 255, alpha: 1)
    static let deeper = NSColor(srgbRed: 0x35 / 255, green: 0x19 / 255, blue: 0x6a / 255, alpha: 1)

    let settingsFile: String
    let signalFile: String
    let windowless: Bool                   // the test: everything but the window and the system cursor
    let machine = PointerMachine()

    private(set) var mode = "mouse"
    private(set) var scale: Float = 2.5
    private var settingsStamp: Date?
    private var signalStamp: Date?
    private var signalAt = 0.0, until = 0.0
    private var ignoreUpTo = 0.0           // signals from before ⌥Esc
    private var poll: Timer?
    private var frame: Timer?
    private var panel: NSPanel?
    private var view: PointerView?
    private var downs: UInt32 = 0
    // tick is never entered again from inside itself (a safety net; the test checks it stays 1)
    private var depth = 0
    private(set) var maxDepth = 0
    private(set) var ticks = 0, frames = 0, renders = 0

    init(home: String = "\(HOME)/.jevis", windowless: Bool = false) {
        settingsFile = (home as NSString).appendingPathComponent("cursor.json")
        signalFile = (home as NSString).appendingPathComponent("mouse.json")
        self.windowless = windowless
        if !windowless {
            machine.canHide = SkyLight.allowHidingInBackground()
            machine.hideSystem = { CGDisplayHideCursor(CGMainDisplayID()) }
            machine.showSystem = { CGDisplayShowCursor(CGMainDisplayID()) }
        }
        readSettings()
    }

    static func now() -> Double { Date().timeIntervalSince1970 }

    private func modDate(_ path: String) -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
    }

    func start(recover: Bool = true) {
        if recover { SkyLight.recoverScale() }
        tick()
        // a stat of two files ten times a second; the frame timer runs only while the pointer is on screen
        poll = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.tick() }
    }

    private func readSettings() {
        settingsStamp = modDate(settingsFile)
        var m = "mouse", s: Float = 2.5
        if let data = FileManager.default.contents(atPath: settingsFile),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let v = json["mode"] as? String { m = v == "active" ? "mouse" : (["off", "mouse", "always"].contains(v) ? v : "mouse") }
            if let v = (json["scale"] as? NSNumber)?.floatValue, v.isFinite { s = v }
        }
        mode = m
        scale = min(4, max(1.5, s))
        view?.factor = CGFloat(scale) * 0.72
    }

    private func readSignal() {
        signalStamp = modDate(signalFile)
        guard let data = FileManager.default.contents(atPath: signalFile),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let at = (json["at"] as? NSNumber)?.doubleValue, json["second"] as? Bool != true else { return } // the second pointer's: not the user's mouse
        let u = (json["until"] as? NSNumber)?.doubleValue ?? at + 1500
        guard at / 1000 > ignoreUpTo else { return }
        signalAt = at / 1000
        until = u / 1000
    }

    /// The menu's choice: written to cursor.json and applied at once.
    func choose(mode newMode: String? = nil, scale newScale: Double? = nil) {
        if let newMode { mode = newMode }
        if let newScale { scale = min(4, max(1.5, Float(newScale))) }
        try? FileManager.default.createDirectory(atPath: (settingsFile as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: ["mode": mode, "scale": Double(scale)]) {
            try? data.write(to: URL(fileURLWithPath: settingsFile), options: .atomic)
        }
        settingsStamp = modDate(settingsFile)
        view?.factor = CGFloat(scale) * 0.72
        tick()
    }

    /// ⌥Esc and quit: the system cursor back at once, ours gone; the signal that was there is ignored.
    /// Safe during a frame: it only resets the state and stops the frame timer.
    func stop() {
        ignoreUpTo = max(signalAt, Self.now())
        signalAt = 0
        until = 0
        machine.reset()
        frame?.invalidate()
        frame = nil
        panel?.orderOut(nil)
    }

    /// The state machine's step. files: look at the two files (the 0.1 s poll; the 120 Hz frame doesn't).
    /// It only starts or stops the frame timer; it never draws by calling back into a frame.
    func tick(now: Double = HandryPointer.now(), files: Bool = true) {
        depth += 1
        defer { depth -= 1 }
        maxDepth = max(maxDepth, depth)
        guard depth == 1 else { return }
        ticks += 1
        if files {
            if modDate(settingsFile) != settingsStamp { readSettings() }
            if modDate(signalFile) != signalStamp { readSignal() }
        }
        machine.step(now: now, mode: mode, signalAt: signalAt, until: until)
        syncFrame(now)
    }

    /// The frame timer and the window follow the state (called only from tick).
    private func syncFrame(_ now: Double) {
        if machine.state == .hidden {
            if frame != nil || panel?.isVisible == true { frame?.invalidate(); frame = nil; panel?.orderOut(nil) }
            return
        }
        guard frame == nil else { return }
        if view == nil {
            let v = PointerView(frame: .zero)
            v.factor = CGFloat(scale) * 0.72
            view = v
            if !windowless {
                let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
                p.isOpaque = false
                p.backgroundColor = .clear
                p.hasShadow = false
                p.ignoresMouseEvents = true
                p.level = .screenSaver
                p.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
                p.isReleasedWhenClosed = false
                p.contentView = v
                panel = p
            }
        }
        let system = SkyLight.readScale()
        view?.systemScale = CGFloat(system.code == 0 && system.scale >= 1 ? system.scale : 1)
        downs = mouseDowns()
        // the timer is set before anything is drawn, so nothing here can start a second one
        let t = Timer(timeInterval: 1.0 / 120, repeats: true) { [weak self] _ in self?.onFrame() }
        RunLoop.main.add(t, forMode: .common)
        frame = t
        render(now)
        panel?.orderFrontRegardless()
    }

    private func mouseDowns() -> UInt32 {
        CGEventSource.counterForEventType(.combinedSessionState, eventType: .leftMouseDown)
            &+ CGEventSource.counterForEventType(.combinedSessionState, eventType: .rightMouseDown)
    }

    /// 120 Hz while shown: one step of the state (no file reads), then the pointer redrawn.
    private func onFrame() {
        frames += 1
        let now = Self.now()
        tick(now: now, files: false)
        render(now)
    }

    /// Moves and redraws the pointer, the tip on the hot spot. Never steps the state.
    private func render(_ now: Double) {
        guard let view, machine.state != .hidden else { return }
        renders += 1
        let d = mouseDowns()
        if d != downs { downs = d; view.ripples.append(now) }
        view.pressed = CGEventSource.buttonState(.combinedSessionState, button: .left)
        view.alpha = CGFloat(machine.alpha(now: now))
        view.now = now
        let size = view.panelSize
        let m = NSEvent.mouseLocation
        let origin = NSPoint(x: (m.x - view.pad).rounded(), y: (m.y - (size.height - view.pad)).rounded())
        if let panel {
            if panel.frame.size != size { panel.setContentSize(size) }
            if panel.frame.origin != origin { panel.setFrameOrigin(origin) }
        }
        view.needsDisplay = true
    }

    // MARK: Test

    /// The state machine of the second pointer with a made-up clock and window owner, and the first pointer with a
    /// second: true signal (it must stay hidden and never touch the system cursor).
    private static func testSecond(dir: String) -> [String: Any] {
        let m = SecondMachine()
        var owner = 42
        m.ownerAt = { _ in owner }
        var log: [String] = [], xs: [Double] = []
        func run(_ from: Double, _ to: Double, on: Bool = true) {
            var t = from
            while t < to {
                m.step(now: t, on: on)
                if log.last != m.state.rawValue { log.append(m.state.rawValue) }
                if m.state != .hidden, xs.last != Double(m.place.x) { xs.append(Double(m.place.x)) }
                t += 1.0 / 60
            }
        }
        run(0, 0.2)
        m.signal = .init(at: 0.2, until: 6.2, place: CGPoint(x: 100, y: 100), window: 42, ring: false)
        run(0.2, 0.4)
        m.signal = .init(at: 0.4, until: 4.4, place: CGPoint(x: 100, y: 100), window: 42, ring: true)
        run(0.4, 1.0)
        let ringsFirst = m.rings
        let startsThere = xs == [100]
        // the next step, elsewhere in the window: it glides
        m.signal = .init(at: 1.0, until: 5.0, place: CGPoint(x: 400, y: 100), window: 42, ring: true)
        run(1.0, 1.5)
        let glides = xs.count > 8 && xs.last == 400 && zip(xs, xs.dropFirst()).allSatisfy { $0 <= $1 }
        let ringsSecond = m.rings
        // the user's window comes over that point, then goes
        owner = 7
        run(1.5, 2.2)
        let covered = m.state == .hidden
        owner = 42
        run(2.2, 4.9)
        let back = m.state == .shown
        run(4.9, 5.6)
        let gone = m.state == .hidden
        m.signal = .init(at: 6.0, until: 9.0, place: CGPoint(x: 1, y: 1), window: 42, ring: false)
        run(6.0, 6.5, on: false)
        let off = m.state == .hidden

        let home = (dir as NSString).appendingPathComponent("second")
        try? FileManager.default.createDirectory(atPath: home, withIntermediateDirectories: true)
        let ms = Int(now() * 1000)
        let value: [String: Any] = ["at": ms, "until": ms + 2000, "kind": "click", "x": 100, "y": 100, "second": true, "windowId": 42]
        if let data = try? JSONSerialization.data(withJSONObject: value) { try? data.write(to: URL(fileURLWithPath: (home as NSString).appendingPathComponent("mouse.json")), options: .atomic) }
        let p = HandryPointer(home: home, windowless: true)
        var hides = 0
        p.machine.canHide = true
        p.machine.hideSystem = { hides += 1 }
        p.tick()
        let firstStays = p.machine.state == .hidden && hides == 0
        let q = SecondPointer(home: home, windowless: true)
        q.machine.ownerAt = { _ in 42 }
        q.tick()
        let reads = q.machine.state == .shown && q.machine.place == CGPoint(x: 100, y: 100)
        q.stop()
        q.tick()
        let stops = q.machine.state == .hidden
        let checks: [String: Bool] = ["startsThere": startsThere, "ringOnce": ringsFirst == 1 && ringsSecond == 2, "glides": glides, "coveredHidden": covered, "backWhenFree": back,
                                      "fadesAfterwards": gone, "off": off, "systemCursorAlone": firstStays, "readsSignal": reads, "stops": stops]
        return ["states": log, "checks": checks, "ok": checks.values.allSatisfy { $0 }]
    }

    /// Handry --test-pointer <dir>: for each mode (off, mouse, always) in <dir>/<mode>, a fresh mouse.json, then the
    /// real start → 0.1 s poll → 120 Hz frame path for 3.6 s, and 300 more frames called straight; only the window and
    /// the system cursor's hide/show are left out (no window, no cursor change). Prints the states, the frames, how
    /// deep tick was ever entered (must stay 1) and whether hide/show are balanced; exits 1 when something is wrong.
    static func runTest(dir: String) -> Never {
        var out: [String: Any] = [:]
        var ok = true
        for mode in ["off", "mouse", "always"] {
            let home = (dir as NSString).appendingPathComponent(mode)
            try? FileManager.default.createDirectory(atPath: home, withIntermediateDirectories: true)
            let ms = Int(now() * 1000)
            for (name, value) in [("cursor.json", ["mode": mode, "scale": 2.5] as [String: Any]),
                                  ("mouse.json", ["at": ms, "until": ms + 2600, "kind": "click", "x": 100, "y": 100])] {
                if let data = try? JSONSerialization.data(withJSONObject: value) {
                    try? data.write(to: URL(fileURLWithPath: (home as NSString).appendingPathComponent(name)), options: .atomic)
                }
            }
            let p = HandryPointer(home: home, windowless: true)
            var hides = 0, shows = 0
            p.machine.canHide = true
            p.machine.hideSystem = { hides += 1 }
            p.machine.showSystem = { shows += 1 }
            var states = [p.machine.state.rawValue]
            p.start(recover: false)
            let started = now()
            while now() - started < 3.6 {
                RunLoop.main.run(until: Date().addingTimeInterval(0.005))
                if states.last != p.machine.state.rawValue { states.append(p.machine.state.rawValue) }
            }
            let timerFrames = p.frames
            for _ in 0..<300 { p.onFrame() }
            p.stop()
            p.poll?.invalidate()
            if states.last != p.machine.state.rawValue { states.append(p.machine.state.rawValue) }
            let balanced = hides == shows && !p.machine.systemHidden
            let want: [String] = mode == "off" ? ["hidden"] : mode == "mouse" ? ["hidden", "shown", "fading", "hidden"] : ["hidden", "shown", "hidden"]
            let good = p.maxDepth <= 1 && balanced && states == want && p.frames >= 300 && (mode == "off" ? timerFrames == 0 : timerFrames >= 300)
            ok = ok && good
            out[mode] = ["states": states, "ticks": p.ticks, "timerFrames": timerFrames, "frames": p.frames, "renders": p.renders,
                         "maxDepth": p.maxDepth, "hides": hides, "shows": shows, "balanced": balanced, "ok": good]
        }
        let second = testSecond(dir: dir)
        out["second"] = second
        ok = ok && second["ok"] as? Bool == true
        out["ok"] = ok
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) {
            print(line)
        }
        exit(ok ? 0 : 1)
    }

    /// Handry --test-cursor: reads the scale and sets the same value (nothing changes on screen); says whether the
    /// hiding route's symbols are there (nothing is hidden). One JSON line.
    static func runCursorTest() -> Never {
        var out: [String: Any] = ["symbols": SkyLight.scaleSymbols, "get": -1, "scale": 0, "setSame": -1, "hideRoute": SkyLight.hideRoute]
        if SkyLight.scaleSymbols {
            let now = SkyLight.readScale()
            out["get"] = Int(now.code)
            out["scale"] = Double(now.scale)
            if now.code == 0, now.scale >= 1 { out["setSame"] = Int(SkyLight.writeScale(now.scale)) }
        }
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) {
            print(line)
        }
        exit(0)
    }
}

/// When and where the second pointer shows; no drawing, so it runs headless too.
final class SecondMachine {
    struct Signal {
        var at: Double, until: Double   // seconds
        var place: CGPoint              // global, from the top left
        var window: Int                 // the window Handry works in
        var ring: Bool                  // a click was made there: one ring when the pointer has arrived
    }
    enum State: String { case hidden, shown, fading }
    static let glideTime = 0.35, fadeTime = 0.3, longest = 30.0

    var signal: Signal?
    /// The window on top at a point (the user's own over it: nothing is drawn there).
    var ownerAt: (CGPoint) -> Int? = { _ in nil }
    private(set) var state = State.hidden
    private(set) var place = CGPoint.zero
    private(set) var rings = 0
    var onRing: (Double) -> Void = { _ in }
    private var from = CGPoint.zero, to = CGPoint.zero, moveStart = 0.0, fadeStart = 0.0
    private var lastWindow = 0, takenAt = 0.0, ringDue = false

    func step(now: Double, on: Bool) {
        if let s = signal, s.at > takenAt { take(s, now) }
        if state != .hidden || signal != nil {
            let t = min(1, max(0, (now - moveStart) / Self.glideTime))
            let e = t * t * (3 - 2 * t)
            place = t >= 1 ? to : CGPoint(x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e)
        }
        let fresh = on && signal.map { now < $0.until && now - $0.at <= Self.longest } == true
        let want = fresh && ownerAt(place) == lastWindow
        switch state {
        case .hidden: if want { state = .shown }
        case .shown:
            if !want { state = .fading; fadeStart = now }
            else if ringDue, place == to { ringDue = false; rings += 1; onRing(now) }
        case .fading:
            if want { state = .shown } else if now - fadeStart >= Self.fadeTime { state = .hidden }
        }
    }

    private func take(_ s: Signal, _ now: Double) {
        let firstHere = s.window != lastWindow || state == .hidden && now - takenAt > 60
        takenAt = s.at
        lastWindow = s.window
        if s.ring { ringDue = true }
        if firstHere { from = s.place; to = s.place; place = s.place; moveStart = now - Self.glideTime; return }
        guard s.place != to else { return }
        from = place; to = s.place; moveStart = now
    }

    func alpha(now: Double) -> Double {
        switch state {
        case .shown: return 1
        case .fading: return max(0, 1 - (now - fadeStart) / Self.fadeTime)
        case .hidden: return 0
        }
    }

    func reset() { signal = nil; state = .hidden; ringDue = false }
}

/// The second pointer: where Handry works in a window behind the user's own (background mode). It lies directly above
/// that window, so whatever the user has on top covers it, and it isn't drawn where another window owns the point. The
/// system cursor is never hidden, moved or changed by it.
final class SecondPointer {
    let machine = SecondMachine()
    private let signalFile: String, settingsFile: String
    private let windowless: Bool
    private var stamp: Date?
    private var ignoreUpTo = 0.0
    private var poll: Timer?, frame: Timer?
    private var panel: NSPanel?
    private var view: PointerView?
    private var on = true, scale = 2.5
    private var owner: (at: Double, place: CGPoint, window: Int?) = (0, .zero, nil)

    init(home: String = "\(HOME)/.jevis", windowless: Bool = false) {
        signalFile = (home as NSString).appendingPathComponent("mouse.json")
        settingsFile = (home as NSString).appendingPathComponent("cursor.json")
        self.windowless = windowless
        machine.ownerAt = { [weak self] p in self?.topWindow(p) }
        machine.onRing = { [weak self] now in self?.view?.ripples.append(now) }
    }

    func start() { poll = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in self?.tick() } }

    /// ⌥Esc and quit.
    func stop() {
        ignoreUpTo = HandryPointer.now()
        machine.reset()
        syncFrame()
    }

    /// The window list is asked at most 20 times a second, and only while there is something to show.
    private func topWindow(_ p: CGPoint) -> Int? {
        let now = HandryPointer.now()
        if now - owner.at < 0.05, hypot(owner.place.x - p.x, owner.place.y - p.y) < 24 { return owner.window }
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        let mine = Int(ProcessInfo.processInfo.processIdentifier)
        let top = list.first { w in
            guard (w[kCGWindowLayer as String] as? Int) == 0, (w[kCGWindowOwnerPID as String] as? Int) != mine, (w[kCGWindowAlpha as String] as? Double) ?? 1 > 0.05,
                  let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return false }
            return r.contains(p)
        }
        owner = (now, p, top?[kCGWindowNumber as String] as? Int)
        return owner.window
    }

    private func readSignal() {
        guard let data = FileManager.default.contents(atPath: signalFile), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              json["second"] as? Bool == true, let at = (json["at"] as? NSNumber)?.doubleValue, let until = (json["until"] as? NSNumber)?.doubleValue,
              let x = (json["x"] as? NSNumber)?.doubleValue, let y = (json["y"] as? NSNumber)?.doubleValue, let window = (json["windowId"] as? NSNumber)?.intValue,
              at / 1000 > ignoreUpTo else { return }
        machine.signal = .init(at: at / 1000, until: until / 1000, place: CGPoint(x: x, y: y), window: window, ring: json["done"] as? Bool == true && json["kind"] as? String == "click")
        // the pointer's own setting: off means off, and its size
        let settings = FileManager.default.contents(atPath: settingsFile).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        on = settings?["mode"] as? String != "off"
        scale = min(4, max(1.5, (settings?["scale"] as? NSNumber)?.doubleValue ?? 2.5))
    }

    func tick() {
        let changed = (try? FileManager.default.attributesOfItem(atPath: signalFile))?[.modificationDate] as? Date
        if changed != stamp { stamp = changed; readSignal() }
        guard machine.signal != nil else { return }
        machine.step(now: HandryPointer.now(), on: on)
        syncFrame()
        // the pile may have changed since the last look: still right above that window, under the user's own
        if machine.state != .hidden, let window = machine.signal?.window { panel?.order(.above, relativeTo: window) }
    }

    private func syncFrame() {
        if machine.state == .hidden {
            frame?.invalidate(); frame = nil
            panel?.orderOut(nil)
            return
        }
        guard frame == nil, !windowless else { return }
        if panel == nil {
            let v = PointerView(frame: .zero)
            view = v
            let p = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            p.isOpaque = false
            p.backgroundColor = .clear
            p.hasShadow = false
            p.ignoresMouseEvents = true
            p.level = .normal   // an ordinary window's place in the pile: right above the one it points at
            p.collectionBehavior = [.ignoresCycle, .fullScreenAuxiliary]
            p.isReleasedWhenClosed = false
            p.contentView = v
            panel = p
        }
        view?.factor = CGFloat(scale) * 0.72
        let t = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.onFrame() }
        RunLoop.main.add(t, forMode: .common)
        frame = t
        render()
    }

    private func onFrame() {
        machine.step(now: HandryPointer.now(), on: on)
        render()
        if machine.state == .hidden { syncFrame() }
    }

    private func render() {
        guard let view, let panel, machine.state != .hidden else { return }
        let now = HandryPointer.now(), size = view.panelSize
        view.alpha = CGFloat(machine.alpha(now: now))
        view.now = now
        let screenHeight = NSScreen.screens.first?.frame.height ?? 0
        if panel.frame.size != size { panel.setContentSize(size) }
        let origin = NSPoint(x: (machine.place.x - view.pad).rounded(), y: (screenHeight - machine.place.y - (size.height - view.pad)).rounded())
        if panel.frame.origin != origin { panel.setFrameOrigin(origin) }
        view.needsDisplay = true
    }
}

/// Handry's pointer, drawn exactly like the one in the launch video (dist/video/src/story/handryui.jsx ›
/// HandryPointers): a violet arrowhead (#7a4bbd → #55308f from the tip down) inside a thick white edge that lies
/// OUTSIDE the violet (the edge is painted first and the fill on top, so the body stays violet), the arrow and its
/// edge casting one soft shadow; a purple ring with a thin white halo outside it on each click; a smaller, darker
/// arrowhead while the button is held (dragging).
final class PointerView: NSView {
    var factor: CGFloat = 1.8 { didSet { needsDisplay = true } }
    var alpha: CGFloat = 1
    var pressed = false
    var ripples: [Double] = []
    var now = 0.0
    static let rippleTime = 0.4                 // the video's 12 frames at 30 fps
    static let pressedEnd = NSColor(srgbRed: 0x3d / 255, green: 0x22 / 255, blue: 0x68 / 255, alpha: 1)

    override var isFlipped: Bool { false }
    /// The arrow's height in points: 38 pt at the default scale 2.5 (factor 1.8), like the video's pointer on its
    /// 1280 × 720 pt desktop (the system arrow is ~21 pt there and here), times the Mac's own cursor size.
    var systemScale: CGFloat = 1   // read when the pointer comes out
    var height: CGFloat { 38 * factor / 1.8 * systemScale }
    var pad: CGFloat { max(34, height * 0.55) }
    var panelSize: NSSize {
        let h = height
        return NSSize(width: (pad + h * 0.75 + 10).rounded(.up), height: (pad + h + 12).rounded(.up))
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(bounds)
        let h = height
        let tip = CGPoint(x: pad, y: bounds.height - pad)
        ctx.setAlpha(alpha)

        // click rings: a 2.5 pt purple band just inside the radius, a 2 pt white halo just outside it
        ripples.removeAll { now - $0 > Self.rippleTime }
        for start in ripples {
            let t = CGFloat(max(0, now - start) / Self.rippleTime)
            let r = 5 + 26 * (1 - (1 - t) * (1 - t)) * min(1.4, factor / 1.8)
            let ring = { (radius: CGFloat) in CGRect(x: tip.x - radius, y: tip.y - radius, width: radius * 2, height: radius * 2) }
            ctx.setLineWidth(2)
            ctx.setStrokeColor(NSColor.white.withAlphaComponent(0.5 * (1 - t)).cgColor)
            ctx.strokeEllipse(in: ring(r + 1))
            ctx.setLineWidth(2.5)
            ctx.setStrokeColor(HandryPointer.purple.withAlphaComponent(0.95 * (1 - t)).cgColor)
            ctx.strokeEllipse(in: ring(max(1.25, r - 1.25)))
        }

        // the arrowhead (unit shape, y down from the tip; the video's polygon), a little smaller while pressed
        let k = h * (pressed ? 0.88 : 1)
        let unit: [(CGFloat, CGFloat)] = [(0, 0), (0, 0.94), (0.25, 0.71), (0.67, 0.69)]
        let path = CGMutablePath()
        for (i, (u, v)) in unit.enumerated() {
            let p = CGPoint(x: tip.x + u * k, y: tip.y - v * k)
            if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
        }
        path.closeSubpath()

        // one shadow for the edge and the body together (the video's drop-shadow(0 1.5px 2.5px rgba(0,0,0,.45)))
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -1.5), blur: 5, color: NSColor.black.withAlphaComponent(0.45).cgColor)
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)

        // the white edge first, twice as wide as it shows: the fill on top covers its inner half
        ctx.addPath(path)
        ctx.setLineJoin(.round)
        ctx.setLineWidth(max(3, 0.16 * k))
        ctx.setStrokeColor(NSColor.white.cgColor)
        ctx.strokePath()

        ctx.saveGState()
        ctx.addPath(path)
        ctx.clip()
        let colors = pressed ? [HandryPointer.deep.cgColor, Self.pressedEnd.cgColor] : [HandryPointer.purple.cgColor, HandryPointer.deep.cgColor]
        if let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray, locations: [0, 1]) {
            ctx.drawLinearGradient(g, start: tip, end: CGPoint(x: tip.x + 0.4 * k, y: tip.y - 0.9 * k), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        }
        ctx.restoreGState()

        ctx.endTransparencyLayer()
        ctx.restoreGState()
    }

    /// Handry --render-pointer <out.png>: the pointer drawn offscreen at 2× (no window, nothing on screen) and written
    /// as a PNG: three columns (normal, pressed, normal with a click ring 0.24 s in), two rows (on a light and on a
    /// dark ground), each cell one panel. Prints one JSON line { ok, width, height, cell }; exits 1 when it fails.
    static func renderPreview(out: String) -> Never {
        let v = PointerView(frame: .zero)
        v.factor = 2.5 * 0.72
        let cell = v.panelSize
        v.frame = NSRect(origin: .zero, size: cell)
        let scale: CGFloat = 2
        let w = Int(cell.width * 3 * scale), h = Int(cell.height * 2 * scale)
        var ok = false
        if let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4,
                                      hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
           let gc = NSGraphicsContext(bitmapImageRep: rep) {
            rep.size = NSSize(width: cell.width * 3, height: cell.height * 2)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = gc
            let grounds = [NSColor(srgbRed: 0.96, green: 0.95, blue: 0.93, alpha: 1), NSColor(srgbRed: 0.10, green: 0.10, blue: 0.14, alpha: 1)]
            for (row, ground) in grounds.enumerated() {
                for col in 0..<3 {
                    let ctx = gc.cgContext
                    ctx.saveGState()
                    ctx.scaleBy(x: scale, y: scale)
                    // row 0 (light) on top: rows count down from the top of the image
                    ctx.translateBy(x: CGFloat(col) * cell.width, y: CGFloat(1 - row) * cell.height)
                    // the view clears its own bounds, so it draws into a layer that is then laid on the ground
                    ctx.setFillColor(ground.cgColor)
                    ctx.fill(CGRect(origin: .zero, size: cell))
                    ctx.beginTransparencyLayer(auxiliaryInfo: nil)
                    v.pressed = col == 1
                    v.ripples = col == 2 ? [0] : []
                    v.now = col == 2 ? 0.24 : 0
                    v.alpha = 1
                    v.draw(v.bounds)
                    ctx.endTransparencyLayer()
                    ctx.restoreGState()
                }
            }
            gc.flushGraphics()
            NSGraphicsContext.restoreGraphicsState()
            if let png = rep.representation(using: .png, properties: [:]) {
                ok = (try? png.write(to: URL(fileURLWithPath: out), options: .atomic)) != nil
            }
        }
        let line: [String: Any] = ["ok": ok, "width": w, "height": h, "cell": [Double(cell.width), Double(cell.height)], "scale": Double(scale)]
        if let data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys]), let s = String(data: data, encoding: .utf8) { print(s) }
        exit(ok ? 0 : 1)
    }
}
