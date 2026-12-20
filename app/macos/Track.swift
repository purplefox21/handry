// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Pinned labels (screen_draw pin: true): a short text (a name, a score) in a dark tag above what it is on, that
// stays until it is removed and can follow what it is on. hands/overlay.js writes ~/.jevis/pins.json (atomically);
// this draws the labels on the overlay's layers (app/macos/Overlay.swift) and says how each one is doing in
// ~/.jevis/pins-state.json. The user's clicks and typing don't take them away (unlike the other drawings).
//
// What a label follows:
//   face    the face nearest its point (Vision's face rectangles: positions only, no recognition of anyone;
//           the names come from the user),
//   thing   whatever is at its point (Vision's object tracker on the window's pixels),
//   control the control at its point (its accessibility frame, a few times a second),
//   nothing it stays where it was put and moves with its window.
// Faces and things are tracked here, in the app, on a ScreenCaptureKit stream of the one window under the label
// (only that window: Handry's own layers are not in it), about 640 px on its long side and 15 frames a second, only
// while at least one following label is on that window. The app already holds the Screen Recording permission the
// desktop helper uses (the helper runs under the app), so nothing new is asked: and without it (checked with
// CGPreflightScreenCaptureAccess, which never asks) nothing is captured and the label stays where it was put. No
// camera; no frame is kept or written anywhere.
// A label goes with remove / clear (the file), the emergency stop (~/.jevis/STOP), its window or app closing, Handry
// quitting, 20 s without what it follows, and its time (30 min after it was last pinned or updated).
import Cocoa
import QuartzCore
import Vision
import ScreenCaptureKit
import CoreMedia
import CoreVideo
import ApplicationServices

private func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

// MARK: - Smoothing, the lost/found state, faces to labels (no screen: tested by --test-track)

/// Smooths a followed box: small moves (jitter) weigh little, bigger ones more, so a still label doesn't tremble
/// and a moving one doesn't lag; a jump of more than snapAt box sizes (a cut, the window jumped) snaps at once.
struct BoxSmoother {
    private(set) var box: CGRect?
    var snapAt: CGFloat = 1.5

    mutating func feed(_ b: CGRect) -> CGRect {
        guard let old = box else { box = b; return b }
        let size = max(old.width, old.height, 1)
        let jump = hypot(b.midX - old.midX, b.midY - old.midY)
        if jump > snapAt * size { box = b; return b }
        let a = min(0.9, 0.35 + 4 * jump / size)
        let s: CGFloat = 0.25 // the size changes slowly
        let w = old.width + (b.width - old.width) * s, h = old.height + (b.height - old.height) * s
        let cx = old.midX + (b.midX - old.midX) * a, cy = old.midY + (b.midY - old.midY) * a
        let next = CGRect(x: cx - w / 2, y: cy - h / 2, width: w, height: h)
        box = next
        return next
    }

    mutating func reset() { box = nil }
}

/// A following label's state, frame by frame: searching (not found yet: shown where it was put), shown, hidden
/// (lost for more than a second: faded out), gone (lost, or never found, for 20 s: taken away).
struct FollowState {
    enum Phase: String { case searching, shown, hidden, gone }
    static let hideAfter = 1000.0
    static let goneAfter = 20000.0
    private(set) var phase = Phase.searching
    private(set) var lostSince: Double?
    private(set) var everFound = false

    init(at t: Double) { lostSince = t }

    /// One look at time t (ms): found or not. True when the phase changed.
    mutating func step(found: Bool, at t: Double) -> Bool {
        let before = phase
        if found {
            lostSince = nil
            everFound = true
            phase = .shown
        } else {
            let since = lostSince ?? t
            lostSince = since
            if t - since > FollowState.goneAfter { phase = .gone } else if t - since > FollowState.hideAfter, everFound { phase = .hidden }
        }
        return phase != before
    }

    var lostMs: Double { lostSince.map { nowMs() - $0 } ?? 0 }
}

/// Which face each face label takes. A label that had a face takes the one nearest its last place (farther once it
/// has been lost a while: the person came back), before the new labels take the face nearest their point.
/// A face goes to one label only. Boxes and points in the same space (global top-left points).
enum FaceMatch {
    struct Want { let key: String; let last: CGRect?; let anchor: CGPoint; let lostMs: Double }

    static func assign(_ wants: [Want], faces: [CGRect]) -> [String: Int] {
        var pairs: [(d: CGFloat, key: String, face: Int, tier: Int)] = []
        for w in wants {
            for (i, f) in faces.enumerated() {
                if let last = w.last {
                    let d = hypot(f.midX - last.midX, f.midY - last.midY)
                    if d <= max(last.width, f.width) * (w.lostMs > 1000 ? 4 : 1.6) { pairs.append((d, w.key, i, 0)) }
                } else {
                    // the point may be on the face or above the head (where the label goes)
                    let d = hypot(f.midX - w.anchor.x, f.midY - w.anchor.y)
                    if d <= max(f.width, f.height) * 2.5 { pairs.append((d, w.key, i, 1)) }
                }
            }
        }
        pairs.sort { $0.tier != $1.tier ? $0.tier < $1.tier : $0.d < $1.d }
        var out: [String: Int] = [:]
        var used = Set<Int>()
        for p in pairs where out[p.key] == nil && !used.contains(p.face) {
            out[p.key] = p.face
            used.insert(p.face)
        }
        return out
    }
}

/// Vision's object tracker for one thing: its box in each frame (normalized, bottom-left) and how sure it is.
/// Below 0.3 it counts as not found, and the last sure box is kept to look from.
final class ThingTrack {
    private var last: VNDetectedObjectObservation
    private let handler = VNSequenceRequestHandler()
    static let sure: Float = 0.3

    init(normalized box: CGRect) {
        last = VNDetectedObjectObservation(boundingBox: box)
    }

    func step(_ frame: CVPixelBuffer) -> (box: CGRect, confidence: Float)? {
        let r = VNTrackObjectRequest(detectedObjectObservation: last)
        r.trackingLevel = .accurate
        do { try handler.perform([r], on: frame) } catch { return nil }
        guard let o = r.results?.first as? VNDetectedObjectObservation else { return nil }
        if o.confidence >= ThingTrack.sure { last = o }
        return (o.boundingBox, o.confidence)
    }
}

// MARK: - One window's frames

