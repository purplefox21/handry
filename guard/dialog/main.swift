// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's own question window, in place of AppleScript's "display dialog":
// a small dark glass card at the top of the screen, under the camera notch
// (or under Handry's bar when it is open). Like osascript it is its own
// process: guard/confirm.js starts it, the answer is the button the user
// clicked, printed on stdout ("timeout" when nobody answered). Nothing else can
// answer it: there is no file or port to write to.
// It does not take the keyboard away from the app the user is in (they may be
// typing a password in Chrome); a click on it is enough. Once clicked, Esc is
// the first button and, for a question ("confirm"), Enter is too.
//
//   handry-dialog confirm|wait <title> <message> <seconds> <button>…
//   (the first button is the "no", the last one the main one)
//   handry-dialog --test-decide     reads one JSON line of made-up event facts per line on stdin, prints the decision
//                                   (no window, no event is posted; tests/card-e2e.mjs)
//
// Who may press "Yes" (S20-F; the user: another program or AI agent on the Mac must not be able to approve for them).
// The buttons are not wired with target/action: the card decides itself, in `decidePress` below, from facts about the
// event that caused the press.
//   - "No" (the first button), Esc and the timeout may come from anything: refusing is always safe.
//   - "Yes" and "Always on this site" (the middle and the last button) count only for a HARDWARE click or key press:
//     the CGEvent behind the NSEvent has eventSourceUnixProcessID == 0 (no user process posted it; CGEventTypes.h:
//     "the event source Unix process ID"). An event another program posts with CGEventPost carries that program's
//     process id. An accessibility press (AXPress → accessibilityPerformPress /
//     performClick) has no event at all. Both are refused, the card stays open and says so in a short line.
//   - Not before 250 ms after the card showed (a click or key that was already on its way), and a key press only when
//     the key was not already down when the card showed and is not an auto-repeat (a Return meant for another window).
//     Today's `keyEquivalent = "\r"` was on the FIRST button, "No": Return means No, kept, with the same stray-key rules.
//   - People who use VoiceOver or Switch Control (NSWorkspace.isVoiceOverEnabled / isSwitchControlEnabled) press by
//     accessibility or by events their tool posts: while either is running every press is accepted (the 250 ms and
//     stray-key rules still hold). Voice Control and remote screen sharing (Screen Sharing / ARD post their events from
//     a daemon, so the process id is not 0) are NOT detected: they see the refusal line and can approve with the
//     phone (guard/remote-approve.js) or press with the mouse or keyboard.
//   REMAINING GAP, said plainly: (1) whatever can run as this user can turn VoiceOver on (it asks for a permission
//   the first time, and it speaks) and then press by accessibility; (2) it was not verified with real hardware clicks
//   whether the OS lets a poster set the source pid field to 0 before posting; the check is what the headers
//   document, not proof against every possible tool. Every refusal is written to stderr with the facts it saw
//   (guard/confirm.js logs it), so a wrongly refused real click is visible.
import Cocoa

// ---------------------------------------------------------------------------------------------------------------
// The decision (pure: no window, no event; the test mode feeds it made-up facts)

enum Role: String { case no, always, yes }
enum Via: String { case mouse, key, accessibility, perform }

struct PressFacts {
    var role: Role = .no
    var via: Via = .mouse
    var hasEvent = false           // there is a CGEvent behind the NSEvent
    var sourcePID: Int64 = -1      // kCGEventSourceUnixProcessID
    var sourceState: Int64 = -2    // kCGEventSourceStateID
    var isRepeat = false
    var sinceShownMs: Double = 100000
    var keyHeldAtShow = false
    var assistive = false          // VoiceOver or Switch Control is running
}

enum Verdict: Equatable {
    case answer
    case ignore(String)
    case refuse(String)

    var text: String {
        switch self {
        case .answer: return "answer"
        case .ignore(let why): return "ignore:\(why)"
        case .refuse(let why): return "refuse:\(why)"
        }
    }
}

