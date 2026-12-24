// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Voice mode's line to the server (core/talk.js). While Handry listens all the time, every phrase the
// listener heard goes from here straight to the server's /api/talk, not through the bar's page: the bar
// is hidden most of the time, and macOS slows a hidden web view down. The server's talker decides whether
// the phrase was meant for Handry. For the ones that weren't (the server ends them quietly: ignore, echo,
// unsure, empty, hush) nothing happens; the others light up the island and their events go to the bar's page
// as they stream (the bar itself comes out only if it is out already or the user turned that on). The live words go to /api/talk/partial: at
// most once a second, so the server gets the screen ready before the sentence ends (core/prepare.js; on this Mac, no
// model hears of them), and 4 times a second while Handry talks, so speaking over Handry quiets it. The words are never
// logged here, nor there.
// Instant words (S19, InstantWords below): the server's short list for the app in front is asked for every 2 s
// while voice mode is on (GET /api/talk/instant); the listener fires one from the live words
// (POST /api/talk/instant), and that phrase's final sentence goes with instantDone: true.
//   Handry --test-voice-talk <port> --text "…" [--text "…"]: sends the phrases to a server on that port as
//   voice mode would and prints what the bar would get, one JSON line each (tests/talker-e2e.mjs).
import Foundation

final class VoiceTalk: NSObject, URLSessionDataDelegate {
    /// A phrase is meant for Handry (once, before its first event): the bar may come out. Main thread.
    var onReveal: () -> Void = {}
    /// An event of phrase uid (heard as text), for the bar. Main thread.
    var onEvent: (_ uid: Int, _ text: String, _ event: [String: Any]) -> Void = { _, _, _ in }
    /// A phrase that was shown ended (error: why it broke off). Main thread.
    var onEnd: (_ uid: Int, _ error: String?) -> Void = { _, _ in }
    /// Every phrase's end, shown or not (tests). Main thread.
    var onDone: (_ uid: Int, _ shown: Bool) -> Void = { _, _ in }

    /// How the server ends a phrase that wasn't for Handry (core/talk.js).
    static let quiet: Set<String> = ["ignore", "echo", "unsure", "empty", "hush", "instant_done"]