/// Follows the faces and things of the labels on one window: a ScreenCaptureKit stream of that window (no stream in
/// the test), Vision on each new frame on its own queue, the results on the main thread. Boxes are global top-left
/// points: the window's frame (kept up to date by PinBoard) maps the frame's normalized boxes onto the screen.
final class WindowFollower: NSObject, SCStreamOutput, SCStreamDelegate {
    enum Kind { case face, thing }
    let windowID: CGWindowID
    let queue = DispatchQueue(label: "studio.handry.track", qos: .userInteractive)
    private let lock = NSLock()
    private var frameNow: CGRect
    // only on queue
    private var faces: [String: (anchor: CGPoint, last: CGRect?, lostSince: Double?)] = [:]
    private var things: [String: (start: CGRect, track: ThingTrack?)] = [:]
    private var stream: SCStream?
    private var streamSize = CGSize.zero
    /// The keys of the labels on this window (main thread).
    private(set) var keys = Set<String>()
    /// Each new frame: label key → its target's box, or nil when it was not found in that frame (main thread).
    var onResults: ([String: CGRect?]) -> Void = { _ in }
    var onStopped: () -> Void = {}
    var clock: () -> Double = nowMs
    // what it cost (on queue): frames looked at and the time Vision took
    private(set) var frames = 0
    private(set) var busyMs = 0.0
    /// The last thing confidences (test).
    private(set) var lastConfidence: [String: Float] = [:]

    init(windowID: CGWindowID, frame: CGRect) {
        self.windowID = windowID
        frameNow = frame
    }

    var window: CGRect {
        get { lock.lock(); defer { lock.unlock() }; return frameNow }
        set { lock.lock(); frameNow = newValue; lock.unlock() }
    }

    func add(key: String, kind: Kind, box: CGRect) {
        keys.insert(key)
        queue.async {
            switch kind {
            case .face: self.faces[key] = (CGPoint(x: box.midX, y: box.midY), nil, nil)
            case .thing: self.things[key] = (box, nil)
            }
        }
    }

    func remove(key: String) {
        keys.remove(key)
        queue.async {
            self.faces[key] = nil
            self.things[key] = nil
        }
    }

    /// One frame of the window (call on queue): every label's box in it.
    func process(_ frame: CVPixelBuffer, window w: CGRect) -> [String: CGRect?] {
        let started = nowMs()
        defer { frames += 1; busyMs += nowMs() - started }
        var out: [String: CGRect?] = [:]
        guard w.width > 0, w.height > 0 else { return out }
        let toScreen = { (n: CGRect) -> CGRect in
            CGRect(x: w.minX + n.minX * w.width, y: w.minY + (1 - n.maxY) * w.height, width: n.width * w.width, height: n.height * w.height)
        }
        let toFrame = { (g: CGRect) -> CGRect in
            CGRect(x: (g.minX - w.minX) / w.width, y: 1 - (g.maxY - w.minY) / w.height, width: g.width / w.width, height: g.height / w.height)
        }
        if !faces.isEmpty {
            let request = VNDetectFaceRectanglesRequest()
            var found: [CGRect] = []
            if (try? VNImageRequestHandler(cvPixelBuffer: frame, options: [:]).perform([request])) != nil {
                found = (request.results ?? []).map { toScreen($0.boundingBox) }
            }
            let t = clock()
            let wants = faces.map { FaceMatch.Want(key: $0.key, last: $0.value.last, anchor: $0.value.anchor, lostMs: $0.value.lostSince.map { t - $0 } ?? 0) }
            let pick = FaceMatch.assign(wants, faces: found)
            for key in Array(faces.keys) {
                if let i = pick[key] {
                    faces[key]?.last = found[i]
                    faces[key]?.lostSince = nil
                    out[key] = found[i]
                } else {
                    if faces[key]?.lostSince == nil { faces[key]?.lostSince = t }
                    out.updateValue(nil, forKey: key)
                }
            }
        }
        for key in Array(things.keys) {
            guard var thing = things[key] else { continue }
            if thing.track == nil {
                let n = toFrame(thing.start)
                thing.track = ThingTrack(normalized: n.intersection(CGRect(x: 0, y: 0, width: 1, height: 1)))
                things[key] = thing
            }
            if let r = thing.track?.step(frame), r.confidence >= ThingTrack.sure {
                lastConfidence[key] = r.confidence
                out[key] = toScreen(r.box)
            } else {
                lastConfidence[key] = 0
                out.updateValue(nil, forKey: key)
            }
        }
        return out
    }

    // MARK: The stream

    /// The stream's size for a window: its own shape, at most 640 px on the long side.
    static func streamSize(for frame: CGRect) -> CGSize {
        let k = min(1, 640 / max(frame.width, frame.height, 1))
        return CGSize(width: max(32, (frame.width * k).rounded()), height: max(32, (frame.height * k).rounded()))
    }

    private func configuration(_ size: CGSize) -> SCStreamConfiguration {
        let c = SCStreamConfiguration()
        c.width = Int(size.width)
        c.height = Int(size.height)
        c.minimumFrameInterval = CMTime(value: 1, timescale: 15)
        c.pixelFormat = kCVPixelFormatType_32BGRA
        c.showsCursor = false
        c.queueDepth = 3
        if #available(macOS 14.0, *) { c.scalesToFit = true }
        return c
    }

    /// Starts looking at the window (only call when CGPreflightScreenCaptureAccess() is true: it never asks).
    func start(_ done: @escaping (Bool) -> Void) {
        let id = windowID
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { [weak self] content, _ in
            DispatchQueue.main.async {
                guard let self, let w = content?.windows.first(where: { $0.windowID == id }) else { return done(false) }
                let size = WindowFollower.streamSize(for: w.frame)
                let s = SCStream(filter: SCContentFilter(desktopIndependentWindow: w), configuration: self.configuration(size), delegate: self)
                do { try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.queue) } catch { return done(false) }
                self.stream = s
                self.streamSize = size
                s.startCapture { error in DispatchQueue.main.async { done(error == nil) } }
            }
        }
    }

    /// The window changed size: the stream keeps its shape.
    func resized(to frame: CGRect) {
        let size = WindowFollower.streamSize(for: frame)
        guard let stream, abs(size.width - streamSize.width) > 4 || abs(size.height - streamSize.height) > 4 else { return }
        streamSize = size
        stream.updateConfiguration(configuration(size)) { _ in }
    }

    func stop() {
        stream?.stopCapture { _ in }
        stream = nil
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sample.isValid, let frame = CMSampleBufferGetImageBuffer(sample) else { return }
        // only new pictures (an idle frame repeats the last one)
        if let info = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let raw = info.first?[.status] as? Int, let status = SCFrameStatus(rawValue: raw), status != .complete { return }
        let results = process(frame, window: window)
        DispatchQueue.main.async { self.onResults(results) }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        DispatchQueue.main.async { self.stream = nil; self.onStopped() }
    }
}