let earlyMs = 250.0

/// A hardware event: no user process posted it. The source state is not part of the rule: a program picks its own source
/// state when it posts (so it proves nothing), and a wrong guess about it would lock the user's real click out. It is
/// only written in the refusal line.
func isHardware(pid: Int64) -> Bool { pid == 0 }

func decidePress(_ f: PressFacts) -> Verdict {
    // stray keys (a Return meant for another window, a held key repeating) never press anything, not even "No"
    if f.via == .key {
        if f.isRepeat { return .ignore("repeat") }
        if f.keyHeldAtShow { return .ignore("held") }
        if f.sinceShownMs < earlyMs { return .ignore("early") }
    }
    if f.role == .no { return .answer }
    if f.sinceShownMs < earlyMs { return .ignore("early") }
    if f.assistive { return .answer }
    switch f.via {
    case .accessibility, .perform:
        return .refuse("accessibility")
    case .mouse, .key:
        if !f.hasEvent { return .refuse("no-event") }
        return isHardware(pid: f.sourcePID) ? .answer : .refuse("synthetic")
    }
}

func int64(_ v: Any?) -> Int64? { (v as? NSNumber)?.int64Value }

if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--test-decide" {
    while let line = readLine() {
        guard let data = line.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            print("bad-json"); continue
        }
        var f = PressFacts()
        f.role = Role(rawValue: o["role"] as? String ?? "") ?? .no
        f.via = Via(rawValue: o["via"] as? String ?? "") ?? .mouse
        f.hasEvent = (o["hasEvent"] as? Bool) ?? true
        f.sourcePID = int64(o["pid"]) ?? 0
        f.sourceState = int64(o["state"]) ?? 1
        f.isRepeat = (o["isRepeat"] as? Bool) ?? false
        f.sinceShownMs = (o["sinceShownMs"] as? NSNumber)?.doubleValue ?? 100000
        f.keyHeldAtShow = (o["keyHeld"] as? Bool) ?? false
        f.assistive = (o["assistive"] as? Bool) ?? false
        print(decidePress(f).text)
    }
    fflush(stdout)
    exit(0)
}

let args = CommandLine.arguments
if args.count < 7 || Double(args[4]) == nil {
    FileHandle.standardError.write("usage: handry-dialog confirm|wait <title> <message> <seconds> <button> <button>…\n".data(using: .utf8)!)
    exit(2)
}
let kind = args[1], heading = args[2], message = String(args[3].prefix(1500)), seconds = Double(args[4]) ?? 60, buttons = Array(args[5...])

func answer(_ text: String) -> Never {
    print(text)
    fflush(stdout)
    exit(0)
}

final class Card: NSPanel {
    weak var owner: Dialog?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
    override func cancelOperation(_ sender: Any?) { answer(buttons[0]) }
    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyUp { owner?.keyReleased(event.keyCode) }
        if event.type == .keyDown, owner?.keyPressed(event) == true { return }
        super.sendEvent(event)
    }
}

/// A rounded button: the main one white with black text, the others a faint white.
final class Pill: NSButton {
    let main: Bool
    private var hover = false { didSet { paint() } }