    private let base: String
    private var token: String?                 // main thread only
    private var seq = 0                        // main thread only
    private let queue: OperationQueue = {
        let q = OperationQueue()
        q.maxConcurrentOperationCount = 1
        q.name = "handry.voice-talk"
        return q
    }()
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 3600       // a job can think for a long time between two events
        c.timeoutIntervalForResource = 24 * 3600
        return URLSession(configuration: c, delegate: self, delegateQueue: queue)
    }()

    private struct Phrase {
        let uid: Int
        let text: String
        let body: [String: Any]
        var buffer = Data()
        var status = 0
        var shown = false
        var retried = false
    }
    private var phrases: [Int: Phrase] = [:]   // by task; touched only on `queue`

    init(base: String) {
        self.base = base
    }

    // MARK: Sending

    /// A phrase heard in voice mode. defaults: the bar's choice of brain, model and fast path.
    func heard(text: String, confidence: Double, startedAt: Double, endedAt: Double, defaults: [String: Any]) {
        seq += 1
        let body = VoiceTalk.body(text: text, confidence: confidence, startedAt: startedAt, endedAt: endedAt, defaults: defaults)
        send(Phrase(uid: seq, text: text, body: body))
    }

    /// The /api/talk body of a phrase; instantDone (and the phrase) when an instant word already fired for it.
    static func body(text: String, confidence: Double, startedAt: Double, endedAt: Double, defaults: [String: Any]) -> [String: Any] {
        var body = defaults.filter { ["brain", "model", "effort", "fast"].contains($0.key) && !($0.value is NSNull) }
        body["text"] = text
        body["source"] = "voice"
        body["open"] = true
        body["confidence"] = confidence.isFinite ? confidence : -1
        body["startedAt"] = startedAt
        body["endedAt"] = endedAt
        if let phrase = InstantWords.shared.takeFired(utteranceAt: startedAt) {
            body["instantDone"] = true
            body["instantPhrase"] = phrase
        }
        return body
    }

    /// The words heard so far (over: while Handry talks).
    func partial(_ text: String, over: Bool) { post("api/talk/partial", ["text": text, "open": true, "over": over]) }

    /// ⌥Esc: the server stops the job and Handry's voice.
    func stop() { post("api/stop", [:]) }

    /// Voice mode came on: the talker's program and Handry's voice start now, not with the first phrase.
    func warm() { post("api/talk/warm", ["voice": true]) }

    private func send(_ phrase: Phrase) {
        withToken { token in
            guard let token, let request = self.request("api/talk", phrase.body, token: token) else {
                self.onDone(phrase.uid, false)
                return
            }
            self.queue.addOperation {
                let task = self.session.dataTask(with: request)
                self.phrases[task.taskIdentifier] = phrase
                task.resume()
            }
        }
    }

    private func post(_ path: String, _ body: [String: Any]) {
        withToken { token in
            guard let token, let request = self.request(path, body, token: token) else { return }
            URLSession.shared.dataTask(with: request).resume()
        }
    }

    /// A POST whose JSON answer is wanted; once more with a new key on 401.
    /// done is called on the main thread, with nil when the server didn't answer.
    func call(_ path: String, _ body: [String: Any], retried: Bool = false, _ done: @escaping ([String: Any]?) -> Void) {
        withToken(fresh: retried) { token in
            guard let token, let request = self.request(path, body, token: token) else { return done(nil) }
            URLSession.shared.dataTask(with: request) { data, response, _ in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let answer = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
                DispatchQueue.main.async {
                    if status == 401 && !retried { self.call(path, body, retried: true, done) } else { done(status == 200 ? answer : nil) }
                }
            }.resume()
        }
    }

    private func request(_ path: String, _ body: [String: Any], token: String) -> URLRequest? {
        guard let url = URL(string: base + path), let data = try? JSONSerialization.data(withJSONObject: body) else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue(token, forHTTPHeaderField: "x-jevis-token")
        req.httpBody = data
        return req
    }

    /// The server's key for this start (a new one each time it starts). It is in every page it serves, so it is
    /// read from the bar's page, as any page of Handry's gets it. Called and answered on the main thread.
    private func withToken(fresh: Bool = false, _ done: @escaping (String?) -> Void) {
        if !fresh, let token { return done(token) }
        guard let url = URL(string: base + "bar.html") else { return done(nil) }
        var req = URLRequest(url: url)
        req.timeoutInterval = 3
        URLSession.shared.dataTask(with: req) { data, _, _ in
            let found = VoiceTalk.token(in: data.flatMap { String(data: $0, encoding: .utf8) } ?? "")
            DispatchQueue.main.async {
                if let found { self.token = found }
                done(found)
            }
        }.resume()
    }

    static func token(in html: String) -> String? {
        let pattern = try! NSRegularExpression(pattern: "name=\"jevis-token\" content=\"([0-9a-f]+)\"")
        let ns = html as NSString
        guard let m = pattern.firstMatch(in: html, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return ns.substring(with: m.range(at: 1))
    }

    // MARK: The answer, as it streams (on `queue`)

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        phrases[dataTask.taskIdentifier]?.status = (response as? HTTPURLResponse)?.statusCode ?? 0
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard var p = phrases[dataTask.taskIdentifier] else { return }
        p.buffer.append(data)
        if p.status == 200 { readLines(&p, final: false) }
        phrases[dataTask.taskIdentifier] = p
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard var p = phrases.removeValue(forKey: task.taskIdentifier) else { return }
        if p.status == 401 && !p.retried {
            // the server started again (a new key): once more with the new one
            let again = Phrase(uid: p.uid, text: p.text, body: p.body, retried: true)
            DispatchQueue.main.async { self.withToken(fresh: true) { _ in self.send(again) } }
            return
        }
        if p.status == 200 { readLines(&p, final: true) }
        if p.status != 200 && error == nil { NSLog("Handry voice mode: /api/talk answered \(p.status)") }
        let uid = p.uid, shown = p.shown
        let why = error.map { $0.localizedDescription } ?? (p.status == 200 ? nil : "HTTP \(p.status)")
        DispatchQueue.main.async {
            if shown { self.onEnd(uid, why) }
            self.onDone(uid, shown)
        }
    }

    private func readLines(_ p: inout Phrase, final: Bool) {
        while let nl = p.buffer.firstIndex(of: 0x0A) {
            let line = p.buffer.subdata(in: p.buffer.startIndex..<nl)
            p.buffer.removeSubrange(p.buffer.startIndex...nl)
            deliver(&p, line)
        }
        if final, !p.buffer.isEmpty {
            deliver(&p, p.buffer)
            p.buffer = Data()
        }
    }

    private func deliver(_ p: inout Phrase, _ line: Data) {
        guard let event = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else { return }
        if !p.shown {
            // not meant for Handry: it ends quietly and the bar never comes out
            if event["type"] as? String == "done", event["talk"] as? Bool == true,
               let kind = event["kind"] as? String, VoiceTalk.quiet.contains(kind) { return }
            p.shown = true
            DispatchQueue.main.async { self.onReveal() }
        }
        let uid = p.uid, text = p.text
        DispatchQueue.main.async { self.onEvent(uid, text, event) }
    }

    // MARK: Test (no window, no microphone)

    /// Sends each phrase to the server on that port, one after the other, and prints what the bar would get.
    static func runTest(port: String, texts: [String]) {
        let link = VoiceTalk(base: "http://127.0.0.1:\(port)/")
        func out(_ obj: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: obj), let line = String(data: data, encoding: .utf8) else { return }
            print(line)
            fflush(stdout)
        }
        var rest = texts
        func next() {
            guard !rest.isEmpty else { exit(0) }
            let text = rest.removeFirst()
            let now = Date().timeIntervalSince1970 * 1000
            link.heard(text: text, confidence: 0.9, startedAt: now - 1500, endedAt: now - 700, defaults: ["fast": true, "effort": NSNull()])
        }
        link.onReveal = { out(["type": "reveal"]) }
        link.onEvent = { uid, text, event in out(["type": "event", "uid": uid, "text": text, "event": event]) }
        link.onEnd = { uid, error in out(["type": "end", "uid": uid, "error": error ?? NSNull()]) }
        link.onDone = { uid, shown in
            out(["type": "done", "uid": uid, "shown": shown])
            next()
        }
        next()
    }
}

