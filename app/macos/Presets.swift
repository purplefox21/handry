// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Modes ("Mod"): ready choices that set the separate switches in one go: voice mode, watching the screen,
// silent mode, game mode's arrow keys and Handry's pointer. Which one is on is worked out from the real
// switches each time (none of them: "Özel"); only the last chosen name is kept, for the tooltip.
// "Sormadan Yap" is never part of one. Said or typed, the server asks for one through
// ~/.jevis/preset-request.json { name, at } (core/presets.js); the app applies it and deletes the file.
import Foundation

/// The switches a preset sets.
struct ModeSwitches {
    var voice = false
    var watch = false
    var watchRate: Int? = nil   // nil: auto
    var silent = false
    var arrows = false
    var pointer = "mouse"

    func same(_ o: ModeSwitches) -> Bool {
        voice == o.voice && watch == o.watch && (!watch || watchRate == o.watchRate) && silent == o.silent && arrows == o.arrows && pointer == o.pointer
    }

    var json: [String: Any] {
        ["voice": voice, "watch": watch ? (watchRate.map { $0 as Any } ?? "auto") : false, "silent": silent, "arrows": arrows, "pointer": pointer]
    }
}

enum Preset: String, CaseIterable {
    case everyday, handsFree = "hands-free", quietWork = "quiet-work", game

    var switches: ModeSwitches {
        switch self {
        case .everyday: return ModeSwitches(voice: false, watch: false, watchRate: nil, silent: false, arrows: false, pointer: "mouse")
        case .handsFree: return ModeSwitches(voice: true, watch: true, watchRate: nil, silent: false, arrows: false, pointer: "mouse")
        case .quietWork: return ModeSwitches(voice: true, watch: true, watchRate: nil, silent: true, arrows: false, pointer: "mouse")
        case .game: return ModeSwitches(voice: true, watch: true, watchRate: 5, silent: true, arrows: true, pointer: "mouse")
        }
    }

    var title: String {
        switch self {
        case .everyday: return L("Günlük", "Everyday")
        case .handsFree: return L("Eller Serbest", "Hands-free")
        case .quietWork: return L("Sessiz Çalışma", "Quiet Work")
        case .game: return L("Oyun", "Game")
        }
    }

    /// What it sets, in one line (the menu item's tooltip).
    var tip: String {
        switch self {
        case .everyday: return L("Sürekli dinlemez (⌥Space, “Hey \(APP_NAME)” ve bas-konuş her zamanki gibi), ekranı izlemez, sesli cevap verir.",
                                 "Doesn't listen all the time (⌥Space, “Hey \(APP_NAME)” and push-to-talk as usual), doesn't watch the screen, answers aloud.")
        case .handsFree: return L("Sürekli dinler, ekranı izler (oto), sesli cevap verir.", "Listens all the time, watches the screen (auto), answers aloud.")
        case .quietWork: return L("Sürekli dinler, ekranı izler (oto), cevapları sesli değil ekrana yazar.", "Listens all the time, watches the screen (auto), writes answers on the screen instead of speaking.")
        case .game: return L("Sürekli dinler, ekranı dakikada 5 kez izler, cevapları ekrana yazar, yönler ok tuşuna basar.", "Listens all the time, looks at the screen 5 times a minute, writes answers on the screen, directions press the arrow keys.")
        }
    }

    static func matching(_ s: ModeSwitches) -> Preset? { allCases.first { $0.switches.same(s) } }
}

/// The switches that live in files (~/.jevis, or a stand-in folder for the test).
final class ModeFiles {
    let dir: String
    init(dir: String = "\(HOME)/.jevis") { self.dir = dir }

    private func file(_ name: String) -> String { (dir as NSString).appendingPathComponent(name) }
    private func json(_ name: String) -> [String: Any]? {
        guard let data = FileManager.default.contents(atPath: file(name)) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }
    private func write(_ name: String, _ value: [String: Any]) {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        if let data = try? JSONSerialization.data(withJSONObject: value) {
            try? data.write(to: URL(fileURLWithPath: file(name)), options: .atomic)
        }
    }

    var silent: Bool { json("silent.json")?["on"] as? Bool ?? false }
    var arrows: Bool { json("arrow-mode.json")?["on"] as? Bool ?? false }
    var pointer: String {
        let m = json("cursor.json")?["mode"] as? String ?? "mouse"
        return m == "active" ? "mouse" : (["off", "mouse", "always"].contains(m) ? m : "mouse")
    }

    /// The switches now: voice mode is the app's own state; the rest from the files.
    func read(voice: Bool, watch: WatchSetting) -> ModeSwitches {
        ModeSwitches(voice: voice, watch: watch.on, watchRate: watch.perMinute, silent: silent, arrows: arrows, pointer: pointer)
    }

    /// As the menu's Sessiz Mod writes it.
    func writeSilent(_ on: Bool) { write("silent.json", ["on": on, "at": Int(Date().timeIntervalSince1970 * 1000)]) }

