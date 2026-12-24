// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Getting started must never end in silence (2026-12-24; the user: the downloaded app opened and then just hung on
// another Mac). What this file holds:
//   - StartupLog: ~/.jevis/logs/startup.log, each step of the launch with its time (the last three launches);
//   - PageKeeper: a page that didn't load, or whose web process died, is loaded again instead of staying empty;
//   - FreezeWatch: when the app itself stops answering, macOS's own `sample` writes down where (hang.txt);
//   - problemReport: all of it as text the user can copy and send. No conversation, no key: versions, steps, the log.
import AppKit
import WebKit

enum StartupLog {
    static let dir = "\(HOME)/.jevis/logs"
    static let file = "\(dir)/startup.log"
    private static let queue = DispatchQueue(label: "handry.startup-log")
    private static let began = Date()

    static func begin() {
        queue.async {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            let old = (try? String(contentsOfFile: file, encoding: .utf8)) ?? ""
            let kept = old.components(separatedBy: "\n== ").filter { !$0.isEmpty }.suffix(2).map { "\n== " + $0.replacingOccurrences(of: "\n== ", with: "") }.joined()
            let os = ProcessInfo.processInfo.operatingSystemVersionString
            let head = "\n== \(ISO8601DateFormatter().string(from: began)) · \(APP_NAME) \(APP_VERSION) · macOS \(os) · \(Bundle.main.bundlePath)\n"
            try? (kept + head).write(toFile: file, atomically: true, encoding: .utf8)
        }
    }

    static func note(_ text: String) {
        let line = String(format: "%7.2f  ", Date().timeIntervalSince(began)) + text + "\n"
        queue.async {
            guard let h = FileHandle(forWritingAtPath: file) else { return }
            defer { try? h.close() }
            guard let end = try? h.seekToEnd(), end < 200_000 else { return }
            try? h.write(contentsOf: Data(line.utf8))
        }
    }

    static func flush() { queue.sync {} }
}

/// One per web view: says when its page is there, and brings it back when it isn't.
final class PageKeeper: NSObject, WKNavigationDelegate {
    private let name: String
    private var wanted: URLRequest?
    private var turn = 0
    private var tries = 0
    /// Three tries didn't bring the page: the app shows the problem page.
    var gaveUp: ((String) -> Void)?

    init(_ name: String) { self.name = name }

    func load(_ request: URLRequest, in webView: WKWebView) {
        wanted = request
        tries = 0
        start(webView)
    }

    /// A page of the app's own (waiting, a problem) is shown now: nothing to bring back.
    func forget() { wanted = nil; turn += 1 }

    private func start(_ webView: WKWebView) {
        guard let wanted else { return }
        turn += 1
        let mine = turn
        webView.load(wanted)
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self, weak webView] in
            guard let self, let webView, self.turn == mine, self.wanted != nil else { return }
            self.again(webView, "no answer in 15 s")
        }
    }

    private func again(_ webView: WKWebView, _ why: String) {
        guard wanted != nil else { return }
        StartupLog.note("page \(name): \(why)")
        tries += 1
        turn += 1
        guard tries < 3 else {
            forget()
            gaveUp?(why)
            return
        }
        let mine = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self, weak webView] in
            guard let self, let webView, self.turn == mine else { return }
            self.start(webView)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url, ["http", "https"].contains(url.scheme) else { return }
        turn += 1   // it is here
        wanted = URLRequest(url: url)   // the page to come back to (the user may have gone on to another one)
        StartupLog.note("page \(name): ready \(url.path)")
        let mine = turn
        // it stayed for a while: a later problem starts counting anew
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in if self?.turn == mine { self?.tries = 0 } }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(webView, error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(webView, error) }

    private func failed(_ webView: WKWebView, _ error: Error) {
        let e = error as NSError
        // a newer page took its place, or a download began: not a failure
        if e.code == NSURLErrorCancelled || e.domain == "WebKitErrorDomain" && e.code == 102 { return }
        again(webView, "\(e.domain) \(e.code) \(e.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { again(webView, "its web process ended") }
}

/// Notices when the main thread stops answering and has macOS write down what it was doing (once per launch).
final class FreezeWatch {
    static let file = "\(StartupLog.dir)/hang.txt"
    private let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "handry.freeze-watch"))
    private var answered = DispatchTime.now()   // touched on the timer's queue only
    private var sampled = false
    private var stuck = false

    func start() {
        timer.schedule(deadline: .now() + 2, repeating: 2)
        answered = .now()
        let lock = NSLock()
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            lock.lock(); let last = self.answered; lock.unlock()
            let silent = Double(DispatchTime.now().uptimeNanoseconds - last.uptimeNanoseconds) / 1e9
            if silent > 8 {
                if !self.stuck { self.stuck = true; StartupLog.note("the app has not answered for \(Int(silent)) s") }
                if !self.sampled { self.sampled = true; self.sample() }
            }
            // through the run loop, not the main queue: an alert opened from the main queue holds the queue, not the app
            RunLoop.main.perform(inModes: [.common, .modalPanel, .eventTracking]) { [weak self] in
                guard let self else { return }
                lock.lock(); self.answered = .now(); lock.unlock()
                if self.stuck { self.stuck = false; StartupLog.note("the app answers again") }
            }
            CFRunLoopWakeUp(CFRunLoopGetMain())
        }
        timer.resume()
    }

    private func sample() {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
        p.arguments = ["\(ProcessInfo.processInfo.processIdentifier)", "2", "-mayDie", "-file", Self.file]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try? p.run()
    }
}

