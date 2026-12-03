import Foundation

/// Session-only identities: draft indices and server fields are not view identities.
struct EditorFieldIdentity {
    private var sections: [[UUID]]
    private var revealed: Set<UUID> = []

    init(counts: [Int]) {
        sections = counts.map { count in (0..<count).map { _ in UUID() } }
    }

    func ids(in section: Int) -> [UUID] {
        sections.indices.contains(section) ? sections[section] : []
    }

    func position(of id: UUID) -> (section: Int, field: Int)? {
        for (section, fields) in sections.enumerated() {
            if let field = fields.firstIndex(of: id) { return (section, field) }
        }
        return nil
    }

    mutating func append(in section: Int) {
        if section == sections.count { sections.append([]) }
        guard sections.indices.contains(section) else { return }
        sections[section].append(UUID())
    }

    mutating func remove(_ id: UUID) {
        guard let at = position(of: id) else { return }
        sections[at.section].remove(at: at.field)
        revealed.remove(id)
    }

    mutating func move(_ source: UUID, onto target: UUID) {
        guard source != target, let from = position(of: source), let to = position(of: target),
              from.section == to.section else { return }
        let value = sections[from.section].remove(at: from.field)
        sections[from.section].insert(value, at: to.field)
    }

    func isRevealed(_ id: UUID) -> Bool { revealed.contains(id) }

    mutating func reveal(_ id: UUID, shown: Bool) {
        if shown, position(of: id) != nil { revealed.insert(id) }
        else { revealed.remove(id) }
    }
}

#if VAULT_WALKTHROUGH
extension EditorFieldIdentity {
    static func verifiesIndependentReveal() -> Bool {
        var fields = Self(counts: [3])
        let first = fields.ids(in: 0)[0]
        let middle = fields.ids(in: 0)[1]
        let last = fields.ids(in: 0)[2]
        fields.reveal(first, shown: true)
        fields.move(first, onto: last)
        guard fields.position(of: first)?.field == 2, fields.isRevealed(first),
              !fields.isRevealed(middle), !fields.isRevealed(last) else { return false }
        fields.remove(first)
        fields.append(in: 0)
        let added = fields.ids(in: 0)[2]
        fields.reveal(first, shown: true)
        return fields.position(of: first) == nil && !fields.isRevealed(first)
            && !fields.isRevealed(added) && !fields.isRevealed(middle) && !fields.isRevealed(last)
    }
}
#endif
