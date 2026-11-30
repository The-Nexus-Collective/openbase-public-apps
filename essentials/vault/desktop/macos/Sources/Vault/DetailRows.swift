import SwiftUI
import VaultText

private struct SecretReferenceKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
    var secretReference: (() -> Void)? {
        get { self[SecretReferenceKey.self] }
        set { self[SecretReferenceKey.self] = newValue }
    }
}

struct DetailRow<Value: View, Actions: View>: View {
    let label: String
    let copy: () -> Void
    let largeType: (() -> Void)?
    let value: Value
    let actions: Actions
    @Environment(\.secretReference) private var secretReference
    @State private var hovering = false
    @State private var copied = false
    @State private var serial = 0

    init(label: String, copy: @escaping () -> Void, largeType: (() -> Void)? = nil, @ViewBuilder value: () -> Value, @ViewBuilder actions: () -> Actions) {
        self.label = label
        self.copy = copy
        self.largeType = largeType
        self.value = value()
        self.actions = actions()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            HStack(spacing: 6) {
                value
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                    .onTapGesture(perform: copyValue)
                    .accessibilityAddTraits(.isButton)
                    .accessibilityHint(tr("item.copiesLabel", ["label": label]))
                ZStack(alignment: .trailing) {
                    HStack(spacing: 4) {
                        actions
                        IconButton(symbol: "doc.on.doc", label: tr("item.copyLabel", ["label": label]), action: copyValue)
                    }
                    .opacity(hovering && !copied ? 1 : 0)
                    if copied {
                        Text(tr("item.copied")).font(.caption.weight(.semibold)).foregroundStyle(.green).transition(.opacity)
                    }
                }
            }
        }
        .onHover { hovering = $0 }
        .contextMenu {
            Button(tr("copy"), action: copyValue)
            if let largeType {
                Button(tr("item.showLargeType"), action: largeType)
            }
            if let secretReference {
                Button(tr("item.copySecretReference"), action: secretReference)
            }
        }
    }

    private func copyValue() {
        copy()
        serial += 1
        let current = serial
        withAnimation(.snappy) { copied = true }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1.2))
            if serial == current { withAnimation(.snappy) { copied = false } }
        }
    }
}

extension DetailRow where Actions == EmptyView {
    init(label: String, copy: @escaping () -> Void, largeType: (() -> Void)? = nil, @ViewBuilder value: () -> Value) {
        self.init(label: label, copy: copy, largeType: largeType, value: value) { EmptyView() }
    }
}

struct CountdownRing: View {
    let remaining: UInt64
    let period: UInt64

    var body: some View {
        let fraction = period > 0 ? Double(remaining) / Double(period) : 0
        ZStack {
            Circle().stroke(Color.secondary.opacity(0.25), lineWidth: 2.5)
            Circle()
                .trim(from: 0, to: fraction)
                .stroke(remaining <= 5 ? Color.orange : Color.accentColor, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
        .frame(width: 15, height: 15)
        .animation(remaining >= period ? nil : .linear(duration: 1), value: remaining)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tr("item.secondsLeft", count: Int(remaining)))
    }
}

struct ItemDates: View {
    let created: String?
    let modified: String?

    private static func parse(_ text: String?) -> Date? {
        guard let text else { return nil }
        let precise = ISO8601DateFormatter()
        precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return precise.date(from: text) ?? ISO8601DateFormatter().date(from: text)
    }

    var body: some View {
        if let modified = Self.parse(modified) {
            LabeledContent(tr("item.lastModified"), value: modified.formatted(Date.FormatStyle(date: .long, time: .shortened).locale(Language.shared.locale)))
        }
        if let created = Self.parse(created) {
            LabeledContent(tr("item.created"), value: created.formatted(Date.FormatStyle(date: .long, time: .shortened).locale(Language.shared.locale)))
        }
    }
}

func groupedCode(_ code: String) -> String {
    let half = code.count / 2
    return "\(code.prefix(half)) \(code.dropFirst(half))"
}

enum IsoDay {
    private static let parser: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .gmt
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static func date(_ value: String) -> Date? {
        fieldWarning(kind: "date", value: value) == nil ? parser.date(from: value.trimmingCharacters(in: .whitespaces)) : nil
    }

    static func text(_ date: Date) -> String {
        parser.string(from: date)
    }

    static func shown(_ value: String) -> String {
        guard let date = date(value) else { return value }
        var style = Date.FormatStyle(date: .abbreviated, time: .omitted).locale(Language.shared.locale)
        style.timeZone = .gmt
        return date.formatted(style)
    }
}

func contactLink(kind: String, value: String) -> URL? {
    let text = value.trimmingCharacters(in: .whitespaces)
    guard ["email", "phone"].contains(kind), !text.isEmpty, fieldWarning(kind: kind, value: text) == nil else { return nil }
    return kind == "email" ? URL(string: "mailto:\(text)") : URL(string: "tel:\(text.filter { $0.isASCII && ($0.isNumber || $0 == "+") })")
}

struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: rows.map(\.width).max() ?? 0, height: rows.last.map { $0.y + $0.height } ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: bounds.minY + row.y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [(items: [Int], y: CGFloat, width: CGFloat, height: CGFloat)] {
        var rows: [(items: [Int], y: CGFloat, width: CGFloat, height: CGFloat)] = []
        var current: [Int] = []
        var x: CGFloat = 0
        var height: CGFloat = 0
        var y: CGFloat = 0
        for (index, subview) in subviews.enumerated() {
            let size = subview.sizeThatFits(.unspecified)
            if !current.isEmpty, x + size.width > width {
                rows.append((current, y, x - spacing, height))
                y += height + spacing
                current = []
                x = 0
                height = 0
            }
            current.append(index)
            x += size.width + spacing
            height = max(height, size.height)
        }
        if !current.isEmpty { rows.append((current, y, x - spacing, height)) }
        return rows
    }
}

struct TagPills: View {
    let tags: [String]

    var body: some View {
        FlowLayout {
            ForEach(tags, id: \.self) { tag in
                Text(tag)
                    .font(.callout)
                    .lineLimit(1)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(.quaternary, in: Capsule())
            }
        }
    }
}
