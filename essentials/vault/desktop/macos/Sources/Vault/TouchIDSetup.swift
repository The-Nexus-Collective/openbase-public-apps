import Foundation

struct TouchIDSetup {
    enum Source { case settings, workspace, quickAccess }
    enum Status { case cancelled, interrupted, unavailable, failed }
    enum Phase: Equatable { case idle, unlocking, confirming, saving(Bool) }

    struct Target: Equatable {
        let id = UUID()
        let workspace: String
        let generation: UInt64
        let source: Source
        let automatic: Bool
    }

    private(set) var target: Target?
    private(set) var phase = Phase.idle
    private(set) var status: Status?

    mutating func offerAfterUnlock(_ request: Target, enabled: Bool, available: Bool, offer: TouchIDOffer, now: Date) {
        guard request.automatic, target == nil, !enabled, available, offer.due(request.workspace, now: now) else { return }
        // An interrupted setup or a failed save must not cause another prompt on the next unlock.
        offer.record(request.workspace)
        begin(request, unlocked: true, enabling: true, available: true)
    }

    mutating func begin(_ request: Target, unlocked: Bool, enabling: Bool, available: Bool) {
        guard target == nil else { return }
        guard !enabling || available else { finish(.unavailable); return }
        status = nil
        target = request
        phase = enabling ? (unlocked ? .confirming : .unlocking) : .saving(false)
    }

    mutating func validate(workspace: String?, current: Bool, unlocked: Bool) {
        guard let target else { return }
        if target.workspace != workspace || !current || (!unlocked && (phase == .confirming || phase == .saving(true))) {
            finish(.interrupted)
        }
    }

    mutating func unlocked(_ request: Target, available: Bool) {
        guard target == request, phase == .unlocking else { return }
        guard available else { finish(.unavailable); return }
        phase = .confirming
    }

    mutating func confirm(_ request: Target, available: Bool) {
        guard target == request, phase == .confirming else { return }
        guard available else { finish(.unavailable); return }
        phase = .saving(true)
    }

    mutating func saved(_ request: Target, success: Bool, enabled: Bool) {
        guard target == request, case let .saving(expected) = phase else { return }
        finish(success && enabled == expected ? nil : .failed)
    }

    mutating func finish(_ status: Status? = nil) {
        target = nil
        phase = .idle
        self.status = status
    }
}

protocol TouchIDPreferences {
    func object(forKey key: String) -> Any?
    func set(_ value: Any?, forKey key: String)
}

extension UserDefaults: TouchIDPreferences {}

struct TouchIDOffer {
    let preferences: any TouchIDPreferences

    // Keep the original one-time flag, including decisions made on older versions.
    func due(_ workspace: String, now: Date) -> Bool {
        if let date = preferences.object(forKey: "touchIdReminder.\(workspace)") as? Date { return date <= now }
        return preferences.object(forKey: "touchIdOffered.\(workspace)") as? Bool != true
    }

    func record(_ workspace: String, remindAfter date: Date? = nil) {
        preferences.set(true, forKey: "touchIdOffered.\(workspace)")
        preferences.set(date?.addingTimeInterval(30 * 86_400), forKey: "touchIdReminder.\(workspace)")
    }
}
