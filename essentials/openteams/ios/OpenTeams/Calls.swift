import AVFoundation
import CallKit
import PushKit
import UIKit

/// Huddles that ring as the phone's own calls, as Slack's do: the server sends a huddle's call
/// through PushKit and the system's call screen rings with the phone's ringtone, also locked and
/// while the app is closed. *Accept* goes into the huddle, *Decline* is Not now. It stops when the
/// server says the call ended (answered elsewhere, Not now, the caller left), when the engine sees
/// the ring gone, or after 45 seconds. An answered call is the huddle until the huddle ends.
@MainActor
final class Calls: NSObject {
    static let shared = Calls()

    private struct Call {
        let workspace: String
        let channel: String
        var answered = false
        /// The engine rang it too: once its ring is gone, the call is over.
        var heard = false
        /// The huddle it answered went live: once it is over, the call is too.
        var joined = false
    }

    private weak var model: AppModel?
    private let registry = PKPushRegistry(queue: .main)
    private let provider: CXProvider
    private let controller = CXCallController()
    private var calls: [UUID: Call] = [:]
    private static let ringFor: TimeInterval = 45

    override private init() {
        let configuration = CXProviderConfiguration()
        configuration.supportsVideo = false
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.supportedHandleTypes = [.generic]
        configuration.includesCallsInRecents = false
        provider = CXProvider(configuration: configuration)
        super.init()
        provider.setDelegate(self, queue: nil)
    }

    /// At launch, so a call that woke the app reaches it.
    func start(_ model: AppModel) {
        self.model = model
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
    }

    /// A ring of the engine for a conversation already ringing as a call shows nothing more.
    func covers(workspace: String, channel: String) -> Bool {
        calls.values.contains { $0.workspace == workspace && $0.channel == channel }
    }

    /// The engine's ring changed: a call it rang and no longer rings was answered elsewhere or
    /// the caller left.
    func ringChanged(_ ring: RingView?) {
        for (id, call) in calls where !call.answered {
            if ring?.workspace == call.workspace && ring?.channel == call.channel {
                calls[id]?.heard = true
            } else if call.heard {
                end(id, reason: .remoteEnded)
            }
        }
    }

    /// The call the person is in changed: once the huddle an answered call went into is over,
    /// the call ends on the phone too.
    func meetingChanged(_ view: MeetingView?) {
        for (id, call) in calls where call.answered {
            let here = view.flatMap { $0.huddle && $0.workspace == call.workspace && $0.channel == call.channel ? $0 : nil }
            if let here, here.phase == .live || here.phase == .reconnecting {
                calls[id]?.joined = true
            } else if call.joined || here?.phase == .ended || here?.phase == .declined {
                controller.request(CXTransaction(action: CXEndCallAction(call: id))) { _ in }
            }
        }
    }

    private func ring(_ id: UUID, workspace: String, channel: String, caller: String, completion: @escaping () -> Void) {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: caller)
        update.localizedCallerName = caller
        update.hasVideo = false
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        provider.reportNewIncomingCall(with: id, update: update) { error in
            MainActor.assumeIsolated {
                if error == nil {
                    self.calls[id] = Call(workspace: workspace, channel: channel)
                    self.model?.ringChanged()
                    DispatchQueue.main.asyncAfter(deadline: .now() + Self.ringFor) {
                        if self.calls[id]?.answered == false { self.end(id, reason: .unanswered) }
                    }
                }
                completion()
            }
        }
    }

    /// iOS ends an app that takes a call's push without showing a call; one that is over already
    /// shows and ends at once.
    private func shownAndEnded(_ id: UUID, completion: @escaping () -> Void) {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: "")
        provider.reportNewIncomingCall(with: id, update: update) { _ in
            MainActor.assumeIsolated {
                self.provider.reportCall(with: id, endedAt: nil, reason: .remoteEnded)
                completion()
            }
        }
    }

    private func end(_ id: UUID, reason: CXCallEndedReason) {
        guard calls.removeValue(forKey: id) != nil else { return }
        provider.reportCall(with: id, endedAt: nil, reason: reason)
        model?.ringChanged()
    }
}

extension Calls: PKPushRegistryDelegate {
    nonisolated func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
        MainActor.assumeIsolated { Push.shared.receivedCall(token) }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        MainActor.assumeIsolated { Push.shared.receivedCall(nil) }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
        let info = payload.dictionaryPayload
        MainActor.assumeIsolated {
            guard let id = (info["id"] as? String).flatMap(UUID.init(uuidString:)) else {
                shownAndEnded(UUID(), completion: completion)
                return
            }
            if info["call"] as? String == "end" {
                guard let call = calls[id] else {
                    shownAndEnded(id, completion: completion)
                    return
                }
                if !call.answered { end(id, reason: .remoteEnded) }
                completion()
                return
            }
            if calls[id] != nil {
                completion()
                return
            }
            guard let workspace = info["tenantId"] as? String, let channel = (info["path"] as? String).flatMap(Self.channel(of:)) else {
                shownAndEnded(id, completion: completion)
                return
            }
            ring(id, workspace: workspace, channel: channel, caller: info["title"] as? String ?? "", completion: completion)
        }
    }

    /// The conversation of a call's path, `/c/<id>`.
    private static func channel(of path: String) -> String? {
        guard path.hasPrefix("/c/") else { return nil }
        let id = path.dropFirst(3).prefix { $0 != "/" && $0 != "?" && $0 != "#" }
        return id.isEmpty ? nil : String(id)
    }
}

extension Calls: CXProviderDelegate {
    nonisolated func providerDidReset(_ provider: CXProvider) {
        MainActor.assumeIsolated {
            if calls.values.contains(where: \.answered) { model?.engine.leaveMeeting() }
            calls.removeAll()
            model?.ringChanged()
        }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        MainActor.assumeIsolated {
            guard let call = calls[action.callUUID], let model else {
                action.fail()
                return
            }
            try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
            calls[action.callUUID]?.answered = true
            model.engine.answerCall(workspace: call.workspace, channel: call.channel)
            model.ringChanged()
            action.fulfill()
        }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        MainActor.assumeIsolated {
            guard let call = calls.removeValue(forKey: action.callUUID), let model else {
                action.fulfill()
                return
            }
            if !call.answered {
                model.engine.declineCall(workspace: call.workspace, channel: call.channel)
            } else if let view = model.call.view, view.huddle, view.channel == call.channel, view.phase != .ended {
                model.engine.leaveMeeting()
            }
            model.ringChanged()
            action.fulfill()
        }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        MainActor.assumeIsolated {
            if let view = model?.call.view, view.microphone == action.isMuted {
                model?.engine.meetingMicrophone(on: !action.isMuted)
            }
            action.fulfill()
        }
    }
}