    init(_ title: String, main: Bool) {
        self.main = main
        super.init(frame: .zero)
        self.title = title
        isBordered = false
        wantsLayer = true
        layer?.cornerRadius = 8
        layer?.cornerCurve = .continuous
        attributedTitle = NSAttributedString(string: title, attributes: [
            .font: NSFont.systemFont(ofSize: 13, weight: .medium),
            .foregroundColor: main ? NSColor.black : NSColor.white
        ])
        paint()
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .activeAlways, .inVisibleRect], owner: self))
    }
    required init?(coder: NSCoder) { fatalError() }

    weak var owner: Dialog?
    var role: Role = .no
    private var downEvent: NSEvent?
    private var down = false { didSet { paint() } }

    private func paint() {
        let base: CGFloat = down ? 0.6 : (hover ? 0.85 : 1)
        layer?.backgroundColor = (main ? NSColor.white.withAlphaComponent(base) : NSColor.white.withAlphaComponent(down ? 0.28 : hover ? 0.2 : 0.12)).cgColor
    }
    // No target / action: a press reaches `Dialog.activate` only through these three doors, each with its own facts.
    override func mouseDown(with event: NSEvent) { downEvent = event; down = true }
    override func mouseUp(with event: NSEvent) {
        let first = downEvent
        downEvent = nil
        down = false
        if bounds.contains(convert(event.locationInWindow, from: nil)) { owner?.activate(self, via: .mouse, event: event, downEvent: first) }
    }
    override func performClick(_ sender: Any?) { owner?.activate(self, via: .perform, event: nil, downEvent: nil) }
    override func accessibilityPerformPress() -> Bool {
        return owner?.activate(self, via: .accessibility, event: nil, downEvent: nil) == .answer
    }
    override var acceptsFirstResponder: Bool { true }
    override var intrinsicContentSize: NSSize {
        let s = super.intrinsicContentSize
        return NSSize(width: max(s.width + 28, 64), height: 28)
    }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func mouseEntered(with event: NSEvent) { hover = true }
    override func mouseExited(with event: NSEvent) { hover = false }
}

/// Handry's mark: five short bars.
final class Mark: NSView {
    override init(frame: NSRect) {
        super.init(frame: NSRect(x: 0, y: 0, width: 18, height: 14))
        wantsLayer = true
        for (i, h) in [4.0, 8.0, 12.0, 8.0, 4.0].enumerated() {
            let bar = CALayer()
            bar.frame = CGRect(x: 1 + Double(i) * 3.4, y: (14 - h) / 2, width: 2, height: h)
            bar.cornerRadius = 1
            bar.backgroundColor = NSColor.white.withAlphaComponent(0.75).cgColor
            layer?.addSublayer(bar)
        }
    }
    required init?(coder: NSCoder) { fatalError() }
    override var intrinsicContentSize: NSSize { NSSize(width: 18, height: 14) }
}

final class Dialog: NSObject, NSApplicationDelegate {
    var card: Card!
    var stack: NSStackView!
    var refusal: NSTextField!
    var pills: [Pill] = []
    var shownAt = Date()
    var heldAtShow = Set<UInt16>()   // Return, Enter, Space that were already down when the card showed

    func role(of index: Int) -> Role {
        if index == 0 { return .no }
        return index == buttons.count - 1 ? .yes : .always
    }

    var assistive: Bool { NSWorkspace.shared.isVoiceOverEnabled || NSWorkspace.shared.isSwitchControlEnabled }

    func facts(_ pill: Pill, via: Via, event: NSEvent?, downEvent: NSEvent?) -> PressFacts {
        var f = PressFacts()
        f.role = pill.role
        f.via = via
        f.sinceShownMs = Date().timeIntervalSince(shownAt) * 1000
        f.assistive = assistive
        if let e = event {
            f.isRepeat = e.type == .keyDown && e.isARepeat
            // (a key still down when the card showed counts for two seconds; its release may never reach the card)
            f.keyHeldAtShow = e.type == .keyDown && heldAtShow.contains(e.keyCode) && f.sinceShownMs < 2000
            // a click is a down and an up: both must be hardware
            let events = [e] + (downEvent.map { [$0] } ?? [])
            let cg = events.compactMap { $0.cgEvent }
            f.hasEvent = cg.count == events.count
            if f.hasEvent {
                let pids = cg.map { $0.getIntegerValueField(.eventSourceUnixProcessID) }
                let states = cg.map { $0.getIntegerValueField(.eventSourceStateID) }
                f.sourcePID = pids.first { $0 != 0 } ?? 0
                f.sourceState = states.first { $0 != 1 } ?? 1
            }
        }
        return f
    }

