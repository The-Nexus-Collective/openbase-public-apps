import AVFoundation
import Speech

/// The person's speech as text for the call's captions, recognised on this Mac, as in Teams. Each
/// speaker's own program turns their speech into lines; the engine sends them to whoever wants
/// captions.
final class Captions: @unchecked Sendable {
    /// The languages the web app's captions know too; the Mac offers those it can recognise.
    private static let spoken = ["de-DE", "en-US", "en-GB", "fr-FR", "es-ES", "it-IT", "nl-NL", "pl-PL", "nb-NO", "pt-PT", "tr-TR"]
    /// Where the language the person speaks in calls is kept; empty follows the Mac.
    static let languageKey = "captionsLanguage"

    static let languages: [(id: String, name: String)] = {
        let known = Set(SFSpeechRecognizer.supportedLocales().map { $0.identifier.replacingOccurrences(of: "_", with: "-") })
        return spoken.filter(known.contains)
            .map { ($0, Locale.current.localizedString(forIdentifier: $0) ?? $0) }
            .sorted { $0.1.localizedCompare($1.1) == .orderedAscending }
    }()

    private let engine: Engine
    private let lock = NSLock()
    private var audio: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var recognizer: SFSpeechRecognizer?
    private var said = ""
    private var started = Date.distantPast
    private var wanted = false
    private var language = ""
    private var renew: Timer?

    /// One recognition runs about a minute at most; a new one starts before that.
    private static let segment: TimeInterval = 50

    init(engine: Engine) {
        self.engine = engine
    }

    /// Listens while `on`, in `language`; the first time asks for permission. Calls `refused`
    /// when the Mac does not allow it.
    @MainActor
    func listen(_ on: Bool, language: String, refused: @escaping @MainActor (String) -> Void) {
        let switched = on && wanted && language != self.language
        guard on != wanted || switched else { return }
        self.language = language
        wanted = on
        if !on || switched { stop() }
        guard on else { return }
        SFSpeechRecognizer.requestAuthorization { status in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard self.wanted, self.audio == nil else { return }
                    // It stays wanted, so the reason is told once and not on every change of the call.
                    if status != .authorized {
                        refused(L("Captions need speech recognition – allow it in System Settings under Privacy."))
                    } else if !self.begin() {
                        refused(L("Speech recognition is not available on this Mac right now."))
                    }
                }
            }
        }
    }

    @MainActor
    private func begin() -> Bool {
        let locale = language.isEmpty ? Locale.current : Locale(identifier: language)
        guard let recognizer = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(), recognizer.isAvailable else { return false }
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