// MARK: - The labels

final class PinLabel {
    let id: String
    var v: String
    var text: String
    let follow: String   // "face" | "thing" | "control" | ""
    let app: String?
    let line: Bool
    var until: Double
    var target: CGRect   // what it is on now (global top-left points)
    var pid: pid_t = 0
    var windowID: CGWindowID = 0
    var windowFrame = CGRect.zero
    var onScreen = true
    var ax: AXUIElement?
    var state: FollowState
    var smoother = BoxSmoother()
    var found: Bool?     // the last look found it (nil: nothing to follow, or not looked yet)
    var size = CGSize.zero
    let tag = CALayer()
    let words = CATextLayer()
    let stem = CAShapeLayer()

    init(id: String, v: String, text: String, rect: CGRect, follow: String, app: String?, line: Bool, until: Double, at t: Double) {
        self.id = id
        self.v = v
        self.text = text
        self.follow = follow
        self.app = app
        self.line = line
        self.until = until
        target = rect
        state = FollowState(at: t)
    }

    var follows: Bool { follow == "face" || follow == "thing" }
}

/// The pinned labels: read from pins.json, drawn on the overlay's layers, followed, and told about in pins-state.json.
final class PinBoard {
    static let gap: CGFloat = 8
    weak var overlay: Overlay?
    /// false in the test: no stream, no accessibility, no window list.
    let live: Bool
    private let pinsFile: String, stateFile: String, stopFile: String
    private(set) var labels: [String: PinLabel] = [:]
    private(set) var gone: [String: (v: String, reason: String, at: Double)] = [:]
    private var followers: [CGWindowID: WindowFollower] = [:]
    private var pinsStamp: Date?
    private var stopStamp: Date?
    private let started = Date()
    private var lastWindows = 0.0, lastControls = 0.0, stateAt = 0.0
    private var stateDirty = false, stateUrgent = false
    private(set) var capture = "unknown"
    var clock: () -> Double = nowMs