    /// The one door for every press. Returns the verdict (the process ends on .answer).
    @discardableResult
    func activate(_ pill: Pill, via: Via, event: NSEvent?, downEvent: NSEvent?) -> Verdict {
        let f = facts(pill, via: via, event: event, downEvent: downEvent)
        let v = decidePress(f)
        switch v {
        case .answer:
            answer(pill.title)
        case .ignore(let why):
            FileHandle.standardError.write("handry-dialog: ignored \(f.role.rawValue) via \(via.rawValue): \(why)\n".data(using: .utf8)!)
        case .refuse(let why):
            FileHandle.standardError.write("handry-dialog: refused \(f.role.rawValue) via \(via.rawValue): \(why) (pid=\(f.sourcePID) state=\(f.sourceState) event=\(f.hasEvent))\n".data(using: .utf8)!)
            showRefusal()
        }
        return v
    }

    func showRefusal() {
        refusal.isHidden = false
        let size = stack.fittingSize
        var frame = card.frame
        let top = frame.maxY
        frame.size = size
        frame.origin.y = top - size.height
        card.setFrame(frame, display: true, animate: true)
    }

    func keyReleased(_ code: UInt16) { heldAtShow.remove(code) }

    /// Return / Enter: the first button ("No") in a question; Space: the focused button. true = handled here.
    func keyPressed(_ e: NSEvent) -> Bool {
        switch e.keyCode {
        case 36, 76:
            guard kind == "confirm" else { return false }
            let f = facts(pills[0], via: .key, event: e, downEvent: nil)
            if case .answer = decidePress(f) { answer(buttons[0]) }
            return true
        case 49:
            guard let pill = card.firstResponder as? Pill else { return false }
            activate(pill, via: .key, event: e, downEvent: nil)
            return true
        default:
            return false
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let width: CGFloat = 400
        let title = NSTextField(labelWithString: heading)
        title.font = .systemFont(ofSize: 12, weight: .semibold)
        title.textColor = NSColor.white.withAlphaComponent(0.55)
        let head = NSStackView(views: [Mark(), title])
        head.spacing = 8

        let text = NSTextField(wrappingLabelWithString: message)
        text.font = .systemFont(ofSize: 13.5)
        text.textColor = NSColor.white.withAlphaComponent(0.92)
        text.preferredMaxLayoutWidth = width - 40
        text.isSelectable = false

        pills = buttons.enumerated().map { i, name -> Pill in
            let p = Pill(name, main: i == buttons.count - 1)
            p.owner = self
            p.role = role(of: i)
            p.setContentHuggingPriority(.required, for: .horizontal)
            return p
        }
        // a question: Enter means the first button ("Hayır"), as in the old dialog (now handled in keyPressed, with the
        // same stray-key rules as every key); waiting: Enter does nothing
        let spacer = NSView()
        spacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        let row = NSStackView(views: [spacer] + pills)
        row.spacing = 8

        // shown (and the card grows) only when a press by another program was refused; the words come from Node
        let line = ProcessInfo.processInfo.environment["HANDRY_DIALOG_REFUSED"]
            ?? (Locale.preferredLanguages.first?.hasPrefix("tr") == true
                ? "Bu düğmeye fareyle ya da klavyeyle bas; başka bir program basamaz."
                : "Press this button with the mouse or the keyboard; another program can't.")
        refusal = NSTextField(wrappingLabelWithString: line)
        refusal.font = .systemFont(ofSize: 12)
        refusal.textColor = NSColor(calibratedRed: 1, green: 0.78, blue: 0.4, alpha: 1)
        refusal.preferredMaxLayoutWidth = width - 40
        refusal.isSelectable = false
        refusal.isHidden = true

        stack = NSStackView(views: [head, text, row, refusal])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 16, left: 20, bottom: 16, right: 16)
        stack.setCustomSpacing(16, after: text)
        row.translatesAutoresizingMaskIntoConstraints = false
        row.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -36).isActive = true
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.widthAnchor.constraint(equalToConstant: width).isActive = true

