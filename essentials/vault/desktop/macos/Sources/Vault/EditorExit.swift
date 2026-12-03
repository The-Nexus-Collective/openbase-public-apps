/// Keeps a pending user navigation in memory only. Locking or ending the
/// editor clears it without resuming the navigation.
struct EditorExit {
    enum Decision: Equatable { case leave, ask, wait }

    var dirty = false
    private var resume: (() -> Void)?

    mutating func request(saving: Bool, after: @escaping () -> Void) -> Decision {
        guard !saving else { return .wait }
        if resume != nil { return .ask }
        guard dirty else { return .leave }
        resume = after
        return .ask
    }

    mutating func keepEditing() { resume = nil }

    mutating func discard() -> (() -> Void)? {
        let action = resume
        self = Self()
        return action
    }
}
