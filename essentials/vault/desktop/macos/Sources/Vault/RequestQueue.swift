/// A visible request and its authentication own one slot until a reply.
struct RequestQueue<Value> {
    private var pending: [Value] = []
    private(set) var busy = false
    private let limit: Int

    init(limit: Int = 8) { self.limit = limit }

    mutating func enqueue(_ value: Value) -> Bool {
        guard pending.count < limit else { return false }
        pending.append(value)
        return true
    }

    mutating func take() -> Value? {
        guard !busy, !pending.isEmpty else { return nil }
        busy = true
        return pending.removeFirst()
    }

    mutating func finished() { busy = false }

    mutating func drain() -> [Value] {
        let remaining = pending
        pending.removeAll()
        return remaining
    }
}

#if VAULT_WALKTHROUGH
extension RequestQueue where Value == String {
    static func verifiesOrder() -> Bool {
        var queue = Self(limit: 2)
        guard queue.enqueue("SSH"), queue.take() == "SSH", queue.enqueue("CLI"),
              queue.take() == nil, queue.enqueue("next SSH"), !queue.enqueue("overflow") else { return false }
        queue.finished()
        guard queue.take() == "CLI", queue.drain() == ["next SSH"], queue.take() == nil else { return false }
        queue.finished()
        return queue.take() == nil
    }
}
#endif
