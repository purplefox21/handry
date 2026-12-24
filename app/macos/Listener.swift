// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's ears. Listener turns speech into text while it is spoken (Apple's
// on-device recognizer, Turkish or English by the app's language), notices
// when a phrase has ended (a short silence), keeps the phrase as a 16 kHz WAV
// for whisper, and can wait for "Hey Handry" in the background.
//
// Waiting for "Hey Handry" is cheap: only a loudness check runs all the time.
// When someone starts speaking after a pause, the recognizer listens to the
// first three seconds; if they don't start with "Hey Handry" it stops again.
// Voice mode (setOpen, "always listening"): every phrase is recognized, on the
// Mac (Apple's on-device recognizer when the Mac has it), and handed over when
// it ends (onOpenFinal); the server's talker decides whether it was meant for
// Handry. Its audio is never written to disk. It also listens while Handry
// speaks, so the user can talk over it (onOpenPartial says Handry is talking).
// Timing uses the audio itself (frames heard), so a WAV file can be run
// through exactly the same steps as the microphone (see runFileTest).
// While it listens (voice mode or the wake word) it writes numbers only, never
// words or audio, to ~/.jevis/listener.json every 5 seconds (status(); the last of them stays in
// listener-last.json with startedAt / stoppedAt when listening stops), and a
// watchdog restarts the microphone when its buffers stop coming.
// Instant words (S19): while the front app has a profile (core/profiles.js), the server gives a few short phrases
// ("dur", "başlat", "kes"; VoiceMode.swift › InstantWords polls them). A live partial of at most 3 words that ends
// with one of them fires at once (onInstant), before the sentence ends: once per phrase, at most 3 a second; the
// final sentence then says instantDone, so the server doesn't run it again. Only the phrase and times go out.
import AVFoundation
import Speech
import CoreAudio

final class Listener {