    /// Show-only mode (core/show-only.js): { on, at }; not part of any preset (it changes what Handry may do, not how it looks or sounds).
    var showOnly: Bool { json("show-only.json")?["on"] as? Bool ?? false }
    func writeShowOnly(_ on: Bool) { write("show-only.json", ["on": on, "at": Int(Date().timeIntervalSince1970 * 1000)]) }

    /// As core/arrows.js writes it: { on, since }.
    func writeArrows(_ on: Bool) {
        write("arrow-mode.json", ["on": on, "since": on ? ISO8601DateFormatter().string(from: Date()) as Any : NSNull()])
    }

    /// The two modes the server keeps (core/background.js, core/watcher.js): the file, else ~/.jevis/config.json, else the default.
    private func mode(_ name: String, config key: String, _ allowed: [String]) -> String? {
        let set = (json("config.json")?[key] as? [String: Any])?["mode"] as? String
        return [json(name)?["mode"] as? String, set].compactMap { $0 }.first { allowed.contains($0) }
    }
    static let watcherModes = ["off", "saver", "fast"]
    var background: Bool { mode("background.json", config: "background", ["off", "on"]) == "on" }
    func writeBackground(_ on: Bool) { write("background.json", ["mode": on ? "on" : "off"]) }
    var watcher: String { mode("watcher-mode.json", config: "watcher", Self.watcherModes) ?? "saver" }
    func writeWatcher(_ mode: String) { if Self.watcherModes.contains(mode) { write("watcher-mode.json", ["mode": mode]) } }

    /// The pointer's mode, keeping its size (the app itself goes through HandryPointer.choose).
    func writePointer(_ mode: String) {
        var c = json("cursor.json") ?? [:]
        c["mode"] = mode
        if c["scale"] == nil { c["scale"] = 2.5 }
        write("cursor.json", c)
    }

    /// A preset asked for by voice or typing: read once and deleted; older than a minute: dropped.
    func takeRequest() -> Preset? {
        guard let j = json("preset-request.json") else { return nil }
        try? FileManager.default.removeItem(atPath: file("preset-request.json"))
        let at = (j["at"] as? NSNumber)?.doubleValue ?? 0
        guard Date().timeIntervalSince1970 * 1000 - at < 60_000, let name = j["name"] as? String else { return nil }
        return Preset(rawValue: name)
    }

    // MARK: Test

    /// Handry --test-presets <dir>: each preset's switches written to <dir> and read back, the preset the matcher
    /// finds from them, one other combination ("custom") and a request file taken. One JSON line, no window.
    static func runTest(dir: String) -> Never {
        let files = ModeFiles(dir: dir)
        let watch = ScreenWatch(dir: dir)
        var out: [String: Any] = [:]
        func apply(_ s: ModeSwitches) -> ModeSwitches {
            watch.write(on: s.watch, perMinute: .some(s.watchRate))
            files.writeSilent(s.silent)
            files.writeArrows(s.arrows)
            files.writePointer(s.pointer)
            return files.read(voice: s.voice, watch: watch.read())
        }
        for p in Preset.allCases {
            let back = apply(p.switches)
            var row = back.json
            row["derived"] = Preset.matching(back)?.rawValue ?? "custom"
            out[p.rawValue] = row
        }
        var other = Preset.everyday.switches
        other.pointer = "always"
        let back = apply(other)
        var row = back.json
        row["derived"] = Preset.matching(back)?.rawValue ?? "custom"
        out["everyday+pointerAlways"] = row
        let now = Int(Date().timeIntervalSince1970 * 1000)
        if let data = try? JSONSerialization.data(withJSONObject: ["name": "game", "at": now]) {
            try? data.write(to: URL(fileURLWithPath: (dir as NSString).appendingPathComponent("preset-request.json")))
        }
        let taken = files.takeRequest()
        out["request"] = ["taken": taken?.rawValue ?? NSNull(), "fileLeft": FileManager.default.fileExists(atPath: (dir as NSString).appendingPathComponent("preset-request.json"))]
        let before = [files.background ? "on" : "off", files.watcher]
        files.writeBackground(true)
        files.writeWatcher("fast")
        files.writeWatcher("nonsense")
        out["modes"] = ["before": before, "after": [files.background ? "on" : "off", files.watcher]]
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) {
            print(line)
        }
        exit(0)
    }

    /// Handry --test-showonly <dir>: show-only mode written and read back in <dir>/show-only.json (as the menu writes it,
    /// as core/show-only.js reads it), and not touched by a preset. One JSON line, no window.
    static func runShowOnlyTest(dir: String) -> Never {
        let files = ModeFiles(dir: dir)
        var out: [String: Any] = ["start": files.showOnly]
        files.writeShowOnly(true)
        out["on"] = files.showOnly
        let raw = (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: (dir as NSString).appendingPathComponent("show-only.json"))))) as? [String: Any]
        out["fileOn"] = raw?["on"] as? Bool ?? false
        out["fileAt"] = (raw?["at"] as? Int ?? 0) > 0
        files.writeSilent(true)
        files.writeArrows(false)
        out["afterOtherModes"] = files.showOnly
        files.writeShowOnly(false)
        out["off"] = files.showOnly
        if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
        exit(0)
    }
}
