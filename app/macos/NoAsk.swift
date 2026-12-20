// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Sormadan Yap" / "Don't Ask": while on, the guard (guard/no-ask.js) does not ask
// before risky actions. The app is the only writer of ~/.jevis/no-ask.json
// { "on": true, "pid": <this app's pid>, "at": <ms> }; off = no file. The server
// trusts it only while that pid is alive, and the app deletes it at every start
// and end, so asking is always back to the default after a restart.
import Foundation

final class NoAsk {
    let file: String

    init(dir: String = "\(HOME)/.jevis") {
        file = (dir as NSString).appendingPathComponent("no-ask.json")
    }

    /// On only when the file says so for this process.
    var isOn: Bool {
        guard let json = read() else { return false }
        return json["on"] as? Bool == true && (json["pid"] as? NSNumber)?.int32Value == ProcessInfo.processInfo.processIdentifier
    }

    func read() -> [String: Any]? {
        guard let data = FileManager.default.contents(atPath: file) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    func set(_ on: Bool) {
        guard on else { try? FileManager.default.removeItem(atPath: file); return }
        let json: [String: Any] = ["on": true, "pid": Int(ProcessInfo.processInfo.processIdentifier), "at": Int(Date().timeIntervalSince1970 * 1000)]
        try? FileManager.default.createDirectory(atPath: (file as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: file), options: .atomic)
        }
    }

    // MARK: Test

    /// Handry --test-noask <dir>: on (with this pid) in <dir>/no-ask.json, read back, off; prints one JSON line.
    static func runTest(dir: String) -> Never {
        let n = NoAsk(dir: dir)
        n.set(true)
        let back = n.read() ?? [:]
        n.set(false)
        let out: [String: Any] = ["on": back["on"] as? Bool ?? false, "pid": back["pid"] ?? -1,
                                  "afterOff": FileManager.default.fileExists(atPath: n.file) || n.isOn]
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) {
            print(line)
        }
        exit(0)
    }
}
