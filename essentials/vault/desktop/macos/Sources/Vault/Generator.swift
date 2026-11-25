import AppKit
import Carbon.HIToolbox
import SwiftUI
import VaultText

enum GeneratorKind: String, Codable, CaseIterable {
    case random, memorable, pin

    var title: String {
        switch self {
        case .random: return tr("generator.random")
        case .memorable: return tr("generator.memorable")
        case .pin: return tr("generator.pin")
        }
    }
}

struct GeneratorOptions: Codable, Equatable {
    var kind = GeneratorKind.random
    var length = 20
    var letters = true
    var digits = true
    var symbols = true
    var avoidAmbiguous = false
    var words = 4
    var separator = "-"
    var capitalize = true
    var digit = false
    var pinLength = 6

    static let key = "generatorOptions"
    static var separators: [(String, String)] {
        [("-", tr("generator.hyphens")), (" ", tr("generator.spaces")), (".", tr("generator.periods")), (",", tr("generator.commas")), ("_", tr("generator.underscores")), ("", tr("generator.none"))]
    }

    static var saved: GeneratorOptions {
        guard let data = UserDefaults.standard.data(forKey: key), let options = try? JSONDecoder().decode(GeneratorOptions.self, from: data) else {
            return GeneratorOptions()
        }
        return options
    }

    func save() {
        if let data = try? JSONEncoder().encode(self) { UserDefaults.standard.set(data, forKey: Self.key) }
    }

    var recipe: Recipe {
        switch kind {
        case .random:
            return .random(length: UInt32(length.clamped(8, 100)), letters: letters, digits: digits, symbols: symbols, avoidAmbiguous: avoidAmbiguous)
        case .memorable:
            return .memorable(words: UInt32(words.clamped(3, 10)), separator: separator, capitalize: capitalize, digit: digit)
        case .pin:
            return .pin(length: UInt32(pinLength.clamped(4, 12)))
        }
    }
}

extension Int {
    func clamped(_ low: Int, _ high: Int) -> Int { Swift.min(Swift.max(self, low), high) }
}

struct GeneratorForm: View {
    @Binding var password: String
    @State private var options = GeneratorOptions.saved

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top) {
                    Text(PasswordText.coloured(password))
                        .font(.title3.monospaced())
                        .lineLimit(4)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
                    IconButton(symbol: "arrow.clockwise", label: tr("generator.another")) { generate() }
                }
                StrengthMeter(password: password, pin: options.kind == .pin)
            }
            .padding(12)
            .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
            Picker(tr("generator.type"), selection: $options.kind) {
                ForEach(GeneratorKind.allCases, id: \.self) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            switch options.kind {
            case .random:
                IntSlider(label: tr("generator.characters"), value: $options.length, range: 8...100)
                Toggle(tr("generator.letters"), isOn: $options.letters).disabled(options.letters && !options.digits && !options.symbols)
                Toggle(tr("generator.numbers"), isOn: $options.digits).disabled(options.digits && !options.letters && !options.symbols)
                Toggle(tr("generator.symbols"), isOn: $options.symbols).disabled(options.symbols && !options.letters && !options.digits)
                Toggle(tr("generator.avoidAmbiguous"), isOn: $options.avoidAmbiguous)
            case .memorable:
                IntSlider(label: tr("generator.words"), value: $options.words, range: 3...10)
                Picker(tr("generator.separator"), selection: $options.separator) {
                    ForEach(GeneratorOptions.separators, id: \.0) { Text($0.1).tag($0.0) }
                }
                Toggle(tr("generator.capitalize"), isOn: $options.capitalize)
                Toggle(tr("generator.addNumber"), isOn: $options.digit)
            case .pin:
                IntSlider(label: tr("generator.digits"), value: $options.pinLength, range: 4...12)
            }
        }
        .toggleStyle(.checkbox)
        .onAppear { if password.isEmpty { generate() } }
        .onChange(of: options) {
            options.save()
            generate()
        }
    }

    private func generate() {
        if let next = generatePassword(recipe: options.recipe) { password = next }
    }
}

