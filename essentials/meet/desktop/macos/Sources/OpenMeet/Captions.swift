@preconcurrency import AVFoundation
import Speech

/// The person's speech as text for the call's captions, recognised on this Mac, as in Teams. Each
/// speaker's own program turns their speech into lines; the engine sends them to whoever wants
/// captions.
final class Captions: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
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
    private let queue = DispatchQueue(label: "openmeet.speech")
    private var audio: AVCaptureSession?
    private var output: AVCaptureAudioDataOutput?
    private var microphone: String?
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
    func listen(_ on: Bool, microphone: String?, language: String, refused: @escaping @MainActor (String) -> Void) {
        let switched = on && wanted && (language != self.language || microphone != self.microphone)
        self.microphone = microphone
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
        guard let device = selectedInput(), let input = try? AVCaptureDeviceInput(device: device) else { return false }
        let audio = AVCaptureSession()
        let output = AVCaptureAudioDataOutput()
        guard audio.canAddInput(input) else { return false }
        audio.addInput(input)
        guard audio.canAddOutput(output) else { return false }
        audio.addOutput(output)
        output.setSampleBufferDelegate(self, queue: queue)
        self.audio = audio
        lock.withLock { self.output = output }
        next()
        queue.async { audio.startRunning() }
        renew = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            guard let self, Date().timeIntervalSince(self.started) > Self.segment else { return }
            self.next()
        }
        return true
    }

    /// The call SDK identifies a Mac microphone by name. Never substitute the default
    /// for a missing or ambiguous choice, including two devices with the same name.
    @MainActor
    private func selectedInput() -> AVCaptureDevice? {
        guard let microphone, microphone != "default" else { return .default(for: .audio) }
        let listed = engine.meetingDevices().microphones
        guard let selected = listed.first(where: { $0.id == microphone }),
              listed.filter({ $0.id != "default" && $0.name == selected.name }).count == 1 else { return nil }
        let devices = AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified).devices
        let matches = devices.filter { $0.localizedName == selected.name }
        return matches.count == 1 ? matches.first : nil
    }

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let request = lock.withLock { self.output === output ? self.request : nil }
        request?.appendAudioSampleBuffer(sampleBuffer)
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

    private func finish(flush: Bool = true) {
        let (request, said) = lock.withLock { () -> (SFSpeechAudioBufferRecognitionRequest?, String) in
            let pair = (self.request, self.said)
            self.request = nil
            self.said = ""
            return pair
        }
        request?.endAudio()
        task?.cancel()
        task = nil
        if flush && !said.isEmpty { engine.meetingCaption(text: said, finalText: true) }
    }

    private func stop() {
        renew?.invalidate()
        renew = nil
        lock.withLock { output = nil }
        finish(flush: false)
        if let audio { queue.async { audio.stopRunning() } }
        audio = nil
        recognizer = nil
    }
}
