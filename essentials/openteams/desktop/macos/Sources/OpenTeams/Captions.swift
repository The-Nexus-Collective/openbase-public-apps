import AVFoundation
import Speech

/// The person's speech as text for the meeting's captions, recognised on this Mac. Each speaker's
/// own program turns their speech into lines; the engine sends them to whoever wants captions.
final class Captions: @unchecked Sendable {
    private let engine: Engine
    private let lock = NSLock()
    private var audio: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var recognizer: SFSpeechRecognizer?
    private var said = ""
    private var started = Date.distantPast
    private var wanted = false
    private var renew: Timer?

    /// One recognition runs about a minute at most; a new one starts before that.
    private static let segment: TimeInterval = 50

    init(engine: Engine) {
        self.engine = engine
    }

    /// Listens while `on`; the first time asks for permission. Calls `refused` when the Mac does not allow it.
    @MainActor
    func listen(_ on: Bool, refused: @escaping @MainActor (String) -> Void) {
        guard on != wanted else { return }
        wanted = on
        guard on else {
            stop()
            return
        }
        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard self.wanted else { return }
                    if status != .authorized {
                        self.wanted = false
                        refused(L("Captions need speech recognition – allow it in System Settings under Privacy."))
                    } else if !self.begin() {
                        self.wanted = false
                        refused(L("Speech recognition is not available on this Mac right now."))
                    }
                }
            }
        }
    }

    @MainActor
    private func begin() -> Bool {
        guard let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(), recognizer.isAvailable else { return false }
        self.recognizer = recognizer
        let audio = AVAudioEngine()
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else { return false }
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            let request = self.lock.withLock { self.request }
            request?.append(buffer)
        }
        audio.prepare()
        guard (try? audio.start()) != nil else {
            input.removeTap(onBus: 0)
            return false
        }
        self.audio = audio
        next()
        renew = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            guard let self, Date().timeIntervalSince(self.started) > Self.segment else { return }
            self.next()
        }
        return true
    }

    /// Ends the running recognition (what it heard last counts as said) and starts the next.
    private func next() {
        finish()
        guard let recognizer else { return }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        request.taskHint = .dictation
        started = Date()
        lock.withLock { self.request = request }
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self, self.lock.withLock({ self.request === request }) else { return }
            if let result {
                let text = result.bestTranscription.formattedString
                if result.isFinal {
                    self.lock.withLock { self.said = "" }
                    if !text.isEmpty { self.engine.meetingCaption(text: text, finalText: true) }
                } else if !text.isEmpty {
                    self.lock.withLock { self.said = text }
                    self.engine.meetingCaption(text: text, finalText: false)
                }
            }
            if error != nil || result?.isFinal == true {
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.wanted, self.lock.withLock({ self.request === request }) else { return }
                    self.next()
                }
            }
        }
    }

    private func finish() {
        let (request, said) = lock.withLock { () -> (SFSpeechAudioBufferRecognitionRequest?, String) in
            let pair = (self.request, self.said)
            self.request = nil
            self.said = ""
            return pair
        }
        request?.endAudio()
        task?.cancel()
        task = nil
        if !said.isEmpty { engine.meetingCaption(text: said, finalText: true) }
    }

    private func stop() {
        renew?.invalidate()
        renew = nil
        finish()
        audio?.inputNode.removeTap(onBus: 0)
        audio?.stop()
        audio = nil
        recognizer = nil
    }
}