        let glass = NSVisualEffectView()
        glass.material = .hudWindow
        glass.blendingMode = .behindWindow
        glass.state = .active
        glass.appearance = NSAppearance(named: .darkAqua)
        glass.wantsLayer = true
        glass.layer?.cornerRadius = 18
        glass.layer?.cornerCurve = .continuous
        glass.layer?.masksToBounds = true
        glass.layer?.borderWidth = 0.5
        glass.layer?.borderColor = NSColor.white.withAlphaComponent(0.14).cgColor
        glass.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: glass.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: glass.trailingAnchor),
            stack.topAnchor.constraint(equalTo: glass.topAnchor),
            stack.bottomAnchor.constraint(equalTo: glass.bottomAnchor)
        ])
        let size = stack.fittingSize

        for code: UInt16 in [36, 76, 49] where CGEventSource.keyState(.hidSystemState, key: CGKeyCode(code)) { heldAtShow.insert(code) }
        card = Card(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        card.owner = self
        card.contentView = glass
        card.isOpaque = false
        card.backgroundColor = .clear
        card.hasShadow = true
        card.level = NSWindow.Level(rawValue: NSWindow.Level.statusBar.rawValue + 2)
        card.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        card.hidesOnDeactivate = false
        card.isMovableByWindowBackground = true

        let place = spot(for: size)
        card.setFrame(place.offsetBy(dx: 0, dy: 10), display: false)
        card.alphaValue = 0
        card.orderFrontRegardless()
        shownAt = Date()
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0.24
            ctx.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.9, 0.25, 1)
            card.animator().setFrame(place, display: true)
            card.animator().alphaValue = 1
        }
        if kind == "confirm" { NSSound(named: "Tink")?.play() }
        DispatchQueue.main.asyncAfter(deadline: .now() + max(1, seconds)) { answer("timeout") }
    }

    /// Top middle of the screen the mouse is on: under the notch or the menu bar, or under Handry's bar when
    /// that is open there.
    func spot(for size: NSSize) -> NSRect {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) } ?? NSScreen.main ?? NSScreen.screens[0]
        var mid = screen.frame.midX
        var top = screen.frame.maxY - max(screen.frame.maxY - screen.visibleFrame.maxY, 24)
        if #available(macOS 12.0, *), screen.safeAreaInsets.top > 0, let l = screen.auxiliaryTopLeftArea, let r = screen.auxiliaryTopRightArea {
            mid = (l.maxX + r.minX) / 2
            top = screen.frame.maxY - screen.safeAreaInsets.top
        }
        // Handry's bar: its window hangs from the top of this screen, one level over the menu bar
        let barLevel = Int(CGWindowLevelForKey(.statusWindow)) + 1
        let primaryTop = NSScreen.screens.first?.frame.maxY ?? screen.frame.maxY
        if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {
            for w in list where (w[kCGWindowLayer as String] as? Int) == barLevel && (w[kCGWindowOwnerName as String] as? String).map({ $0.hasPrefix("Handry") || $0 == "JEVIS" }) == true {
                guard let b = w[kCGWindowBounds as String] as? [String: CGFloat], let x = b["X"], let y = b["Y"], let bw = b["Width"], let bh = b["Height"] else { continue }
                let frame = NSRect(x: x, y: primaryTop - y - bh, width: bw, height: bh) // window bounds count from the top
                if frame.intersects(screen.frame) { top = min(top, frame.minY) }
            }
        }
        return NSRect(x: mid - size.width / 2, y: top - 10 - size.height, width: size.width, height: size.height)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = Dialog()
app.delegate = delegate
app.run()