struct IntSlider: View {
    let label: String
    @Binding var value: Int
    let range: ClosedRange<Int>

    var body: some View {
        HStack {
            Text(label)
            Slider(
                value: Binding(get: { Double(value) }, set: { value = Int($0.rounded()) }),
                in: Double(range.lowerBound)...Double(range.upperBound),
                step: 1
            )
            .labelsHidden()
            Text(value.formatted(.number.locale(Language.shared.locale))).font(.body.monospacedDigit()).frame(minWidth: 28, alignment: .trailing)
        }
    }
}

struct StrengthMeter: View {
    let password: String
    var pin = false

    private static var levels: [(String, Color)] {
        [(tr("generator.tooShort"), .red), (tr("generator.weak"), .red), (tr("generator.fair"), .orange), (tr("generator.strong"), .green)]
    }

    var body: some View {
        let score = Int(pin ? pinStrength(pin: password) : passwordStrength(password: password)).clamped(0, 3)
        let level = Self.levels[score]
        HStack(spacing: 8) {
            HStack(spacing: 3) {
                ForEach(0..<3, id: \.self) { index in
                    Capsule().fill(index < score ? level.1 : Color.secondary.opacity(0.2)).frame(height: 4)
                }
            }
            .frame(maxWidth: 160)
            Text(level.0).font(.caption.weight(.medium)).foregroundStyle(level.1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tr("generator.strength", ["level": level.0]))
    }
}

enum PasswordText {
    static func colour(_ character: Character) -> Color? {
        if character.isASCII, character.isNumber { return .blue }
        if !(character.isLetter || character.isNumber || character == " ") { return .orange }
        return nil
    }

    static func coloured(_ value: String) -> AttributedString {
        var text = AttributedString()
        for character in value {
            var part = AttributedString(String(character))
            if let colour = colour(character) { part.foregroundColor = colour }
            text += part
        }
        return text
    }
}

struct IconButton: View {
    let symbol: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).frame(width: 18, height: 18)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(label)
    }
}

struct GeneratorPopover: View {
    let use: (String) -> Void
    @State private var password = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            GeneratorForm(password: $password)
            HStack {
                Spacer()
                Button(tr("generator.usePassword")) { use(password) }
                    .keyboardShortcut(.defaultAction)
                    .disabled(password.isEmpty)
            }
        }
        .padding(16)
        .frame(width: 380)
    }
}

struct GeneratorWindowView: View {
    @Environment(AppModel.self) private var model
    @State private var password = ""
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            GeneratorForm(password: $password)
            HStack {
                if copied { Text(tr("generator.copied")).font(.callout.weight(.medium)).foregroundStyle(.green).transition(.opacity) }
                Spacer()
                Button(tr("copy")) { copy() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(password.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 400)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func copy() {
        model.copied(password)
        withAnimation(.snappy) { copied = true }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1.5))
            withAnimation(.snappy) { copied = false }
        }
    }
}

@MainActor
final class GeneratorPanel {
    private let model: AppModel
    private var panel: QuickPanel?

    init(model: AppModel) {
        self.model = model
    }

    func show() {
        let panel = self.panel ?? makePanel()
        if self.panel == nil { panel.center() }
        self.panel = panel
        NSApp.activate(ignoringOtherApps: true)
        panel.makeKeyAndOrderFront(nil)
    }

    private func makePanel() -> QuickPanel {
        let panel = QuickPanel(contentRect: NSRect(x: 0, y: 0, width: 400, height: 360), styleMask: [.titled, .closable], backing: .buffered, defer: true)
        panel.title = tr("generator.title")
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.fullScreenAuxiliary]
        panel.onKey = { [weak panel] event in
            guard Int(event.keyCode) == kVK_Escape else { return false }
            panel?.close()
            return true
        }
        let host = NSHostingView(rootView: GeneratorWindowView().environment(model))
        panel.contentView = host
        panel.setContentSize(host.fittingSize)
        return panel
    }
}