    /** Words the server wrote for the recognizer (~/.jevis/vocabulary.json), read again when the file changes. */
    private static var vocabularyCache: (stamp: Date, words: [String])?
    static func vocabulary() -> [String] {
        let file = "\(HOME)/.jevis/vocabulary.json"
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: file), let stamp = attrs[.modificationDate] as? Date else { return [] }
        if let cached = vocabularyCache, cached.stamp == stamp { return cached.words }
        guard let data = FileManager.default.contents(atPath: file),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let words = json["words"] as? [String] else { return [] }
        let clean = words.filter { !$0.isEmpty && $0.count <= 40 }
        vocabularyCache = (stamp, clean)
        return clean
    }
    enum Mode { case off, waiting, candidate, active }

    // Called on the main thread.
    var onWake: () -> Void = {}
    var onStart: () -> Void = {}
    var onPartial: (String) -> Void = { _ in }
    var onFinal: (_ text: String, _ wav: URL?, _ woke: Bool) -> Void = { _, _, _ in }
    var onCancel: () -> Void = {}
    var onError: (String) -> Void = { _ in }
    /// How loud the voice is while listening for a command, 0…1, about 25 times a second (the bar's wave).
    var onLevel: (Float) -> Void = { _ in }
    /// Voice mode: the words of a phrase as they are heard (and whether Handry is talking just then).
    var onOpenPartial: (_ text: String, _ handrySpeaking: Bool) -> Void = { _, _ in }
    /// Voice mode: a finished phrase; confidence 0…1 (-1 when the recognizer gave none); when it was
    /// said, as wall-clock milliseconds (start, and the end of the voice).
    var onOpenFinal: (_ text: String, _ confidence: Double, _ startedAt: Double, _ endedAt: Double) -> Void = { _, _, _, _ in }
    /// Voice mode: an instant word heard in the live words (phrase as the server listed it; times in ms since 1970:
    /// heardAt when this phrase's voice began, wordAt now, utteranceAt the phrase's startedAt as onOpenFinal gives it;
    /// alone: the live words were just the phrase, so heardAt is when the word began).
    /// Called on the listener's queue (no hop to the main thread: the post goes out at once).
    var onInstant: (_ phrase: String, _ heardAt: Double, _ wordAt: Double, _ utteranceAt: Double, _ confidence: Double, _ alone: Bool) -> Void = { phrase, heard, word, utterance, sure, alone in
        InstantWords.shared.fire(phrase: phrase, heardAt: heard, wordAt: word, utteranceAt: utterance, confidence: sure, alone: alone)
    }
    /// The instant words now (folded the Turkish way); the server's list by default (InstantWords), a test's own.
    var instantPhrases: () -> [String] = { InstantWords.shared.phrases() }

    /// Seconds of silence that end a phrase.
    var endSilence = 0.9
    /// …in voice mode, a little shorter: the answer should come quickly (Turkish pauses inside a sentence are shorter).
    var openEndSilence = 0.7
    var preferBuiltInMic = true

    private let q = DispatchQueue(label: "jevis.listener")
    private let engine = AVAudioEngine()
    private var engineRunning = false
    private var restartWaiting = false
    private var fileMode = false
    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: L("tr-TR", "en-US")))
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var generation = 0
    private var converter: AVAudioConverter?
    private let small = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16000, channels: 1, interleaved: false)!

    private(set) var mode = Mode.off { didSet { noteActive() } }
    private var wake = false
    private var open = false           // voice mode: always listening
    private var openPhrase = false { didSet { noteActive() } }  // the phrase now was heard by voice mode (not after the wake word)
    // what the main thread asks (isActive), kept apart from `q`: opening the microphone can hold `q` for seconds
    private let activeLock = NSLock()
    private var activeNow = false
    private func noteActive() { let a = mode == .active && !openPhrase; activeLock.lock(); activeNow = a; activeLock.unlock() }
    private var confidence = -1.0
    private var phraseWall = 0.0       // wall clock (s) when the phrase started (with the moment kept before the voice)
    private var voiceWall = 0.0        // …and when its voice began (the buffer that crossed the floor)
    private var instantThisPhrase = false  // an instant word already fired for this phrase
    private var instantTimes: [Double] = []
    private var endedWall = 0.0        // …and when its voice ended
    private var listening: Bool { wake || open }
    private var clock = 0.0           // seconds of audio heard
    private var noiseFloor: Float = -55
    private var lastVoice = -100.0
    private var phraseStart = 0.0
    private var preroll: [(buffer: AVAudioPCMBuffer, samples: [Float], seconds: Double)] = []
    private var samples: [Float] = []
    private var text = ""
    private var heard = false          // words of the command have been recognized
    private var woke = false
    private var pushToTalk = false
    private var finishing = false
    private var wakeEnd: Double?       // where "Hey Foxie" ends in the phrase audio (seconds)
    private var wakeWords = 2          // how many words "Hey Foxie" took in the text
    private var levelAt = -1.0

    // Continuous sound (an ad, music, a game, a fan) never pauses for 0.25 s, so no phrase would begin.
    private var voicedRunStart = 0.0   // audio clock: where the voiced run without a 0.25 s pause began
    private var lastNoPauseStart = -100.0
    private var lastOpenEnd = -100.0   // audio clock: when voice mode's last phrase ended

    // Counters (numbers only) for ~/.jevis/listener.json; counts are since listening came on.
    /// Wall clock in seconds; the self-test (runSimTest) gives a fake one.
    var now: () -> Double = { Date().timeIntervalSince1970 }
    private var simulated = false      // runSimTest: no recognizer, and the "engine" counts as running
    private var listenSince: Double?
    private var bufferTimes: [Double] = []
    private var lastBufferWall = 0.0
    private var lastVoiceWall = 0.0
    private var engineStartedWall = 0.0
    private var lastWatchdog = -100.0
    private var lastDb: Float = -100
    private var phrasesBegun = 0, phrasesBegunNoPause = 0, phrasesDelivered = 0, phrasesEmpty = 0, phrasesNoSpeech = 0, phrasesCutAt20s = 0
    private var engineRestarts = 0, watchdogRestarts = 0, instantFired = 0
    private var statusTimer: DispatchSourceTimer?
    private var ticks = 0
    static var statusFile: String { "\(HOME)/.jevis/listener.json" }

    /// "Hey Foxie" and how the recognizer may write it (core/brand.js, via Info.plist).
    static let wakePattern = try! NSRegularExpression(
        pattern: Bundle.main.infoDictionary?["WakePattern"] as? String
            ?? "^\\s*(?:hey|hei|hay|hi|ey|ay|he)[\\s,.!]*(?:foxie|foxy|foxi|foksi|foksy|foksie|fogsi|fuksi|focsi|fox|foks)(?![\\p{L}\\p{N}])[\\s,.!?:;-]*",
        options: [.caseInsensitive])

    /// The command after "Hey Foxie" / "Hey Handry", or nil when the text doesn't start with it.
    static func afterWake(_ text: String) -> String? {
        let ns = text as NSString
        guard let m = wakePattern.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return ns.substring(from: m.range.upperBound).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: Switching

    func setWake(_ on: Bool) {
        q.async {
            self.wake = on
            if on, self.mode == .off { self.mode = .waiting }
            if !on, !self.open, self.mode == .waiting || self.mode == .candidate { self.cancelRecognition(); self.mode = .off }
            self.updateEngine()
            self.updateStatus()
        }
    }

    /// Voice mode on or off. Off: back to waiting for "Hey Handry" (if that is on) or to nothing.
    func setOpen(_ on: Bool) {
        q.async {
            self.open = on
            // the instant words of the app in front (S19): asked of the server every 2 s while voice mode is on
            if !self.fileMode && !self.simulated { InstantWords.shared.setPolling(on) }
            if on, self.mode == .off { self.mode = .waiting }
            if !on {
                if self.mode == .active && self.openPhrase || self.mode == .candidate { self.cancelRecognition(); self.openPhrase = false; self.mode = self.wake ? .waiting : .off }
                else if self.mode == .waiting && !self.wake { self.mode = .off }
            }
            self.updateEngine()
            self.updateStatus()
        }
    }

    /// Push to talk (ends when finish() is called) or the mic button (ends on silence).
    func startActive(pushToTalk: Bool) {
        q.async {
            if self.mode == .active {
                // voice mode was already hearing a phrase: it becomes this one
                if self.openPhrase {
                    self.openPhrase = false
                    self.pushToTalk = pushToTalk
                    DispatchQueue.main.async { self.onStart() }
                }
                return
            }
            self.pushToTalk = pushToTalk
            self.woke = false
            if self.mode == .candidate {
                self.mode = .active
            } else {
                self.beginRecognition(keepSeconds: 0.3)
                self.mode = .active
            }
            self.updateEngine()
            DispatchQueue.main.async { self.onStart() }
        }
    }

    /// Ends the phrase now (push to talk released).
    func finish() {
        q.async { if self.mode == .active { self.finishPhrase() } }
    }

    /// Drops the phrase without sending anything.
    func cancel() {
        q.async {
            guard self.mode == .active || self.mode == .candidate else { return }
            let quiet = self.openPhrase || self.mode == .candidate
            self.cancelRecognition()
            self.openPhrase = false
            self.mode = self.listening ? .waiting : .off
            self.updateEngine()
            if !quiet { DispatchQueue.main.async { self.onCancel() } }
        }
    }

    /// Listening to a command the user gave (push to talk, the mic button, "Hey Handry"); not voice mode's phrases.
    /// The main thread asks this, so it never waits for `q` (a q.sync here froze the whole app: `q` was starting the
    /// microphone, the microphone waited for its change notice to be delivered, and that waited for the main thread).
    var isActive: Bool { activeLock.lock(); defer { activeLock.unlock() }; return activeNow }

    // MARK: Microphone

    /// Can this Mac turn speech in the app's language into text without Apple's servers?
    static var recognizesOnDevice: Bool {
        SFSpeechRecognizer(locale: Locale(identifier: L("tr-TR", "en-US")))?.supportsOnDeviceRecognition ?? false
    }

    static func requestPermissions(_ done: @escaping (_ mic: Bool, _ speech: Bool) -> Void) {
        AVCaptureDevice.requestAccess(for: .audio) { mic in
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async { done(mic, status == .authorized) }
            }
        }
    }

    private func updateEngine() {
        guard !fileMode else { return }
        let needed = listening || mode == .active
        if needed && !engineRunning { startEngine() }
        if !needed && engineRunning { stopEngine() }
    }

    private func startEngine(quiet: Bool = false) {
        let input = engine.inputNode
        if preferBuiltInMic, let id = Listener.builtInMicrophone(), let unit = input.audioUnit {
            // Bluetooth headphones switch to low-quality "call" audio while their mic is open.
            var device = id
            AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &device, UInt32(MemoryLayout<AudioDeviceID>.size))
        }
        let format = input.outputFormat(forBus: 0)
        engineStartedWall = now()
        guard format.sampleRate > 0 else {
            if !quiet { DispatchQueue.main.async { self.onError(L("Mikrofon bulunamadı.", "No microphone found.")) } }
            return
        }
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self, let copy = Listener.copy(buffer) else { return }
            self.q.async { self.process(copy) }
        }
        do {
            try engine.start()
            engineRunning = true
        } catch {
            if !quiet { DispatchQueue.main.async { self.onError(L("Mikrofon açılamadı: \(error.localizedDescription)", "Couldn't open the microphone: \(error.localizedDescription)")) } }
        }
    }

    private func stopEngine() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        engineRunning = false
    }

    /// After a device change (headphones plugged in…) the tap has to be set up again. The notice comes on the audio
    /// engine's own thread and the engine waits until it is handled: no queue is named here (`queue: .main` made the engine
    /// wait for the main thread), and the work only goes to `q`.
    func followDeviceChanges() {
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
            self?.restartEngine()
        }
    }

    /// Several notices in a row (a Bluetooth headset connecting) are one restart.
    func restartEngine() {
        q.async {
            guard !self.restartWaiting else { return }
            self.restartWaiting = true
            self.q.asyncAfter(deadline: .now() + 0.3) {
                self.restartWaiting = false
                guard self.engineRunning else { return }
                self.stopEngine()
                self.converter = nil
                self.startEngine()
                self.engineRestarts += 1
            }
        }
    }

    /// Handry --test-startup: the microphone takes `seconds` to open and sends its notice meanwhile, while the main thread
    /// asks isActive. How long the main thread and the notice had to wait (s). No microphone, no engine start.
    func busyTest(seconds: Double) -> [String: Double] {
        followDeviceChanges()
        let sent = DispatchGroup()
        var notice = -1.0
        sent.enter()
        q.async {
            DispatchQueue.global().async {
                let t = Date()
                NotificationCenter.default.post(name: .AVAudioEngineConfigurationChange, object: self.engine)
                notice = Date().timeIntervalSince(t)
                sent.leave()
            }
            Thread.sleep(forTimeInterval: seconds)
        }
        Thread.sleep(forTimeInterval: 0.2)
        let t = Date()
        _ = isActive
        let asked = Date().timeIntervalSince(t)
        _ = sent.wait(timeout: .now() + 3)   // the main thread is held here, as in the freeze
        return ["main": asked, "notice": notice]
    }

    // MARK: Watchdog and counters

    /// Listening came on: counters from zero and a tick a second (watchdog; the file every 5 s). Off: the file goes.
    private func updateStatus() {
        if listening {
            guard listenSince == nil else { return }
            listenSince = now()
            phrasesBegun = 0; phrasesBegunNoPause = 0; phrasesDelivered = 0; phrasesEmpty = 0; phrasesNoSpeech = 0; phrasesCutAt20s = 0
            engineRestarts = 0; watchdogRestarts = 0; instantFired = 0; ticks = 0
            guard !fileMode else { return }
            writeStatus()
            let timer = DispatchSource.makeTimerSource(queue: q)
            timer.schedule(deadline: .now() + 1, repeating: 1)
            timer.setEventHandler { [weak self] in self?.tick() }
            timer.resume()
            statusTimer = timer
        } else if let since = listenSince {
            // the last counters stay after listening stops (listener-last.json: numbers only, plus when it began and
            // ended), so a session can be looked at afterwards; listener.json goes as before
            if !fileMode { writeLastStatus(since: since) }
            listenSince = nil
            statusTimer?.cancel()
            statusTimer = nil
            if !fileMode { try? FileManager.default.removeItem(atPath: Listener.statusFile) }
        }
    }

    private func tick() {
        watchdog()
        ticks += 1
        if ticks % 5 == 0, !fileMode { writeStatus() }
    }

    /// The tap can stop delivering buffers while the engine still says it runs (or the engine failed to start):
    /// no buffer for 3 s while listening → tap and engine set up again, at most once every 10 s.
    private func watchdog() {
        guard listening, simulated || !fileMode else { return }
        let t = now()
        guard t - max(lastBufferWall, engineStartedWall) > 3, t - lastWatchdog >= 10 else { return }
        lastWatchdog = t
        watchdogRestarts += 1
        if simulated { engineStartedWall = t; return }
        if engineRunning { stopEngine() }
        converter = nil
        startEngine(quiet: true)
    }

    /// Numbers only: never a word or a sound of what was said.
    func status() -> [String: Any] {
        let t = now()
        bufferTimes.removeAll { t - $0 > 5 }
        let modeName: String = { switch mode { case .off: return "off"; case .waiting: return "waiting"; case .candidate: return "candidate"; case .active: return openPhrase ? "phrase" : "active" } }()
        let inRun = lastVoice > -50 && clock - lastVoice <= 0.25
        func r(_ v: Double, _ p: Double = 10) -> Double { (v * p).rounded() / p }
        return [
            "at": Int(t * 1000), "open": open, "wake": wake, "mode": modeName,
            "engineRunning": simulated ? true : engineRunning && engine.isRunning,
            "buffersInLast5s": bufferTimes.count,
            "lastBufferAgoMs": lastBufferWall > 0 ? Int((t - lastBufferWall) * 1000) : -1,
            "lastVoiceAgoSec": lastVoiceWall > 0 ? r(t - lastVoiceWall) : -1,
            "noiseFloorDb": r(Double(noiseFloor)), "lastDb": r(Double(lastDb)),
            "voicedRunSec": inRun ? r(lastVoice - voicedRunStart) : 0,
            "phrasesBegun": phrasesBegun, "phrasesBegunNoPause": phrasesBegunNoPause, "phrasesDelivered": phrasesDelivered,
            "phrasesEmpty": phrasesEmpty, "phrasesNoSpeech": phrasesNoSpeech, "phrasesCutAt20s": phrasesCutAt20s,
            "engineRestarts": engineRestarts, "watchdogRestarts": watchdogRestarts, "instantFired": instantFired,
            "sinceSec": listenSince.map { r(t - $0) } ?? -1
        ]
    }

    static var lastStatusFile: String { "\(HOME)/.jevis/listener-last.json" }

    /// The counters as listening stops, with startedAt / stoppedAt (ms since 1970): ~/.jevis/listener-last.json.
    func lastStatus(since: Double) -> [String: Any] {
        var s = status()
        s["startedAt"] = Int(since * 1000)
        s["stoppedAt"] = Int(now() * 1000)
        return s
    }

    private func writeLastStatus(since: Double) {
        guard let data = try? JSONSerialization.data(withJSONObject: lastStatus(since: since), options: [.sortedKeys]) else { return }
        try? FileManager.default.createDirectory(atPath: "\(HOME)/.jevis", withIntermediateDirectories: true)
        try? data.write(to: URL(fileURLWithPath: Listener.lastStatusFile), options: .atomic)
    }

    private func writeStatus() {
        guard let data = try? JSONSerialization.data(withJSONObject: status(), options: [.sortedKeys]) else { return }
        try? FileManager.default.createDirectory(atPath: "\(HOME)/.jevis", withIntermediateDirectories: true)
        try? data.write(to: URL(fileURLWithPath: Listener.statusFile), options: .atomic)
    }

    static func builtInMicrophone() -> AudioDeviceID? {
        var address = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyDevices, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
        var size: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size) == noErr else { return nil }
        var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &address, 0, nil, &size, &ids) == noErr else { return nil }
        for id in ids {
            var transport: UInt32 = 0
            var tsize = UInt32(MemoryLayout<UInt32>.size)
            var taddr = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyTransportType, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
            guard AudioObjectGetPropertyData(id, &taddr, 0, nil, &tsize, &transport) == noErr, transport == kAudioDeviceTransportTypeBuiltIn else { continue }
            var saddr = AudioObjectPropertyAddress(mSelector: kAudioDevicePropertyStreams, mScope: kAudioDevicePropertyScopeInput, mElement: kAudioObjectPropertyElementMain)
            var ssize: UInt32 = 0
            if AudioObjectGetPropertyDataSize(id, &saddr, 0, nil, &ssize) == noErr, ssize > 0 { return id }
        }
        return nil
    }

    // MARK: Audio

    private static func copy(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let out = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: buffer.frameLength) else { return nil }
        out.frameLength = buffer.frameLength
        let channels = Int(buffer.format.channelCount)
        if let src = buffer.floatChannelData, let dst = out.floatChannelData {
            for c in 0..<channels { dst[c].update(from: src[c], count: Int(buffer.frameLength)) }
        } else if let src = buffer.int16ChannelData, let dst = out.int16ChannelData {
            for c in 0..<channels { dst[c].update(from: src[c], count: Int(buffer.frameLength)) }
        } else {
            return nil
        }
        return out
    }

    private func level(_ buffer: AVAudioPCMBuffer) -> Float {
        let n = Int(buffer.frameLength)
        guard n > 0 else { return -100 }
        var sum: Float = 0
        if let data = buffer.floatChannelData?[0] {
            for i in 0..<n { sum += data[i] * data[i] }
        } else if let data = buffer.int16ChannelData?[0] {
            for i in 0..<n { let v = Float(data[i]) / 32768; sum += v * v }
        }
        let rms = sqrt(sum / Float(n))
        return rms > 0 ? 20 * log10(rms) : -100
    }

    private func toSmall(_ buffer: AVAudioPCMBuffer) -> [Float] {
        if converter == nil || converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: small) }
        guard let converter else { return [] }
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / buffer.format.sampleRate) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: small, frameCapacity: capacity) else { return [] }
        var given = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return buffer
        }
        guard let data = out.floatChannelData?[0] else { return [] }
        return Array(UnsafeBufferPointer(start: data, count: Int(out.frameLength)))
    }

    private func jevisSpeaking() -> Bool {
        let flag = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".jevis/speaking").path
        guard let date = (try? FileManager.default.attributesOfItem(atPath: flag))?[.modificationDate] as? Date else { return false }
        return Date().timeIntervalSince(date) < 120
    }

    private func process(_ buffer: AVAudioPCMBuffer) {
        let wall = now()
        lastBufferWall = wall
        bufferTimes.append(wall)
        if bufferTimes.count > 400 { bufferTimes.removeAll { wall - $0 > 5 } }
        guard mode != .off else { return }
        let seconds = Double(buffer.frameLength) / buffer.format.sampleRate
        clock += seconds
        let db = level(buffer)
        lastDb = db
        let voiced = db > max(noiseFloor + 12, -50)
        if !voiced { noiseFloor = noiseFloor * 0.97 + min(db, -25) * 0.03 }
        let quietFor = clock - lastVoice
        if voiced {
            if quietFor > 0.25 { voicedRunStart = clock - seconds }
            lastVoice = clock
            lastVoiceWall = wall
            // A steady sound that never pauses (a fan, a music bed, an ad, a game) becomes the floor: the floor only
            // adapts on unvoiced buffers, so without this the sound stays "voiced" for ever and no pause ever comes.
            // Only after 2.5 s without a 0.25 s pause (speech pauses that long between phrases, and a run of
            // speech rarely lasts longer), and at most 3 dB a second, so 4 s of unbroken speech lifts it by ~4.5 dB
            // at most (and it falls back within a second of quiet). It aims 6 dB under the sound: music at -30 dB
            // over a -55 dB floor is the floor (-36, below -30 - 12) after ~6 s of creeping, ~9 s from its start.
            // Never above -25 dB, the cap the quiet-time update already has.
            let run = clock - voicedRunStart
            if run > 2.5, noiseFloor < -25, db - 6 > noiseFloor {
                noiseFloor = min(-25, noiseFloor + Float(min(3 * seconds, Double(db - 6 - noiseFloor) * seconds / 2.5)))
            }
        }
        let pcm = toSmall(buffer)

        switch mode {
        case .off:
            return
        case .waiting:
            preroll.append((buffer, pcm, seconds))
            var kept = preroll.reduce(0) { $0 + $1.seconds }
            while kept > 1.0, !preroll.isEmpty { kept -= preroll.removeFirst().seconds }
            // Voice mode over a sound that never pauses (until the floor has crept up to it): a phrase begins
            // anyway once the sound has gone on for 1.5 s, so words spoken over an ad or music are still recognized
            // (the server decides what was meant for Handry). At most one such start every 4 s, and not within
            // 0.5 s of the last phrase's end, so a long ad makes a phrase every few seconds, not one after another.
            let noPause = open && voiced && quietFor <= 0.25 && clock - voicedRunStart > 1.5
                && clock - lastNoPauseStart >= 4 && clock - lastOpenEnd >= 0.5
            if voiced && quietFor > 0.25 && open || noPause {
                // voice mode: every phrase (also over Handry's own voice: the server tells the two apart)
                beginRecognition(keepSeconds: noPause ? 1.0 : 0.6)
                mode = .active
                openPhrase = true
                woke = false
                pushToTalk = false
                phraseWall = now() - (clock - phraseStart)
                // the voice began with this buffer (or, over a sound without pauses, when the run began)
                voiceWall = now() - (clock - (noPause ? max(phraseStart, voicedRunStart) : clock - seconds))
                phrasesBegun += 1
                if noPause { phrasesBegunNoPause += 1; lastNoPauseStart = clock }
            } else if voiced && quietFor > 0.25 && !jevisSpeaking() {
                // Someone starts speaking after a pause: is it "Hey Handry"?
                beginRecognition(keepSeconds: 1.0)
                mode = .candidate
            }
        case .candidate:
            feed(buffer, pcm)
            if clock - phraseStart > 3.5 || clock - lastVoice > 1.0 {
                cancelRecognition()
                mode = listening ? .waiting : .off
            }
        case .active:
            feed(buffer, pcm)
            if openPhrase {
                // no bar wave for voice mode's phrases (the bar is closed), and no sound or tap
                if finishing { return }
                let elapsed = clock - phraseStart
                if heard && clock - lastVoice > openEndSilence { finishPhrase() }
                else if !heard && elapsed > 5 { cancelRecognition(); openPhrase = false; phrasesNoSpeech += 1; lastOpenEnd = clock; mode = listening ? .waiting : .off; updateEngine() }
                else if elapsed > 20 { phrasesCutAt20s += 1; finishPhrase() }
                return
            }
            if clock - levelAt >= 0.04 {
                levelAt = clock
                let v = min(1, max(0, (db - noiseFloor - 6) / 30))
                DispatchQueue.main.async { self.onLevel(v) }
            }
            if finishing { return }
            let elapsed = clock - phraseStart
            if pushToTalk {
                if elapsed > 60 { finishPhrase() }
            } else if heard && clock - lastVoice > endSilence {
                finishPhrase()
            } else if !heard && elapsed > (woke ? 7 : 8) {
                cancelRecognition()
                mode = listening ? .waiting : .off
                updateEngine()
                DispatchQueue.main.async { self.onCancel() }
            } else if elapsed > 30 {
                finishPhrase()
            }
        }
    }

    private func feed(_ buffer: AVAudioPCMBuffer, _ pcm: [Float]) {
        request?.append(buffer)
        samples.append(contentsOf: pcm)
    }

    // MARK: Recognition

    private func beginRecognition(keepSeconds: Double) {
        cancelRecognition()
        generation += 1
        let gen = generation
        text = ""
        heard = false
        finishing = false
        wakeEnd = nil
        instantThisPhrase = false
        samples = []
        // The moment before the voice started (the "H" of "Hey") is kept.
        var total = 0.0
        var chosen: [(buffer: AVAudioPCMBuffer, samples: [Float], seconds: Double)] = []
        for item in preroll.reversed() {
            if total >= keepSeconds { break }
            chosen.insert(item, at: 0)
            total += item.seconds
        }
        phraseStart = clock - total
        preroll = []

        guard !simulated, let recognizer, recognizer.isAvailable, SFSpeechRecognizer.authorizationStatus() == .authorized else {
            // No live words: the phrase still goes to whisper as a WAV.
            for item in chosen { samples.append(contentsOf: item.samples) }
            return
        }
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
        // The wake word as written and as said ("Hendri"), so the recognizer expects them; then the words of this
        // Mac (its apps, the user's projects, the commands people say), which the server writes to
        // ~/.jevis/vocabulary.json (core/computer.js): "Claude oturumu" instead of "iCloud sizin".
        let fixed = [WAKE_LABEL, APP_NAME, "Hey Hendri", "Hendri", "Hey Foxie", "Foxie", "Hey Fox", "VS Code", "Claude", "Spotify", "Chrome", "Safari", "Xcode", "App Store"]
        req.contextualStrings = Array((fixed + Listener.vocabulary().filter { !fixed.contains($0) }).prefix(100))
        req.taskHint = .dictation
        req.addsPunctuation = true
        request = req
        for item in chosen {
            req.append(item.buffer)
            samples.append(contentsOf: item.samples)
        }
        task = recognizer.recognitionTask(with: req) { [weak self] result, error in
            guard let self else { return }
            self.q.async {
                guard gen == self.generation else { return }
                if let result {
                    if self.woke || self.mode == .candidate, let end = Listener.wakeEnd(result.bestTranscription.segments) { self.wakeEnd = end }
                    if result.isFinal {
                        // how sure the recognizer is (given with the final result only)
                        let sure = result.bestTranscription.segments.map { Double($0.confidence) }.filter { $0 > 0 }
                        self.confidence = sure.isEmpty ? -1 : sure.reduce(0, +) / Double(sure.count)
                    }
                    self.recognized(result.bestTranscription.formattedString, final: result.isFinal)
                }
                else if error != nil, self.finishing { self.deliver() }
            }
        }
    }

    private func recognized(_ full: String, final: Bool) {
        switch mode {
        case .candidate:
            if let command = Listener.afterWake(full) {
                let prefix = String(full.prefix(max(0, full.count - command.count)))
                wakeWords = max(1, prefix.split(whereSeparator: { $0.isWhitespace }).count)
                mode = .active
                woke = true
                pushToTalk = false
                DispatchQueue.main.async { self.onWake(); self.onStart() }
                update(command)
            }
        case .active where openPhrase:
            text = full
            if !full.isEmpty { heard = true }
            let speaking = jevisSpeaking()
            if !final { checkInstant(full) }
            DispatchQueue.main.async { self.onOpenPartial(full, speaking) }
        case .active:
            // The recognizer sometimes rewrites "Hey Handry" later ("Hey J"): drop as many words.
            update(woke ? (Listener.afterWake(full) ?? full.split(separator: " ").dropFirst(wakeWords).joined(separator: " ")) : full)
        default:
            break
        }
        if final && finishing { deliver() }
    }

    // MARK: Instant words

    /// Lower case the Turkish way, then without accents (ı/i, ş/s, ğ/g, ü/u, ö/o, ç/c, â/a…), split into words
    /// of letters and digits: "Dur." → ["dur"], "DUR" → ["dur"], "İleri SAR" → ["ileri", "sar"]. Same as core/instant.js.
    static func foldWords(_ text: String) -> [String] {
        let lower = text.lowercased(with: Locale(identifier: "tr_TR"))
        let map: [Character: Character] = ["ı": "i", "ş": "s", "ğ": "g", "ü": "u", "ö": "o", "ç": "c", "â": "a", "î": "i", "û": "u", "é": "e"]
        let plain = String(lower.map { map[$0] ?? $0 })
        return plain.split(whereSeparator: { !($0.isLetter || $0.isNumber) }).map(String.init)
    }

    /// The listed phrase the live words end with, when they are a short utterance (at most 3 words, whole words):
    /// "dur", "tamam dur" → "dur"; "durum nedir", "bunu ne zaman durduracağız dur" → nil.
    static func instantMatch(_ partial: String, _ phrases: [String]) -> String? {
        let words = foldWords(partial)
        guard !words.isEmpty, words.count <= 3 else { return nil }
        var best: String?
        var bestCount = 0
        for phrase in phrases {
            let p = foldWords(phrase)
            guard !p.isEmpty, p.count <= words.count, Array(words.suffix(p.count)) == p, p.count > bestCount else { continue }
            best = phrase; bestCount = p.count
        }
        return best
    }

    /// Voice mode's live words: an instant word fires once per phrase, at most 3 a second (on `q`).
    private func checkInstant(_ full: String) {
        guard openPhrase, !instantThisPhrase else { return }
        let phrases = instantPhrases()
        guard !phrases.isEmpty, let phrase = Listener.instantMatch(full, phrases) else { return }
        let t = now()
        instantTimes.removeAll { t - $0 >= 1 }
        guard instantTimes.count < 3 else { return }
        instantTimes.append(t)
        instantThisPhrase = true
        instantFired += 1
        let alone = Listener.foldWords(full).count == Listener.foldWords(phrase).count
        onInstant(phrase, voiceWall * 1000, t * 1000, phraseWall * 1000, -1, alone)
    }

    /// When the words "Hey Handry" end, from the recognizer's word timings.
    /// whisper hears the rest badly when it starts with them, so they are cut off.
    static func wakeEnd(_ segments: [SFTranscriptionSegment]) -> Double? {
        var head = ""
        for (i, segment) in segments.prefix(5).enumerated() {
            head += (i == 0 ? "" : " ") + segment.substring
            if afterWake(head) == "" {
                let end = segment.timestamp + segment.duration
                return end > 0 ? end : nil
            }
        }
        return nil
    }

    private func update(_ command: String) {
        text = command
        if !command.isEmpty { heard = true }
        DispatchQueue.main.async { self.onPartial(command) }
    }

    private func finishPhrase() {
        finishing = true
        endedWall = now() - (clock - lastVoice)
        request?.endAudio()
        let gen = generation
        if request == nil { deliver(); return }
        // The recognizer's last word can take a moment (voice mode doesn't wait as long: the words so far are kept).
        q.asyncAfter(deadline: .now() + (openPhrase ? 0.3 : 0.8)) { if gen == self.generation, self.finishing { self.deliver() } }
    }

    private func deliver() {
        guard finishing else { return }
        finishing = false
        if openPhrase {
            // voice mode: the words only; the audio stays in memory and goes
            let said = text, sure = confidence, started = phraseWall * 1000, ended = endedWall * 1000
            openPhrase = false
            lastOpenEnd = clock
            if said.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { phrasesEmpty += 1 } else { phrasesDelivered += 1 }
            cancelRecognition()
            mode = listening ? .waiting : .off
            updateEngine()
            if !said.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                DispatchQueue.main.async { self.onOpenFinal(said, sure, started, ended) }
            }
            return
        }
        let said = text
        let wasWoken = woke
        var audio = samples
        if wasWoken, let end = wakeEnd {
            let cut = max(0, min(audio.count, Int((end + 0.05) * 16000)))
            audio.removeFirst(cut)
        }
        let wav = audio.count > 16000 / 4 ? writeWav(audio) : nil
        cancelRecognition()
        mode = listening ? .waiting : .off
        updateEngine()
        DispatchQueue.main.async { self.onFinal(said, wav, wasWoken) }
    }

    private func cancelRecognition() {
        generation += 1
        task?.cancel()
        task = nil
        request = nil
        finishing = false
        confidence = -1
    }

    private func writeWav(_ pcm: [Float]) -> URL? {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".jevis/tmp")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent("voice-\(UUID().uuidString.prefix(8).lowercased()).wav")
        var data = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + pcm.count * 2))
        data.append(contentsOf: Array("WAVEfmt ".utf8)); u32(16); u16(1); u16(1); u32(16000); u32(32000); u16(2); u16(16)
        data.append(contentsOf: Array("data".utf8)); u32(UInt32(pcm.count * 2))
        for s in pcm { u16(UInt16(bitPattern: Int16(max(-1, min(1, s)) * 32767))) }
        return (try? data.write(to: url)) != nil ? url : nil
    }

    // MARK: Self-test with made-up sound (no microphone, no recognizer, no window)

    /// Handry --test-listener-sim: drives process() with synthetic buffers against a fake clock and prints one JSON
    /// line per case: quiet then speech, a steady noise bed, speech over that bed, speech over an ad, 4 s of unbroken speech, a stalled tap.
    static func runSimTest() -> Never {
        let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 1)!
        let chunk = 1024
        var seed: UInt64 = 0x9E3779B97F4A7C15
        func noise() -> Float { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Float(Int64(bitPattern: seed >> 11) % 2_000_001 - 1_000_000) / 1_000_000 }
        // uniform noise of amplitude a has an RMS of a/sqrt(3)
        func amplitude(_ db: Double) -> Float { Float(sqrt(3.0) * pow(10, db / 20)) }
        final class Box { var t = 1_000_000.0 }

        func run(_ name: String, _ plan: [(seconds: Double, db: (Double) -> Double, words: String?)], stallSeconds: Double = 0) {
            let l = Listener()
            let clock = Box()
            l.fileMode = true
            l.simulated = true
            l.now = { clock.t }
            l.setOpen(true)
            l.q.sync {}
            var floors: [Double] = []
            var events: [String] = []
            var lastMode = "waiting"
            var elapsed = 0.0, nextTick = 1.0
            for part in plan {
                let n = Int(part.seconds * 48000) / chunk
                for _ in 0..<n {
                    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(chunk))!
                    buffer.frameLength = AVAudioFrameCount(chunk)
                    let a = amplitude(part.db(elapsed))
                    let data = buffer.floatChannelData![0]
                    for i in 0..<chunk { data[i] = a * noise() }
                    clock.t += Double(chunk) / 48000
                    elapsed += Double(chunk) / 48000
                    l.q.sync {
                        l.process(buffer)
                        // the recognizer, faked: words only while speech is in the sound
                        if let words = part.words, l.mode == .active, l.openPhrase, !l.finishing, part.db(elapsed) > -25 { l.recognized(words, final: false) }
                        let m = (l.status()["mode"] as? String) ?? ""
                        if m != lastMode { events.append("\(String(format: "%.1f", elapsed))s \(m)"); lastMode = m }
                    }
                    if elapsed >= nextTick { nextTick += 1; l.q.sync { l.tick() }; floors.append((Double(l.q.sync { l.noiseFloor }) * 10).rounded() / 10) }
                }
            }
            // a stalled tap: no buffers, the clock goes on
            var t = 0.0
            while t < stallSeconds { t += 1; clock.t += 1; l.q.sync { l.tick() } }
            var out = l.q.sync { l.status() }
            // what listener-last.json would hold if listening stopped now (file mode writes no file)
            let last = l.q.sync { l.lastStatus(since: 1_000_000.0) }
            out["lastStartedAt"] = last["startedAt"]; out["lastStoppedAt"] = last["stoppedAt"]
            out["case"] = name
            out["floorEachSecond"] = floors
            out["modes"] = events
            if let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
        }

        let room = -70.0
        // syllables: 200 ms of sound, 80 ms gaps (shorter than the 0.25 s pause), so one unbroken run
        func speech(_ level: Double, over bed: Double) -> (Double) -> Double { { t in t.truncatingRemainder(dividingBy: 0.28) < 0.2 ? level : bed } }
        run("quiet-then-speech", [(2, { _ in room }, nil), (2, speech(-20, over: room), "merhaba"), (1.5, { _ in room }, nil)])
        run("noise-bed", [(14, { _ in -32 }, nil), (1.5, { _ in room }, nil)])
        run("speech-over-bed", [(4, { _ in -32 }, nil), (2.5, speech(-18, over: -32), "spotifyı kapat"), (5, { _ in -32 }, nil),
                                (2.5, speech(-14, over: -32), "sesi kıs"), (2, { _ in -32 }, nil), (1.5, { _ in room }, nil)])
        // an ad that never pauses: the first phrase hears nothing for 5 s, then speech comes while it still sounds
        run("speech-over-ad", [(6, { _ in -28 }, nil), (2.5, speech(-16, over: -28), "reklamı geç"), (4, { _ in -28 }, nil), (1.5, { _ in room }, nil)])
        run("long-speech", [(1, { _ in room }, nil), (4, speech(-20, over: -24), "uzun bir cümle"), (1.5, { _ in room }, nil)])
        run("stalled-tap", [(2, { _ in room }, nil)], stallSeconds: 25)
        exit(0)
    }

    // MARK: Self-test of the instant words (no microphone, no recognizer, no network, no window)

    /// Handry --test-instant <dir>: reads <dir>/instant-cases.json ({ phrases: [...], utterances: [{ partials: [...],
    /// gapMs }] }; built-in cases when it is missing), begins one voice-mode phrase per utterance on a fake clock, feeds
    /// its partials 120 ms apart, and prints one JSON line per utterance: what would be posted to /api/talk/instant,
    /// whether the final would carry instantDone, and how long the check took (partial → post). Then the counters.
    static func runInstantTest(dir: String) -> Never {
        var phrases = ["dur", "başlat", "kes", "buradan kes"]
        var utterances: [(partials: [String], gapMs: Double)] = [
            (["dur"], 1000), (["Dur."], 1000), (["DUR"], 1000), (["durum", "durum nedir"], 1000),
            (["bunu", "bunu ne", "bunu ne zaman", "bunu ne zaman durduracağız", "bunu ne zaman durduracağız acaba", "bunu ne zaman durduracağız acaba dur"], 1000),
            (["dur", "dur dur", "dur dur bir saniye"], 1000), (["tamam", "tamam dur"], 1000), (["buradan", "buradan kes"], 1000),
            (["başlat"], 100), (["başlat"], 100), (["başlat"], 100), (["başlat"], 100)
        ]
        if let data = FileManager.default.contents(atPath: (dir as NSString).appendingPathComponent("instant-cases.json")),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let p = json["phrases"] as? [String] { phrases = p }
            if let u = json["utterances"] as? [[String: Any]] {
                utterances = u.map { (($0["partials"] as? [String]) ?? [], ($0["gapMs"] as? Double) ?? 1000) }
            }
        }
        final class Box { var t = 2_000_000.0 }
        let clock = Box()
        let l = Listener()
        l.fileMode = true
        l.simulated = true
        l.now = { clock.t }
        l.instantPhrases = { phrases }
        InstantWords.shared.offline = true
        var posts: [[String: Any]] = []
        var calledAt = 0.0
        var tookMs: [Double] = []
        l.onInstant = { phrase, heard, word, utterance, sure, alone in
            tookMs.append((CFAbsoluteTimeGetCurrent() - calledAt) * 1000)
            InstantWords.shared.fire(phrase: phrase, heardAt: heard, wordAt: word, utteranceAt: utterance, confidence: sure, alone: alone)
            posts.append(InstantWords.body(phrase: phrase, heardAt: heard, wordAt: word, utteranceAt: utterance, confidence: sure, alone: alone))
        }
        l.setOpen(true)
        l.q.sync {}
        func out(_ obj: [String: Any]) {
            if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]), let line = String(data: data, encoding: .utf8) { print(line) }
        }
        for (i, u) in utterances.enumerated() {
            posts = []
            tookMs = []
            var started = 0.0
            l.q.sync {
                // a phrase begins as process() begins one: 0.6 s kept before the voice, the voice from now
                l.beginRecognition(keepSeconds: 0)
                l.mode = .active
                l.openPhrase = true
                l.phraseWall = clock.t - 0.6
                l.voiceWall = clock.t
                l.phrasesBegun += 1
                started = l.phraseWall * 1000
            }
            for partial in u.partials {
                clock.t += 0.12
                l.q.sync { calledAt = CFAbsoluteTimeGetCurrent(); l.recognized(partial, final: false) }
            }
            // the final sentence: what VoiceTalk would send with it
            let body = VoiceTalk.body(text: u.partials.last ?? "", confidence: 0.9, startedAt: started, endedAt: clock.t * 1000, defaults: [:])
            l.q.sync { l.cancelRecognition(); l.openPhrase = false; l.mode = .waiting }
            out(["case": i, "partials": u.partials, "posts": posts, "instantDone": body["instantDone"] as? Bool ?? false,
                 "instantPhrase": body["instantPhrase"] ?? NSNull(), "checkMs": tookMs])
            clock.t += u.gapMs / 1000
        }
        var counters = l.q.sync { l.status() }
        counters["case"] = "counters"
        out(counters)
        exit(0)
    }

    // MARK: Test with a WAV file (same steps as the microphone)

    /// Handry --test-listener <in.wav> --out <out.json> [--active | --open]
    static func runFileTest(input: String, output: String, active: Bool, open: Bool = false) {
        let listener = Listener()
        listener.fileMode = true
        var events: [[String: Any]] = []
        let t0 = Date()
        func log(_ e: [String: Any]) { var e = e; e["t"] = Date().timeIntervalSince(t0); e["at"] = Date().timeIntervalSince1970 * 1000; events.append(e) }
        listener.onWake = { log(["type": "wake"]) }
        listener.onStart = { log(["type": "start"]) }
        listener.onPartial = { log(["type": "partial", "text": $0]) }
        listener.onFinal = { text, wav, woke in log(["type": "final", "text": text, "wav": wav?.path ?? "", "woke": woke]) }
        listener.onCancel = { log(["type": "cancel"]) }
        listener.onError = { log(["type": "error", "message": $0]) }
        listener.onOpenPartial = { text, _ in log(["type": "openPartial", "text": text]) }
        listener.onOpenFinal = { text, sure, started, ended in log(["type": "heard", "text": text, "confidence": sure, "startedAt": started, "endedAt": ended]) }

        // A file needs no microphone, only the speech recognizer. A test never asks for it (no question on
        // the screen): without the permission given already it says so and the caller stops.
        do {
            let status = SFSpeechRecognizer.authorizationStatus()
            log(["type": "permissions", "speech": status == .authorized])
            DispatchQueue.global().async {
                if active { listener.startActive(pushToTalk: false) } else if open { listener.setOpen(true) } else { listener.setWake(true) }
                guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: input)) else {
                    DispatchQueue.main.async { log(["type": "error", "message": "dosya okunamadı"]) }
                    return
                }
                let format = file.processingFormat
                let chunk: AVAudioFrameCount = 1024
                // The file, then two seconds of silence, fed in real time.
                while let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk), (try? file.read(into: buffer, frameCount: chunk)) != nil, buffer.frameLength > 0 {
                    listener.q.async { listener.process(buffer) }
                    Thread.sleep(forTimeInterval: Double(buffer.frameLength) / format.sampleRate)
                }
                for _ in 0..<Int(2.5 * format.sampleRate / Double(chunk)) {
                    guard let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { break }
                    silence.frameLength = chunk
                    if let c = silence.floatChannelData { for ch in 0..<Int(format.channelCount) { c[ch].update(repeating: 0, count: Int(chunk)) } }
                    listener.q.async { listener.process(silence) }
                    Thread.sleep(forTimeInterval: Double(chunk) / format.sampleRate)
                }
                Thread.sleep(forTimeInterval: 1.5)
                // the counters as listener.json would hold them (file mode writes no file)
                let counters = listener.q.sync { listener.status() }
                DispatchQueue.main.async {
                    var c = counters
                    c["type"] = "counters"
                    events.append(c)
                    let data = (try? JSONSerialization.data(withJSONObject: ["events": events], options: [.prettyPrinted])) ?? Data()
                    try? data.write(to: URL(fileURLWithPath: output))
                    exit(0)
                }
            }
        }
    }
}
