// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Ekranı İzle" / "Watch the Screen": the server does the watching; the app only
// writes the setting and shows it. ~/.jevis/watch.json
// { "on": bool, "perMinute": 1|2|5|10|15|30|60|120|180 | "auto" } (also written by the
// server for voice commands, so it is read again whenever its date changes).
// Missing file: off, auto.
import Foundation

struct WatchSetting: Equatable {
    var on = false
    var perMinute: Int? = nil   // nil: auto (by task)

    var json: [String: Any] { ["on": on, "perMinute": perMinute.map { $0 as Any } ?? "auto"] }
}

final class ScreenWatch {
    static let rates = [180, 120, 60, 30, 15, 10, 5, 2, 1]

    let file: String
    private var stamp: Date?
    private(set) var setting = WatchSetting()

    init(dir: String = "\(HOME)/.jevis") {
        file = (dir as NSString).appendingPathComponent("watch.json")
        setting = read()
        stamp = modDate()
    }

    private func modDate() -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: file))?[.modificationDate] as? Date
    }

    private func raw() -> [String: Any] {
        guard let data = FileManager.default.contents(atPath: file),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return json
    }

    /// Always from the file.
    func read() -> WatchSetting {
        let json = raw()
        var s = WatchSetting()
        s.on = json["on"] as? Bool ?? false
        if let n = (json["perMinute"] as? NSNumber)?.intValue, Self.rates.contains(n) { s.perMinute = n }
        return s
    }

    /// From the file only when it changed since the last look (cheap: one stat).
    @discardableResult
    func refresh() -> WatchSetting {
        let m = modDate()
        if m != stamp { stamp = m; setting = read() }
        return setting
    }

    /// Writes the given fields, keeping the rest of the file.
    func write(on: Bool? = nil, perMinute: Int?? = nil) {
        var json = raw()
        var s = read()
        if let on { s.on = on }
        if let perMinute { s.perMinute = perMinute }
        for (k, v) in s.json { json[k] = v }
        try? FileManager.default.createDirectory(atPath: (file as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: json, options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: file), options: .atomic)
        }
        setting = s
        stamp = modDate()
    }

    // MARK: Test

    /// Handry --test-watch <dir>: on + 60, then auto, then off, in <dir>/watch.json; prints the three states read back.
    static func runTest(dir: String) -> Never {
        let w = ScreenWatch(dir: dir)
        w.write(on: true, perMinute: .some(60))
        let first = w.read().json
        w.write(perMinute: .some(nil))
        let second = w.read().json
        w.write(on: false)
        let third = w.read().json
        let out: [String: Any] = ["on60": first, "auto": second, "off": third]
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) {
            print(line)
        }
        exit(0)
    }
}
