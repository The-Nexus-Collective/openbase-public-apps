import Foundation

struct BrowserSelection {
    final class Attempt: @unchecked Sendable {
        let workspace: String
        private let current: @Sendable () -> Bool
        private let lock = NSLock()
        private var cancelled = false

        fileprivate init(workspace: String, current: @escaping @Sendable () -> Bool) {
            self.workspace = workspace
            self.current = current
        }

        func valid() -> Bool { current() && lock.withLock { !cancelled } }
        fileprivate func cancel() { lock.withLock { cancelled = true } }
    }

    private let eligible: Set<String>
    private(set) var selected: String?
    private var active: Attempt?

    init(_ workspaces: [String]) {
        eligible = Set(workspaces)
        selected = workspaces.count == 1 ? workspaces.first : nil
    }

    mutating func choose(_ workspace: String?) -> Bool {
        guard active == nil, eligible.count > 1, let workspace, eligible.contains(workspace), workspace != selected else { return false }
        selected = workspace
        return true
    }

    mutating func begin(current: @escaping @Sendable () -> Bool) -> Attempt? {
        guard active == nil, let selected, current() else { return nil }
        let attempt = Attempt(workspace: selected, current: current)
        active = attempt
        return attempt
    }

    mutating func consume(_ attempt: Attempt) -> Bool {
        guard active === attempt else { return false }
        defer { cancel() }
        return selected == attempt.workspace && attempt.valid()
    }

    mutating func cancel() {
        active?.cancel()
        active = nil
    }
}