    init(overlay: Overlay?, home: String, live: Bool = true) {
        self.overlay = overlay
        self.live = live
        pinsFile = (home as NSString).appendingPathComponent("pins.json")
        stateFile = (home as NSString).appendingPathComponent("pins-state.json")
        stopFile = (home as NSString).appendingPathComponent("STOP")
        // labels don't outlive the app: none from before it started, none after it quits
        try? FileManager.default.removeItem(atPath: pinsFile)
        try? FileManager.default.removeItem(atPath: stateFile)
        stopStamp = modDate(stopFile)
        if live {
            NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: .main) { [weak self] _ in self?.quit() }
        }
    }

    private func modDate(_ path: String) -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date
    }

    /// Called by the overlay's timer (about 8 times a second).
    func tick() {
        let t = clock()
        if let m = modDate(stopFile), m != stopStamp {
            stopStamp = m
            if m > started { for id in Array(labels.keys) { drop(id, "stopped") } }
        }
        let m = modDate(pinsFile)
        if m != pinsStamp { pinsStamp = m; read() }
        for l in Array(labels.values) where l.until < t { drop(l.id, "time") }
        if live, t - lastWindows > 200 { lastWindows = t; checkWindows() }
        if live, t - lastControls > 200 { lastControls = t; pollControls() }
        if stateDirty, stateUrgent || t - stateAt > 250 { writeState() }
    }

    /// pins.json → the labels: new ones added, a new v (pinned again) replaces, new text redrawn, missing ones go.
    func read() {
        var list: [[String: Any]] = []
        if let data = FileManager.default.contents(atPath: pinsFile),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            list = json["labels"] as? [[String: Any]] ?? []
        }
        let t = clock()
        var seen = Set<String>()
        for e in list {
            guard let id = e["id"] as? String, let v = e["v"] as? String else { continue }
            if let g = gone[id], g.v == v { continue }
            let until = (e["until"] as? NSNumber)?.doubleValue ?? 0
            guard until > t else { if labels[id] != nil { drop(id, "time") }; continue }
            seen.insert(id)
            let text = e["text"] as? String ?? ""
            if let l = labels[id], l.v == v {
                l.until = until
                if l.text != text { l.text = text; render(l); place(l) }
                continue
            }
            if labels[id] != nil { remove(id) }
            let r = e["rect"] as? [String: Any] ?? [:]
            let num = { (k: String) -> CGFloat in CGFloat((r[k] as? NSNumber)?.doubleValue ?? 0) }
            add(PinLabel(id: id, v: v, text: text, rect: CGRect(x: num("x"), y: num("y"), width: max(4, num("w")), height: max(4, num("h"))),
                         follow: e["follow"] as? String ?? "", app: e["app"] as? String, line: e["line"] as? Bool ?? false, until: until, at: t))
        }
        for id in Array(labels.keys) where !seen.contains(id) { remove(id) }
    }

    private func add(_ l: PinLabel) {
        labels[l.id] = l
        if live {
            let center = CGPoint(x: l.target.midX, y: l.target.midY)
            if let w = PinBoard.windowUnder(center) {
                l.pid = w.pid
                l.windowID = w.id
                l.windowFrame = w.frame
            } else if let app = l.app, let running = NSWorkspace.shared.runningApplications.first(where: { $0.localizedName == app }) {
                l.pid = running.processIdentifier
            }
        }
        render(l)
        switch l.follow {
        case "face", "thing":
            if !live {
                break
            } else if !CGPreflightScreenCaptureAccess() {
                capture = "denied"
                l.found = false
            } else if l.windowID == 0 {
                capture = "ok"
                l.found = false
            } else {
                capture = "ok"
                follower(for: l).add(key: l.id, kind: l.follow == "face" ? .face : .thing, box: l.target)
            }
        case "control":
            if live, l.pid != 0, AXIsProcessTrusted() {
                let app = AXUIElementCreateApplication(l.pid)
                AXUIElementSetMessagingTimeout(app, 0.25)
                var el: AXUIElement?
                if AXUIElementCopyElementAtPosition(app, Float(l.target.midX), Float(l.target.midY), &el) == .success, let el {
                    AXUIElementSetMessagingTimeout(el, 0.25)
                    l.ax = el
                }
            }
            l.found = l.ax != nil
            if l.found == true, let f = frame(of: l.ax!) { l.target = f; _ = l.state.step(found: true, at: clock()) }
        default:
            break
        }
        place(l)
        fade(l)
        mark(urgent: true)
    }

    private func follower(for l: PinLabel) -> WindowFollower {
        if let f = followers[l.windowID] { return f }
        let f = WindowFollower(windowID: l.windowID, frame: l.windowFrame)
        let id = l.windowID
        f.onResults = { [weak self] r in self?.took(r) }
        f.onStopped = { [weak self] in
            // the stream ended by itself (the window went, capture was taken away): the labels stay where they are
            guard let self, let f = self.followers.removeValue(forKey: id) else { return }
            for key in f.keys { self.labels[key]?.found = false }
            self.mark(urgent: false)
        }
        followers[id] = f
        f.start { [weak self] ok in
            guard let self, !ok, let f = self.followers[id] else { return }
            f.stop()
            self.followers[id] = nil
            for key in f.keys { self.labels[key]?.found = false }
            self.mark(urgent: true)
        }
        return f
    }

    /// One frame's boxes: the labels move (smoothed), fade when lost, go after 20 s lost.
    func took(_ results: [String: CGRect?]) {
        let t = clock()
        for (key, box) in results {
            guard let l = labels[key] else { continue }
            let first = l.found == nil
            l.found = box != nil
            let changed = l.state.step(found: box != nil, at: t)
            if l.state.phase == .gone { drop(key, "lost"); continue }
            if let box { l.target = l.smoother.feed(box) }
            place(l)
            if changed { fade(l) }
            if changed || first { mark(urgent: first) }
        }
    }

    /// Windows: where they are now (labels and frames go with them), whether they are on the screen, still there.
    private func checkWindows() {
        let ids = Set(labels.values.map { $0.windowID }).subtracting([0])
        for id in ids {
            let info = (CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]])?.first
            guard let info, let b = info[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: b as CFDictionary) else {
                for l in labels.values where l.windowID == id { drop(l.id, "window") }
                continue
            }
            let onScreen = info[kCGWindowIsOnscreen as String] as? Bool ?? false
            for l in labels.values where l.windowID == id {
                let old = l.windowFrame
                l.windowFrame = frame
                // a label on nothing moves with its window
                if l.follow.isEmpty, old != frame { l.target = l.target.offsetBy(dx: frame.minX - old.minX, dy: frame.minY - old.minY) }
                let wasOn = l.onScreen
                l.onScreen = onScreen
                if old != frame || wasOn != onScreen { place(l); fade(l) }
            }
            if let f = followers[id] {
                if f.window.size != frame.size { f.resized(to: frame) }
                f.window = frame
            }
        }
        for l in Array(labels.values) where l.pid != 0 && NSRunningApplication(processIdentifier: l.pid) == nil { drop(l.id, "app") }
        // a label with only an app name: gone with the app
        for l in Array(labels.values) where l.pid == 0 && l.app != nil {
            if !NSWorkspace.shared.runningApplications.contains(where: { $0.localizedName == l.app }) { drop(l.id, "app") }
        }
    }

    private func frame(of el: AXUIElement) -> CGRect? {
        var p: CFTypeRef?, s: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &p) == .success,
              AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &s) == .success,
              let p, let s, CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
        var point = CGPoint.zero, size = CGSize.zero
        AXValueGetValue(p as! AXValue, .cgPoint, &point)
        AXValueGetValue(s as! AXValue, .cgSize, &size)
        return size.width > 0 && size.height > 0 ? CGRect(origin: point, size: size) : nil
    }

    /// Controls: their frames now; scrolled out of their window or gone counts as lost.
    private func pollControls() {
        let t = clock()
        for l in Array(labels.values) where l.follow == "control" {
            guard let el = l.ax else { continue }
            var f = frame(of: el)
            if let r = f, l.windowFrame != .zero, !l.windowFrame.intersects(r) { f = nil }
            l.found = f != nil
            let changed = l.state.step(found: f != nil, at: t)
            if l.state.phase == .gone { drop(l.id, "lost"); continue }
            if let f, f != l.target { l.target = f; place(l) }
            if changed { fade(l); mark(urgent: false) }
        }
    }

    // MARK: Drawing

    /// The tag: the note's look (dark box, thin light edge, white type), compact for a short name.
    private func render(_ l: PinLabel) {
        let font = NSFont.systemFont(ofSize: 14, weight: .semibold)
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        para.lineSpacing = 1
        let text = NSAttributedString(string: l.text, attributes: [.font: font, .foregroundColor: NSColor.white.withAlphaComponent(0.95), .paragraphStyle: para])
        let bound = text.boundingRect(with: CGSize(width: 280, height: 400), options: [.usesLineFragmentOrigin, .usesFontLeading])
        let padX: CGFloat = 10, padY: CGFloat = 5
        l.size = CGSize(width: ceil(bound.width) + 2 * padX, height: ceil(bound.height) + 2 * padY)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        l.tag.bounds = CGRect(origin: .zero, size: l.size)
        l.tag.backgroundColor = NSColor(white: 0.07, alpha: 0.9).cgColor
        l.tag.cornerRadius = min(10, l.size.height / 2)
        l.tag.cornerCurve = .continuous
        l.tag.borderWidth = 0.5
        l.tag.borderColor = NSColor.white.withAlphaComponent(0.16).cgColor
        l.tag.shadowColor = NSColor.black.cgColor
        l.tag.shadowOpacity = 0.35
        l.tag.shadowRadius = 8
        l.tag.shadowOffset = CGSize(width: 0, height: -2)
        l.words.string = text
        l.words.isWrapped = true
        l.words.frame = CGRect(x: padX, y: padY - 1, width: l.size.width - 2 * padX, height: ceil(bound.height) + 2)
        if l.words.superlayer == nil { l.tag.addSublayer(l.words) }
        l.stem.strokeColor = NSColor.white.withAlphaComponent(0.7).cgColor
        l.stem.lineWidth = 1
        l.stem.fillColor = nil
        CATransaction.commit()
    }

    /// Above what it is on (a face's box is brows to chin: the head's top is about half a face higher), centered;
    /// under it when there is no room above; always on the screen and under the menu bar / notch.
    func place(_ l: PinLabel) {
        let r = l.target
        let top = l.follow == "face" && l.found != nil ? r.minY - r.height * 0.45 : r.minY
        guard let overlay, let spot = overlay.layerPlace(CGPoint(x: r.midX, y: top)) else { return }
        let s = spot.screen // global top-left
        var y = top - PinBoard.gap - l.size.height
        if y < s.minY + spot.topInset + 4 { y = r.maxY + PinBoard.gap }
        y = max(s.minY + spot.topInset + 4, min(s.maxY - l.size.height - 8, y))
        let x = max(s.minX + 8, min(s.maxX - l.size.width - 8, r.midX - l.size.width / 2))
        let local = CGRect(x: x - s.minX, y: s.maxY - y - l.size.height, width: l.size.width, height: l.size.height)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        if l.tag.superlayer !== spot.root {
            l.stem.removeFromSuperlayer()
            spot.root.addSublayer(l.stem)
            spot.root.addSublayer(l.tag)
            l.words.contentsScale = spot.scale
        }
        l.tag.frame = local
        if l.line {
            let p = CGMutablePath()
            let below = y > r.minY
            p.move(to: CGPoint(x: local.midX, y: below ? local.maxY : local.minY))
            p.addLine(to: CGPoint(x: r.midX - s.minX, y: s.maxY - (below ? r.maxY : r.minY)))
            l.stem.path = p
        } else {
            l.stem.path = nil
        }
        CATransaction.commit()
    }

    /// Shown (searching a little dimmer), hidden when lost for a second or its window is not on the screen.
    private func fade(_ l: PinLabel) {
        let to: Float = !l.onScreen ? 0 : l.state.phase == .hidden ? 0 : l.follows && l.state.phase == .searching ? 0.75 : 1
        guard l.tag.opacity != to else { return }
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.25)
        l.tag.opacity = to
        l.stem.opacity = to
        CATransaction.commit()
    }

    /// Re-attach the layers after the screens changed (the overlay built new layers).
    func reattach() {
        for l in labels.values {
            l.tag.removeFromSuperlayer()
            l.stem.removeFromSuperlayer()
            place(l)
        }
    }

    // MARK: Going

    /// Taken away by the app (lost, window or app closed, stopped, time): told in the state file so the tool can say it.
    func drop(_ id: String, _ reason: String) {
        guard let l = labels[id] else { return }
        gone[id] = (l.v, reason, clock())
        remove(id)
        mark(urgent: true)
    }

    /// Off the screen (and out of its window's stream; the stream stops when no label is left on it).
    private func remove(_ id: String) {
        guard let l = labels.removeValue(forKey: id) else { return }
        if let f = followers[l.windowID], f.keys.contains(id) {
            f.remove(key: id)
            if f.keys.isEmpty { f.stop(); followers[l.windowID] = nil }
        }
        let layers: [CALayer] = [l.tag, l.stem]
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.3)
        CATransaction.setCompletionBlock { layers.forEach { $0.removeFromSuperlayer() } }
        layers.forEach { $0.opacity = 0 }
        CATransaction.commit()
        mark(urgent: false)
    }

    /// Emergency stop from the app itself (⌥Esc writes STOP too; this is for callers that want it at once).
    func clearAll(_ reason: String = "stopped") {
        for id in Array(labels.keys) { drop(id, reason) }
        writeState()
    }

    private func quit() {
        for f in followers.values { f.stop() }
        followers = [:]
        try? FileManager.default.removeItem(atPath: pinsFile)
        try? FileManager.default.removeItem(atPath: stateFile)
    }

    // MARK: State

    private func mark(urgent: Bool) {
        stateDirty = true
        stateUrgent = stateUrgent || urgent
    }

    /// pins-state.json: { at, capture, labels: { id: { v, phase, found, follow, gone? } } } (gone ones for 10 min).
    func writeState() {
        let t = clock()
        stateDirty = false
        stateUrgent = false
        stateAt = t
        gone = gone.filter { t - $0.value.at < 600_000 }
        var out: [String: Any] = [:]
        for (id, g) in gone { out[id] = ["v": g.v, "gone": g.reason, "at": Int(g.at)] }
        for l in labels.values {
            var e: [String: Any] = ["v": l.v, "phase": l.follow.isEmpty ? "fixed" : l.state.phase.rawValue, "follow": l.follow]
            if let f = l.found { e["found"] = f }
            if !l.onScreen { e["offScreen"] = true }
            out[l.id] = e
        }
        let json: [String: Any] = ["at": Int(t), "capture": capture, "labels": out]
        guard let data = try? JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]) else { return }
        try? data.write(to: URL(fileURLWithPath: stateFile), options: .atomic)
    }

    // MARK: Windows

    /// The front window at a global top-left point that is not Handry's own: its number, owner and frame.
    static func windowUnder(_ p: CGPoint) -> (id: CGWindowID, pid: pid_t, frame: CGRect)? {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else { return nil }
        let me = getpid()
        for w in list {
            guard (w[kCGWindowLayer as String] as? Int) == 0,
                  let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != me,
                  (w[kCGWindowAlpha as String] as? Double ?? 1) > 0.01,
                  let b = w[kCGWindowBounds as String] as? NSDictionary,
                  let r = CGRect(dictionaryRepresentation: b as CFDictionary), r.contains(p),
                  let id = w[kCGWindowNumber as String] as? CGWindowID else { continue }
            return (id, pid, r)
        }
        return nil
    }
}