/// What to send when something is wrong: versions, the launch steps, the server's log, where it froze, crash report names.
func problemReport() -> String {
    StartupLog.flush()
    func tail(_ path: String, _ lines: Int) -> String {
        guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { return "-" }
        // (a watcher's lines can hold the user's own words: left out)
        return text.split(separator: "\n", omittingEmptySubsequences: false).filter { !$0.hasPrefix("watcher ") }.suffix(lines).joined(separator: "\n")
    }
    func sys(_ name: String) -> String {
        var size = 0
        guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return "?" }
        var bytes = [CChar](repeating: 0, count: size)
        sysctlbyname(name, &bytes, &size, nil, 0)
        return String(cString: bytes)
    }
    let info = ProcessInfo.processInfo
    let crashes = ["\(HOME)/Library/Logs/DiagnosticReports", "/Library/Logs/DiagnosticReports"].flatMap { dir in
        ((try? FileManager.default.contentsOfDirectory(atPath: dir)) ?? []).filter { $0.hasPrefix(APP_NAME) || $0.hasPrefix("jevis-ax") || $0.hasPrefix("node") }
    }.sorted().suffix(8)
    let hang = (try? String(contentsOfFile: FreezeWatch.file, encoding: .utf8)).map { $0.split(separator: "\n", omittingEmptySubsequences: false).prefix(90).joined(separator: "\n") } ?? "-"
    let d = UserDefaults.standard
    let text = """
    \(APP_NAME) \(APP_VERSION) · \(BUNDLED_ROOT == nil ? "source" : "download") · \(Bundle.main.bundlePath)
    macOS \(info.operatingSystemVersionString) · \(sys("machdep.cpu.brand_string")) · \(info.physicalMemory / 1_073_741_824) GB
    accessibility \(AXIsProcessTrusted()) · screen \(CGPreflightScreenCaptureAccess()) · setupDone \(d.bool(forKey: "setupDone")) · permissionsShown \(d.bool(forKey: "permissionsShown"))

    --- startup.log
    \(tail(StartupLog.file, 80))
    --- app-server.log
    \(tail("\(StartupLog.dir)/app-server.log", 30))
    --- app-server.prev.log
    \(tail("\(StartupLog.dir)/app-server.prev.log", 30))
    --- crash reports
    \(crashes.isEmpty ? "-" : crashes.joined(separator: "\n"))
    --- hang.txt
    \(hang)
    """
    return text.replacingOccurrences(of: HOME, with: "~")
}

func htmlEscaped(_ s: String) -> String {
    s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
}

/// The app's own page when it can't go on: what happened in one line, and two buttons (the "boot" messages).
func problemPage(_ title: String, _ text: String) -> String {
    """
    <meta charset="utf-8"><meta name="color-scheme" content="light dark">
    <body style="font:15px/1.5 -apple-system;max-width:520px;margin:18vh auto 0;padding:0 24px;color:CanvasText">
    <h2 style="font-weight:600;margin:0 0 8px">\(title)</h2><p style="color:#8e8e93;margin:0 0 20px;white-space:pre-wrap;overflow-wrap:anywhere">\(text)</p>
    <button onclick="go('retry')" style="\(bootButton)">\(L("Yeniden Dene", "Try Again"))</button>
    <button onclick="go('report');this.textContent='\(L("Kopyalandı", "Copied"))'" style="\(bootButton)">\(L("Raporu Kopyala", "Copy Report"))</button>
    <script>const go = v => window.webkit.messageHandlers.setup.postMessage({ type: 'boot', value: v })</script></body>
    """
}
private let bootButton = "font:inherit;padding:7px 14px;margin-right:8px;border-radius:8px;border:1px solid #8e8e9366;background:transparent;color:inherit"

/// A small window with a turning wheel, while the app is copied to Applications.
func workingWindow(_ text: String) -> NSWindow {
    let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 340, height: 76), styleMask: [.titled], backing: .buffered, defer: false)
    w.title = APP_NAME
    w.isReleasedWhenClosed = false
    let wheel = NSProgressIndicator(frame: NSRect(x: 22, y: 26, width: 24, height: 24))
    wheel.style = .spinning
    wheel.startAnimation(nil)
    let label = NSTextField(wrappingLabelWithString: text)
    label.frame = NSRect(x: 60, y: 20, width: 262, height: 36)
    w.contentView?.addSubview(wheel)
    w.contentView?.addSubview(label)
    w.center()
    w.makeKeyAndOrderFront(nil)
    return w
}

/// `Handry --test-startup [url]` (tests/startup-e2e.mjs): no window. A page that can't come, a page that can, a frozen
/// main thread and the report, as JSON.
func runStartupTest(good: String?) {
    StartupLog.begin()
    let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 300))
    let keeper = PageKeeper("test"), watch = FreezeWatch()
    web.navigationDelegate = keeper
    let busy = Listener().busyTest(seconds: 2)
    let began = Date()
    keeper.gaveUp = { why in
        let after = Date().timeIntervalSince(began)
        if let good { keeper.load(URLRequest(url: URL(string: good)!), in: web) }
        watch.start()
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            let page = web.url?.path ?? ""
            Thread.sleep(forTimeInterval: 14)
            // (macOS needs a few seconds to write it)
            DispatchQueue.main.asyncAfter(deadline: .now() + 9) {
                let out: [String: Any] = ["gaveUpAfter": after, "why": why, "page": page, "busy": busy, "report": problemReport(), "problem": problemPage("t", htmlEscaped("<b>"))]
                print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
                exit(0)
            }
        }
    }
    keeper.load(URLRequest(url: URL(string: "http://127.0.0.1:9/")!), in: web)
}
