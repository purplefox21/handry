// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// handry-say: Handry's voice, kept warm. The server (voice/speaker.js) starts it once and writes one JSON
// line per sentence on stdin; it speaks them in order with the Mac's own voices (the same ones `say` uses)
// and answers on stdout when each one really starts and ends. `say` loads its voice anew for every
// sentence (about half a second before the first sound on this Mac); a synthesizer that stays loaded
// starts in a few hundredths of a second.
//   in:  {"id":"7","text":"Tamam, bakıyorum.","voice":"Yelda"}   speak (queued after the ones before)
//        {"id":"8","text":"…","voice":"Yelda","file":"/tmp/x.aiff"}  write to a file instead (tests: no sound)
//        {"stop":true}                                             stop now and forget the queue
//   out: {"id":"7","event":"start"} {"id":"7","event":"done"} {"id":"7","event":"stopped"} {"event":"ready"}
// Ends when stdin closes.
import AppKit

final class Voice: NSObject, NSSpeechSynthesizerDelegate {
    // Replaced after a stop: the stopped one may still report "finished" a moment later, and that must not
    // be taken for the next sentence (it would be marked done while it is still sounding).
    private var synth = NSSpeechSynthesizer()
    private var queue: [[String: String]] = []
    private var current: [String: String]?
    private var started = false
    private var voiceName = ""

    override init() {
        super.init()
        synth.delegate = self
    }

    func emit(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj), let line = String(data: data, encoding: .utf8) else { return }
        FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
    }

    private func use(voice name: String) {
        guard !name.isEmpty, name != voiceName else { return }
        voiceName = name
        let wanted = name.lowercased()
        if let v = NSSpeechSynthesizer.availableVoices.first(where: { $0.rawValue.lowercased().hasSuffix(".\(wanted)") || $0.rawValue.lowercased().contains(wanted) }) {
            synth.setVoice(v)
        }
    }

    func take(_ line: String) {
        guard let data = line.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        if obj["stop"] as? Bool == true {
            queue.removeAll()
            if let id = current?["id"] {
                current = nil
                synth.delegate = nil
                synth.stopSpeaking()
                synth = NSSpeechSynthesizer()
                synth.delegate = self
                voiceName = ""
                emit(["id": id, "event": "stopped"])
            }
            return
        }
        var item: [String: String] = [:]
        for key in ["id", "text", "voice", "file"] { if let v = obj[key] as? String { item[key] = v } }
        guard let text = item["text"], !text.isEmpty else { return }
        queue.append(item)
        if current == nil { next() }
    }

    private func next() {
        guard !queue.isEmpty else { current = nil; return }
        let item = queue.removeFirst()
        current = item
        started = false
        use(voice: item["voice"] ?? "")
        let ok: Bool
        if let file = item["file"] {
            ok = synth.startSpeaking(item["text"] ?? "", to: URL(fileURLWithPath: file))
            started = true
            emit(["id": item["id"] ?? "", "event": "start"])
        } else {
            ok = synth.startSpeaking(item["text"] ?? "")
        }
        if !ok {
            emit(["id": item["id"] ?? "", "event": "done", "ok": false])
            next()
        }
    }

    func speechSynthesizer(_ sender: NSSpeechSynthesizer, willSpeakWord characterRange: NSRange, of string: String) {
        guard sender === synth, !started, let id = current?["id"] else { return }
        started = true
        emit(["id": id, "event": "start"])
    }

    func speechSynthesizer(_ sender: NSSpeechSynthesizer, didFinishSpeaking finishedSpeaking: Bool) {
        guard sender === synth, let id = current?["id"] else { return }
        if !started { emit(["id": id, "event": "start"]) }
        emit(["id": id, "event": "done", "ok": finishedSpeaking])
        current = nil
        next()
    }
}

setvbuf(stdout, nil, _IONBF, 0)
let voice = Voice()
var pending = Data()
FileHandle.standardInput.readabilityHandler = { handle in
    let chunk = handle.availableData
    if chunk.isEmpty { exit(0) }
    DispatchQueue.main.async {
        pending.append(chunk)
        while let nl = pending.firstIndex(of: 0x0A) {
            let line = String(data: pending[pending.startIndex..<nl], encoding: .utf8) ?? ""
            pending.removeSubrange(pending.startIndex...nl)
            voice.take(line)
        }
    }
}
voice.emit(["event": "ready"])
RunLoop.main.run()