// MARK: - Test

extension PinBoard {
    /// Handry --test-track <dir>: the tracker on frames made here (a textured square moving over a textured
    /// background: no window, no screen capture, no camera, no permission), the smoothing, the lost/found state on a
    /// made-up clock, faces to labels with made-up boxes, the face detector on a face drawn here, and the board
    /// reading a pins.json in <dir> (no layers, no window list). One JSON line; exits 1 when something is wrong.
    static func runTest(dir: String) -> Never {
        var out: [String: Any] = [:]
        var ok = true
        func check(_ name: String, _ good: Bool, _ info: Any) {
            out[name] = ["ok": good, "info": info]
            ok = ok && good
        }

        // 1. The thing tracker on made-up frames (640 × 400; the window at 100, 100 in points, 1:1).
        let W = 640, H = 400
        let window = CGRect(x: 100, y: 100, width: CGFloat(W), height: CGFloat(H))
        let side: CGFloat = 70
        func truth(_ i: Int) -> CGRect {
            let t = Double(i) / 15
            let cx = 140 + 360 * (0.5 - 0.5 * cos(t * 0.9)), cy = 200 + 70 * sin(t * 1.7)
            return CGRect(x: CGFloat(cx) - side / 2, y: CGFloat(cy) - side / 2, width: side, height: side)
        }
        let follower = WindowFollower(windowID: 0, frame: window)
        var fakeNow = 0.0
        follower.clock = { fakeNow }
        let start = truth(0).offsetBy(dx: window.minX, dy: window.minY)
        follower.add(key: "thing", kind: .thing, box: start)
        follower.queue.sync {}
        var smoother = BoxSmoother()
        var rawErr: [Double] = [], smoothErr: [Double] = [], found = 0, steps = 0
        let n = 150
        var usage = rusage()
        getrusage(RUSAGE_SELF, &usage)
        let cpu0 = Double(usage.ru_utime.tv_sec) * 1000 + Double(usage.ru_utime.tv_usec) / 1000 + Double(usage.ru_stime.tv_sec) * 1000 + Double(usage.ru_stime.tv_usec) / 1000
        let wall0 = nowMs()
        var lastSmoothed = CGRect.zero
        for i in 0..<n {
            let truthBox = truth(i)
            guard let frame = makeFrame(width: W, height: H, square: truthBox, seed: i) else { check("frames", false, "no pixel buffer"); break }
            var r: [String: CGRect?] = [:]
            follower.queue.sync { r = follower.process(frame, window: window) }
            fakeNow += 1000 / 15
            steps += 1
            let g = truthBox.offsetBy(dx: window.minX, dy: window.minY)
            if let b = r["thing"] ?? nil {
                found += 1
                rawErr.append(Double(hypot(b.midX - g.midX, b.midY - g.midY)))
                lastSmoothed = smoother.feed(b)
                smoothErr.append(Double(hypot(lastSmoothed.midX - g.midX, lastSmoothed.midY - g.midY)))
            }
        }
        let wall = nowMs() - wall0
        getrusage(RUSAGE_SELF, &usage)
        let cpu1 = Double(usage.ru_utime.tv_sec) * 1000 + Double(usage.ru_utime.tv_usec) / 1000 + Double(usage.ru_stime.tv_sec) * 1000 + Double(usage.ru_stime.tv_usec) / 1000
        let mean = { (a: [Double]) -> Double in a.isEmpty ? .infinity : a.reduce(0, +) / Double(a.count) }
        let p95 = { (a: [Double]) -> Double in a.isEmpty ? .infinity : a.sorted()[min(a.count - 1, Int(Double(a.count) * 0.95))] }
        let perFrame = follower.busyMs / Double(max(1, follower.frames))
        // the target moves about 6 px a frame at most here; how far behind the smoothed label is, in time
        var speed = 0.0
        for i in 1..<n { speed += Double(hypot(truth(i).midX - truth(i - 1).midX, truth(i).midY - truth(i - 1).midY)) }
        speed /= Double(n - 1)
        let lagFrames = max(0, mean(smoothErr) - mean(rawErr)) / max(speed, 0.1)
        let cpuPerFrame = (cpu1 - cpu0) / Double(steps)
        check("thing", Double(found) / Double(steps) > 0.9 && mean(rawErr) < 12 && p95(rawErr) < 25, [
            "frames": steps, "foundRatio": Double(found) / Double(steps), "rawErrorMeanPx": mean(rawErr), "rawErrorP95Px": p95(rawErr),
            "smoothedErrorMeanPx": mean(smoothErr), "visionMsPerFrame": perFrame, "maxUpdatesPerSecond": 1000 / max(perFrame, 0.01),
            "cpuMsPerFrame": cpuPerFrame, "cpuPercentAt15fps": cpuPerFrame * 15 / 10, "wallMs": wall,
            "smoothingLagMs": lagFrames * 1000 / 15, "speedPxPerFrame": speed,
            "lagMsAt15fps": perFrame + lagFrames * 1000 / 15
        ])
        check("speed", perFrame < 60 && 1000 / max(perFrame, 0.01) >= 10, ["visionMsPerFrame": perFrame])

        // the face detector's cost on the same frames (nothing to find: the time is what counts)
        let faceFollower = WindowFollower(windowID: 0, frame: window)
        faceFollower.add(key: "face", kind: .face, box: CGRect(x: 300, y: 300, width: 36, height: 36))
        faceFollower.queue.sync {}
        for i in 0..<30 {
            guard let frame = makeFrame(width: W, height: H, square: truth(i), seed: i) else { break }
            faceFollower.queue.sync { _ = faceFollower.process(frame, window: window) }
        }
        let faceMs = faceFollower.busyMs / Double(max(1, faceFollower.frames))
        check("faceSpeed", faceMs < 60, ["faceDetectMsPerFrame": faceMs, "maxUpdatesPerSecond": 1000 / max(faceMs, 0.01)])

        // 2. The square gone: does the tracker say so (information: Vision may keep a low-confidence box)?
        var lostFrames = 0
        for i in 0..<20 {
            guard let frame = makeFrame(width: W, height: H, square: nil, seed: 1000 + i) else { break }
            var r: [String: CGRect?] = [:]
            follower.queue.sync { r = follower.process(frame, window: window) }
            if (r["thing"] ?? nil) == nil { lostFrames += 1 }
        }
        out["thingRemoved"] = ["notFoundFrames": lostFrames, "of": 20, "lastConfidence": Double(follower.lastConfidence["thing"] ?? -1)]

        // 3. Smoothing: a still box with ±2 px jitter trembles less; a big jump snaps.
        var sm = BoxSmoother()
        var rawDev = 0.0, smDev = 0.0
        var seed: UInt32 = 7
        func jitter() -> CGFloat { seed = seed &* 1103515245 &+ 12345; return CGFloat(Int(seed >> 16) % 5 - 2) }
        for _ in 0..<60 {
            let b = CGRect(x: 300 + jitter(), y: 200 + jitter(), width: 80, height: 80)
            let s = sm.feed(b)
            rawDev += Double(abs(b.midX - 340) + abs(b.midY - 240))
            smDev += Double(abs(s.midX - 340) + abs(s.midY - 240))
        }
        let jumped = sm.feed(CGRect(x: 700, y: 200, width: 80, height: 80))
        check("smoothing", smDev < rawDev * 0.8 && jumped.midX == 740, ["rawJitter": rawDev / 60, "smoothedJitter": smDev / 60, "snapX": Double(jumped.midX)])

        // 4. Lost / found on a made-up clock (a frame every 66 ms).
        var st = FollowState(at: 0)
        var phases: [String] = [st.phase.rawValue]
        var t = 0.0
        var lostFrom: [Double] = []
        func run(_ found: Bool, _ ms: Double) {
            let end = t + ms
            if !found { lostFrom.append(t + 66) }
            while t < end { t += 66; if st.step(found: found, at: t) { phases.append("\(st.phase.rawValue)@\(Int(t))") } }
        }
        run(true, 1000)
        run(false, 1200)
        run(true, 500)
        run(false, 20200)
        var never = FollowState(at: 0)
        var neverPhases: [String] = []
        var tn = 0.0
        while tn < 20500 { tn += 66; if never.step(found: false, at: tn) { neverPhases.append("\(never.phase.rawValue)@\(Int(tn))") } }
        let hiddenAt = phases.first { $0.hasPrefix("hidden@") }.flatMap { Int($0.split(separator: "@")[1]) } ?? -1
        let goneAt = phases.first { $0.hasPrefix("gone@") }.flatMap { Int($0.split(separator: "@")[1]) } ?? -1
        let hideDelay = Double(hiddenAt) - lostFrom[0], goneDelay = Double(goneAt) - lostFrom[1]
        check("lostFound", phases.count == 6 && phases[1].hasPrefix("shown@") && hideDelay > 1000 && hideDelay <= 1070 && phases[3].hasPrefix("shown@") && phases[4].hasPrefix("hidden@")
              && goneDelay > 20000 && goneDelay <= 20070 && neverPhases.count == 1 && neverPhases[0].hasPrefix("gone@"),
              ["phases": phases, "neverFound": neverPhases, "hiddenAfterMs": hideDelay, "goneAfterMs": goneDelay])

        // 5. Faces to labels: two faces come closer (not touching), the right one leaves for a while and comes back.
        var lastA: CGRect?, lastB: CGRect?, lostB: Double?
        var mixed = 0, gapRight = 0, back = false
        for i in 0..<60 {
            let a = CGRect(x: 200 + CGFloat(i) * 2, y: 300, width: 90, height: 110)
            let b = CGRect(x: 600 - CGFloat(i) * 2, y: 310, width: 85, height: 105)
            let away = i >= 30 && i < 45
            let faces = away ? [a] : (i % 2 == 0 ? [a, b] : [b, a])
            let now = Double(i) * 66
            let pick = FaceMatch.assign([
                .init(key: "ali", last: lastA, anchor: CGPoint(x: 245, y: 250), lostMs: 0),
                .init(key: "ayse", last: lastB, anchor: CGPoint(x: 642, y: 260), lostMs: lostB.map { now - $0 } ?? 0)
            ], faces: faces)
            if let k = pick["ali"] { if faces[k] != a { mixed += 1 }; lastA = faces[k] } else { mixed += 1 }
            if let k = pick["ayse"] { if faces[k] != b { mixed += 1 }; lastB = faces[k]; lostB = nil; if i >= 45 { back = true } } else { if away { gapRight += 1 } else { mixed += 1 }; if lostB == nil { lostB = now } }
        }
        check("faces", mixed == 0 && gapRight == 15 && back, ["wrong": mixed, "rightAwayFrames": gapRight, "rightBack": back])

        // 6. The face detector on a face drawn here (shapes, no image file): information only.
        var faceInfo: [String: Any] = ["detected": 0]
        if let img = drawnFace() {
            let req = VNDetectFaceRectanglesRequest()
            try? VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
            faceInfo["detected"] = req.results?.count ?? 0
        }
        faceInfo["note"] = "a drawn face; Vision usually finds none: the face path is unverified on a real face here"
        out["faceDetector"] = faceInfo

        // 7. The board reading pins.json in <dir> (no layers, no window list, no stream).
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let board = PinBoard(overlay: nil, home: dir, live: false)
        var clock = 1_000_000.0
        board.clock = { clock }
        let file = (dir as NSString).appendingPathComponent("pins.json")
        func pins(_ labels: [[String: Any]]) {
            let data = try! JSONSerialization.data(withJSONObject: ["at": clock, "labels": labels])
            try! data.write(to: URL(fileURLWithPath: file), options: .atomic)
            board.read()
        }
        func label(_ id: String, _ v: String, _ text: String, follow: String = "", until: Double = 2_000_000) -> [String: Any] {
            ["id": id, "v": v, "text": text, "rect": ["x": 100, "y": 100, "w": 36, "h": 36], "follow": follow, "until": until]
        }
        pins([label("ali", "1", "Ali"), label("ayse", "1", "Ayşe", follow: "face")])
        let two = board.labels.count == 2
        pins([label("ali", "1", "Ali 2"), label("ayse", "1", "Ayşe", follow: "face")])
        let text = board.labels["ali"]?.text == "Ali 2" && board.labels["ali"]?.v == "1"
        pins([label("ali", "2", "Ali 2"), label("ayse", "1", "Ayşe", follow: "face")])
        let replaced = board.labels["ali"]?.v == "2" && board.labels.count == 2
        pins([label("ayse", "1", "Ayşe", follow: "face")])
        let removed = board.labels["ali"] == nil && board.gone["ali"] == nil
        board.took(["ayse": CGRect(x: 10, y: 10, width: 50, height: 50)])
        let followed = board.labels["ayse"]?.found == true && board.labels["ayse"]?.state.phase == .shown
        clock += 1000
        board.took(["ayse": nil])
        clock += 20_100
        board.took(["ayse": nil])
        let lost = board.labels["ayse"] == nil && board.gone["ayse"]?.reason == "lost"
        board.writeState()
        let state = (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: (dir as NSString).appendingPathComponent("pins-state.json"))))) as? [String: Any]
        let stateGone = ((state?["labels"] as? [String: Any])?["ayse"] as? [String: Any])?["gone"] as? String == "lost"
        // the same v again is not shown again (it was dropped); a new v is
        pins([label("ayse", "1", "Ayşe", follow: "face")])
        let staysGone = board.labels["ayse"] == nil
        pins([label("ayse", "2", "Ayşe", follow: "face"), label("skor", "1", "0 - 0", until: clock - 1)])
        let again = board.labels["ayse"] != nil && board.labels["skor"] == nil
        // time up, then the emergency stop
        pins([label("ayse", "2", "Ayşe", follow: "face"), label("kisa", "1", "x", until: clock + 500)])
        clock += 600
        board.tick()
        let timeUp = board.gone["kisa"]?.reason == "time" && board.labels["ayse"] != nil
        Thread.sleep(forTimeInterval: 0.02)
        try? "{\"at\":1}".write(toFile: (dir as NSString).appendingPathComponent("STOP"), atomically: true, encoding: .utf8)
        board.tick()
        let stopped = board.labels.isEmpty && board.gone["ayse"]?.reason == "stopped"
        check("board", two && text && replaced && removed && followed && lost && stateGone && staysGone && again && timeUp && stopped, [
            "two": two, "text": text, "replaced": replaced, "removed": removed, "followed": followed, "lost": lost,
            "stateGone": stateGone, "staysGone": staysGone, "again": again, "timeUp": timeUp, "stopped": stopped
        ])

        out["ok"] = ok
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
        exit(ok ? 0 : 1)
    }

    /// A made-up frame: a textured background and (if given) a textured square at a top-left box in pixels.
    private static func makeFrame(width: Int, height: Int, square: CGRect?, seed: Int) -> CVPixelBuffer? {
        var pb: CVPixelBuffer?
        let attrs = [kCVPixelBufferCGImageCompatibilityKey: true, kCVPixelBufferCGBitmapContextCompatibilityKey: true] as CFDictionary
        guard CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, attrs, &pb) == kCVReturnSuccess, let pb else { return nil }
        CVPixelBufferLockBaseAddress(pb, [])
        defer { CVPixelBufferUnlockBaseAddress(pb, []) }
        guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb), width: width, height: height, bitsPerComponent: 8,
                                  bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
        // background: a soft gradient with fixed blobs (a room), a little noise each frame (a camera)
        ctx.setFillColor(CGColor(red: 0.55, green: 0.6, blue: 0.65, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
        var r: UInt32 = 12345
        func rnd() -> CGFloat { r = r &* 1664525 &+ 1013904223; return CGFloat(r >> 8) / CGFloat(1 << 24) }
        for _ in 0..<40 {
            ctx.setFillColor(CGColor(red: 0.4 + rnd() * 0.3, green: 0.45 + rnd() * 0.3, blue: 0.5 + rnd() * 0.3, alpha: 1))
            ctx.fillEllipse(in: CGRect(x: rnd() * CGFloat(width), y: rnd() * CGFloat(height), width: 20 + rnd() * 60, height: 20 + rnd() * 60))
        }
        r = UInt32(truncatingIfNeeded: 777 + seed * 31)
        for _ in 0..<300 {
            ctx.setFillColor(CGColor(gray: rnd(), alpha: 0.25))
            ctx.fill(CGRect(x: rnd() * CGFloat(width), y: rnd() * CGFloat(height), width: 2, height: 2))
        }
        if let q = square {
            // CG's y goes up; q is top-left
            let b = CGRect(x: q.minX, y: CGFloat(height) - q.maxY, width: q.width, height: q.height)
            ctx.setFillColor(CGColor(red: 0.85, green: 0.2, blue: 0.25, alpha: 1))
            ctx.fill(b)
            let cell = b.width / 5
            for i in 0..<5 { for j in 0..<5 where (i + j) % 2 == 0 {
                ctx.setFillColor(CGColor(red: 0.98, green: 0.9, blue: 0.2, alpha: 1))
                ctx.fill(CGRect(x: b.minX + CGFloat(i) * cell, y: b.minY + CGFloat(j) * cell, width: cell, height: cell))
            } }
            ctx.setFillColor(CGColor(red: 0.1, green: 0.2, blue: 0.8, alpha: 1))
            ctx.fillEllipse(in: b.insetBy(dx: b.width * 0.3, dy: b.height * 0.3))
        }
        return pb
    }

    /// A face drawn with shapes (skin, eyes with pupils, brows, nose, mouth, hair): for the detector's one check.
    private static func drawnFace() -> CGImage? {
        let w = 400, h = 400
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.setFillColor(CGColor(red: 0.85, green: 0.87, blue: 0.9, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        ctx.setFillColor(CGColor(red: 0.2, green: 0.13, blue: 0.08, alpha: 1)); ctx.fillEllipse(in: CGRect(x: 95, y: 110, width: 210, height: 250))
        ctx.setFillColor(CGColor(red: 0.93, green: 0.76, blue: 0.64, alpha: 1)); ctx.fillEllipse(in: CGRect(x: 110, y: 70, width: 180, height: 240))
        ctx.setFillColor(CGColor(red: 0.2, green: 0.13, blue: 0.08, alpha: 1)); ctx.fillEllipse(in: CGRect(x: 105, y: 240, width: 190, height: 90))
        for x in [150.0, 220.0] {
            ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); ctx.fillEllipse(in: CGRect(x: x, y: 195, width: 34, height: 18))
            ctx.setFillColor(CGColor(red: 0.25, green: 0.18, blue: 0.1, alpha: 1)); ctx.fillEllipse(in: CGRect(x: x + 10, y: 197, width: 14, height: 14))
            ctx.fill(CGRect(x: x - 2, y: 222, width: 38, height: 6))
        }
        ctx.setStrokeColor(CGColor(red: 0.7, green: 0.5, blue: 0.4, alpha: 1)); ctx.setLineWidth(4)
        ctx.move(to: CGPoint(x: 200, y: 190)); ctx.addLine(to: CGPoint(x: 192, y: 150)); ctx.addLine(to: CGPoint(x: 206, y: 145)); ctx.strokePath()
        ctx.setFillColor(CGColor(red: 0.75, green: 0.3, blue: 0.3, alpha: 1)); ctx.fillEllipse(in: CGRect(x: 170, y: 110, width: 60, height: 18))
        return ctx.makeImage()
    }
}
