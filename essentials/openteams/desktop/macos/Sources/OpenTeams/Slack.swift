import AppKit
import SwiftUI

/// The buttons, choices and dates a Slack app put on its message. A click goes to the app; a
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
        .confirmationDialog(asking?.confirm?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { control in
            Button(control.confirm?.confirm ?? "OK", role: control.danger ? .destructive : nil) { run(control, control.value) }
            Button(control.confirm?.deny ?? "Abbrechen", role: .cancel) {}
        } message: { control in
            Text(control.confirm?.text ?? "")
        }
        .popover(isPresented: Binding(get: { dating != nil }, set: { if !$0 { dating = nil } })) {
            if let control = dating {
                VStack(alignment: .trailing, spacing: 10) {
                    DatePicker(control.label.isEmpty ? "Datum" : control.label, selection: $date, displayedComponents: control.kind == .time ? .hourAndMinute : .date)
                        .datePickerStyle(.graphical)
                    Button("Übernehmen") {
                        run(control, SlackValue.format(date, time: control.kind == .time))
                        dating = nil
                    }
                    .buttonStyle(.borderedProminent)
                }
                .padding(12)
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
            .menuStyle(.borderedButton)
            .controlSize(.small)
            .fixedSize()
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
        HStack(spacing: 6) {
            Label("Nur für dich sichtbar", systemImage: "eye").font(.caption).foregroundStyle(.secondary)
            Button("Ausblenden") { model.engine.dismiss(message: message.id) }
                .buttonStyle(.link)
                .font(.caption)
        }
    }
}

extension FormView: Identifiable {}

/// A form a Slack app opened: its fields, what the app said is wrong, Send and Close.
struct SlackFormSheet: View {
    @Environment(AppModel.self) private var model
    let form: FormView
    @State private var values: [String: [String]] = [:]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(form.title).font(.title3.weight(.semibold)).padding(16)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let problem = form.problem {
                        Label(problem, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red)
                    }
                    if !form.text.isEmpty { Text(LocalizedStringKey(form.text)) }
                    ForEach(form.fields, id: \.actionId) { field in
                        SlackFieldEditor(field: field, values: binding(field))
                    }
                    if !form.buttons.isEmpty {
                        HStack {
                            ForEach(form.buttons, id: \.actionId) { button in
                                Button(button.label) {
                                    model.engine.pressInForm(form: form.id, blockId: button.blockId, actionId: button.actionId, values: entered)
                                }
                                .tint(button.danger ? Color.red : nil)
                            }
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            Divider()
            HStack {
                if form.busy { ProgressView().controlSize(.small) }
                Spacer()
                Button(form.close) { model.engine.closeForm(form: form.id) }
                    .keyboardShortcut(.cancelAction)
                if let submit = form.submit {
                    Button(submit) { model.engine.submitForm(form: form.id, values: entered) }
                        .keyboardShortcut(.defaultAction)
                        .disabled(form.busy)
                }
            }
            .padding(16)
        }
        .frame(width: 460)
        .frame(minHeight: 240, maxHeight: 640)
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

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(field.optional ? "\(field.label) (optional)" : field.label).font(.callout.weight(.semibold))
            editor
            if let error = field.error {
                Text(error).font(.caption).foregroundStyle(.red)
            } else if !field.hint.isEmpty {
                Text(field.hint).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var one: Binding<String> {
        Binding(get: { values.first ?? "" }, set: { values = $0.isEmpty ? [] : [$0] })
    }

    @ViewBuilder private var editor: some View {
        switch field.kind {
        case .text:
            if field.multiline {
                TextEditor(text: one).frame(minHeight: 70).overlay(RoundedRectangle(cornerRadius: 4).stroke(.quaternary))
            } else {
                TextField(field.placeholder, text: one).textFieldStyle(.roundedBorder)
            }
        case .choice:
            Picker("", selection: one) {
                Text(field.placeholder.isEmpty ? "Auswählen" : field.placeholder).tag("")
                ForEach(field.options, id: \.value) { Text($0.label).tag($0.value) }
            }
            .labelsHidden()
        case .choices:
            ForEach(field.options, id: \.value) { option in
                Toggle(option.label, isOn: Binding(
                    get: { values.contains(option.value) },
                    set: { on in values = on ? values + [option.value] : values.filter { $0 != option.value } }
                ))
                .toggleStyle(.checkbox)
            }
        case .date, .time:
            let time = field.kind == .time
            DatePicker("", selection: Binding(
                get: { SlackValue.parse(values.first, time: time) ?? Date() },
                set: { values = [SlackValue.format($0, time: time)] }
            ), displayedComponents: time ? .hourAndMinute : .date)
            .labelsHidden()
        case .button, .unsupported:
            Text("Dieses Feld kann OpenTeams noch nicht anzeigen.").font(.caption).foregroundStyle(.secondary)
        }
    }
}

/// The slash commands that fit what the person typed after `/`.
struct CommandList: View {
    let commands: [CommandView]
    let pick: (CommandView) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(commands, id: \.command) { c in
                Button { pick(c) } label: {
                    HStack(spacing: 8) {
                        Text(c.command).font(.callout.weight(.semibold))
                        Text(c.hint).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        Spacer()
                        Text(c.app).font(.caption).foregroundStyle(.tertiary)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 4)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8))
    }
}