/// Instant words (S19): the server's short list for the app in front (GET /api/talk/instant every 2 s while voice
/// mode is on; empty when no profile app is in front, a confirmation card is open, or the setting is off), and the
/// post when the listener hears one (POST /api/talk/instant, at once, from the listener's queue). Which phrases
/// fired is kept by their phrase's start (the final's startedAt) for a minute, so the final says instantDone.
/// Thread-safe (a lock); no words are logged.
final class InstantWords {
    static let shared = InstantWords(base: URL_BASE)

    /// Tests: nothing goes over the network.
    var offline = false
    private let base: String
    private let lock = NSLock()
    private var list: [String] = []
    private var fired: [(at: Double, phrase: String, kept: Double)] = []
    private var token: String?
    private var timer: DispatchSourceTimer?
    private let q = DispatchQueue(label: "handry.instant-words")
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 3
        return URLSession(configuration: c)
    }()

    init(base: String) { self.base = base }

    func phrases() -> [String] { lock.lock(); defer { lock.unlock() }; return list }

    /// Voice mode on: the list is asked for now and every 2 s; off: no more asking, and the list is empty.
    func setPolling(_ on: Bool) {
        q.async {
            if on {
                guard self.timer == nil, !self.offline else { return }
                let t = DispatchSource.makeTimerSource(queue: self.q)
                t.schedule(deadline: .now(), repeating: 2)
                t.setEventHandler { [weak self] in self?.poll() }
                t.resume()
                self.timer = t
            } else {
                self.timer?.cancel()
                self.timer = nil
                self.lock.lock(); self.list = []; self.lock.unlock()
            }
        }
    }

    private func poll() {
        request("api/talk/instant", method: "GET", body: nil) { [weak self] answer in
            guard let self else { return }
            let words = (answer?["words"] as? [[String: Any]])?.compactMap { $0["phrase"] as? String }.filter { !$0.isEmpty && $0.count <= 40 } ?? []
            self.lock.lock(); self.list = Array(words.prefix(40)); self.lock.unlock()
        }
    }

    /// The listener heard one: remembered for its final, and posted at once.
    func fire(phrase: String, heardAt: Double, wordAt: Double, utteranceAt: Double, confidence: Double, alone: Bool) {
        lock.lock()
        let t = Date().timeIntervalSince1970
        fired.removeAll { t - $0.kept > 60 }
        fired.append((utteranceAt, phrase, t))
        lock.unlock()
        guard !offline else { return }
        request("api/talk/instant", method: "POST", body: InstantWords.body(phrase: phrase, heardAt: heardAt, wordAt: wordAt, utteranceAt: utteranceAt, confidence: confidence, alone: alone)) { _ in }
    }

    /// The phrase that fired for the phrase that started at utteranceAt (once), or nil.
    func takeFired(utteranceAt: Double) -> String? {
        lock.lock(); defer { lock.unlock() }
        guard let i = fired.firstIndex(where: { abs($0.at - utteranceAt) < 1 }) else { return nil }
        return fired.remove(at: i).phrase
    }

    static func body(phrase: String, heardAt: Double, wordAt: Double, utteranceAt: Double, confidence: Double, alone: Bool) -> [String: Any] {
        ["phrase": phrase, "heardAt": heardAt, "wordAt": wordAt, "utteranceAt": utteranceAt, "confidence": confidence.isFinite ? confidence : -1, "alone": alone]
    }

    /// A request with the server's key (read from the bar's page, as VoiceTalk does); once more with a new key on 401.
    private func request(_ path: String, method: String, body: [String: Any]?, retried: Bool = false, _ done: @escaping ([String: Any]?) -> Void) {
        lock.lock(); let known = retried ? nil : token; lock.unlock()
        let go: (String) -> Void = { token in
            guard let url = URL(string: self.base + path) else { return done(nil) }
            var req = URLRequest(url: url)
            req.httpMethod = method
            req.setValue(token, forHTTPHeaderField: "x-jevis-token")
            if let body, let data = try? JSONSerialization.data(withJSONObject: body) {
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.httpBody = data
            }
            self.session.dataTask(with: req) { data, response, _ in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                if status == 401 && !retried { return self.request(path, method: method, body: body, retried: true, done) }
                done(status == 200 ? data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } : nil)
            }.resume()
        }
        if let known { return go(known) }
        guard let url = URL(string: base + "bar.html") else { return done(nil) }
        var req = URLRequest(url: url)
        req.timeoutInterval = 3
        session.dataTask(with: req) { data, _, _ in
            guard let found = VoiceTalk.token(in: data.flatMap { String(data: $0, encoding: .utf8) } ?? "") else { return done(nil) }
            self.lock.lock(); self.token = found; self.lock.unlock()
            go(found)
        }.resume()
    }
}
