import SwiftUI

/// The buttons, choices and dates a Slack app put on its message. A tap goes to the app; a
/// question the app set comes first, and a button with an address opens it too.
struct SlackControls: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let message: MessageView
    @State private var asking: ControlView?
    @State private var dating: ControlView?
    @State private var date = Date()

    var body: some View {
        FlowLayout(spacing: 6) {
            ForEach(Array(message.controls.enumerated()), id: \.offset) { _, control in
                item(control)
            }
        }
        .padding(.top, 2)
        .confirmationDialog(asking?.confirm?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), titleVisibility: .visible, presenting: asking) { control in
            Button(control.confirm?.confirm ?? "OK", role: control.danger ? .destructive : nil) { run(control, control.value) }
            Button(control.confirm?.deny ?? "Abbrechen", role: .cancel) {}
        } message: { control in
            Text(control.confirm?.text ?? "")
        }
        .sheet(isPresented: Binding(get: { dating != nil }, set: { if !$0 { dating = nil } })) {
            if let control = dating {
                NavigationStack {
                    DatePicker(control.label.isEmpty ? "Datum" : control.label, selection: $date, displayedComponents: control.kind == .time ? .hourAndMinute : .date)
                        .datePickerStyle(.graphical)
                        .padding()
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dating = nil } }
                            ToolbarItem(placement: .confirmationAction) {
                                Button("Übernehmen") {
                                    run(control, SlackValue.format(date, time: control.kind == .time))
                                    dating = nil
                                }
                            }
                        }
                }
                .presentationDetents([.medium])
            }
        }
    }

    @ViewBuilder private func item(_ control: ControlView) -> some View {
        switch control.kind {
        case .button:
            Button(control.label) { press(control, control.value) }
                .buttonStyle(.bordered)
                .tint(control.danger ? Color.red : control.primary ? Color.accentColor : nil)
                .controlSize(.small)
        case .choice, .choices:
            Menu(control.options.first { $0.value == control.initial }?.label ?? (control.label.isEmpty ? "Auswählen" : control.label)) {
                ForEach(control.options, id: \.value) { option in
                    Button(option.label) { press(control, option.value) }
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        case .date, .time:
            Button {
                date = SlackValue.parse(control.initial, time: control.kind == .time) ?? Date()
                dating = control
            } label: {
                Label(control.initial ?? (control.label.isEmpty ? "Datum wählen" : control.label), systemImage: control.kind == .time ? "clock" : "calendar")
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
        case .text, .unsupported:
            EmptyView()
        }
    }

    private func press(_ control: ControlView, _ value: String?) {
        if control.confirm != nil {
            asking = control
            return
        }
        run(control, value)
    }

    private func run(_ control: ControlView, _ value: String?) {
        Haptics.pick()
        if let url = control.url.flatMap(URL.init(string:)) { openURL(url) }
        model.engine.press(message: message.id, blockId: control.blockId, actionId: control.actionId, value: value)
    }
}

enum SlackValue {
    static func format(_ date: Date, time: Bool) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = time ? "HH:mm" : "yyyy-MM-dd"
        return f.string(from: date)
    }

    static func parse(_ text: String?, time: Bool) -> Date? {
        guard let text else { return nil }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = time ? "HH:mm" : "yyyy-MM-dd"
        return f.date(from: text)
    }
}

/// Under an answer only the person sees: says so and takes it away.
struct OnlyYou: View {
    @Environment(AppModel.self) private var model
    let message: MessageView

    var body: some View {
        HStack(spacing: 10) {
            Label("Nur für dich sichtbar", systemImage: "eye").foregroundStyle(.secondary)
            Button("Ausblenden") { model.engine.dismiss(message: message.id) }
        }
        .font(.caption)
        .buttonStyle(.borderless)
    }
}

extension FormView: Identifiable {}

/// A form a Slack app opened: its fields, what the app said is wrong, Send and Close.
struct SlackFormSheet: View {
    @Environment(AppModel.self) private var model
    let form: FormView
    @State private var values: [String: [String]] = [:]

    var body: some View {
        NavigationStack {
            Form {
                if let problem = form.problem {
                    Section { Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red) }
                }
                if !form.text.isEmpty {
                    Section { Text(LocalizedStringKey(form.text)) }
                }
                ForEach(form.fields, id: \.actionId) { field in
                    Section {
                        SlackFieldEditor(field: field, values: binding(field))
                    } header: {
                        Text(field.optional ? "\(field.label) (optional)" : field.label)
                    } footer: {
                        if let error = field.error {
                            Text(error).foregroundStyle(.red)
                        } else if !field.hint.isEmpty {
                            Text(field.hint)
                        }
                    }
                }
                if !form.buttons.isEmpty {
                    Section {
                        ForEach(form.buttons, id: \.actionId) { button in
                            Button(button.label, role: button.danger ? .destructive : nil) {
                                model.engine.pressInForm(form: form.id, blockId: button.blockId, actionId: button.actionId, values: entered)
                            }
                        }
                    }
                }
            }
            .navigationTitle(form.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(form.close) { model.engine.closeForm(form: form.id) }
                }
                if let submit = form.submit {
                    ToolbarItem(placement: .confirmationAction) {
                        if form.busy {
                            ProgressView()
                        } else {
                            Button(submit) { model.engine.submitForm(form: form.id, values: entered) }
                        }
                    }
                }
            }
        }
        .interactiveDismissDisabled(form.busy)
        .onAppear { values = Dictionary(uniqueKeysWithValues: form.fields.map { ($0.actionId, $0.values) }) }
    }

    private var entered: [FieldValue] {
        form.fields.map { FieldValue(actionId: $0.actionId, values: values[$0.actionId] ?? $0.values) }
    }

    private func binding(_ field: FieldView) -> Binding<[String]> {
        Binding(get: { values[field.actionId] ?? field.values }, set: { values[field.actionId] = $0 })
    }
}

struct SlackFieldEditor: View {
    let field: FieldView
    @Binding var values: [String]

    private var one: Binding<String> {
        Binding(get: { values.first ?? "" }, set: { values = $0.isEmpty ? [] : [$0] })
    }

    var body: some View {
        switch field.kind {
        case .text:
            TextField(field.placeholder, text: one, axis: field.multiline ? .vertical : .horizontal)
                .lineLimit(field.multiline ? 3...8 : 1...1)
        case .choice:
            Picker(field.placeholder.isEmpty ? "Auswählen" : field.placeholder, selection: one) {
                Text("–").tag("")
                ForEach(field.options, id: \.value) { Text($0.label).tag($0.value) }
            }
        case .choices:
            ForEach(field.options, id: \.value) { option in
                Toggle(option.label, isOn: Binding(
                    get: { values.contains(option.value) },
                    set: { on in values = on ? values + [option.value] : values.filter { $0 != option.value } }
                ))
            }
        case .date, .time:
            let time = field.kind == .time
            DatePicker(field.placeholder.isEmpty ? (time ? "Uhrzeit" : "Datum") : field.placeholder, selection: Binding(
                get: { SlackValue.parse(values.first, time: time) ?? Date() },
                set: { values = [SlackValue.format($0, time: time)] }
            ), displayedComponents: time ? .hourAndMinute : .date)
        case .button, .unsupported:
            Text("Dieses Feld kann OpenTeams noch nicht anzeigen.").font(.footnote).foregroundStyle(.secondary)
        }
    }
}
