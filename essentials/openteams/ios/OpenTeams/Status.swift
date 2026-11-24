import SwiftUI

/// The ends offered for a status, in the order the picker shows them; `nil` stands for a time
/// the person picks.
private let statusEnds: [StatusEnd?] = [.never, .hour, .today, .week, nil]

/// The person's own status as one line: what they wrote, busy, and until when.
func statusLine(_ status: OwnStatusView) -> String {
    let said = [status.emoji, status.text].filter { !$0.isEmpty }.joined(separator: " ")
    let what = [said, status.busy ? L("Busy") : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    return [what, status.untilLabel].filter { !$0.isEmpty }.joined(separator: " ")
}

/// "Set status" with what is set now as its second line, for the menus of the person.
struct StatusButtonLabel: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let line = model.account.status.map(statusLine) ?? ""
        Label {
            Text(L("Set status"))
            if !line.isEmpty { Text(line) }
        } icon: {
            Image(systemName: model.account.status?.busy == true ? "minus.circle" : "face.smiling")
        }
    }
}

/// "Set status": what the person writes, whether they are busy, and until when both last.
/// Others see it at once, on the web too.
struct StatusSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var text = ""
    @State private var busy = false
    /// Index into `statusEnds`.
    @State private var end = 0
    @State private var at = Date().addingTimeInterval(3600)

    private var custom: Bool { statusEnds[end] == nil }
    private var chosen: StatusEnd { statusEnds[end] ?? .at(seconds: Int64(at.timeIntervalSince1970)) }
    private var current: OwnStatusView? { model.account.status }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(L("What's your status?"), text: $text)
                        .onChange(of: text) { if text.count > 100 { text = String(text.prefix(100)) } }
                        .submitLabel(.done)
                        .onSubmit(save)
                    Toggle(L("Busy"), isOn: $busy)
                }
                Section {
                    Picker(L("Until"), selection: $end) {
                        ForEach(statusEnds.indices, id: \.self) { i in
                            Text(statusEnds[i].map { statusEndLabel(end: $0) } ?? L("Choose a time …")).tag(i)
                        }
                    }
                    if custom {
                        DatePicker(L("Date and time"), selection: $at, in: Date()...Date().addingTimeInterval(365 * 86400), displayedComponents: [.date, .hourAndMinute])
                    }
                }
                if let current, !current.text.isEmpty || !current.emoji.isEmpty || current.busy {
                    Section {
                        Button(L("Clear status"), role: .destructive) {
                            model.engine.clearStatus()
                            dismiss()
                        }
                    }
                }
            }
            .navigationTitle(L("Set status"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Save"), action: save)
                        .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty && !busy)
                }
            }
        }
        .presentationDetents([.medium, .large])
        // The system's glass lets the messages behind show through the rows of the form.
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .onAppear(perform: fill)
    }

    /// Starts on the status as it is.
    private func fill() {
        model.engine.loadStatus()
        guard let current else { return }
        text = current.text
        busy = current.busy
        if let until = current.until {
            end = statusEnds.count - 1
            at = Date(timeIntervalSince1970: TimeInterval(until))
        }
    }

    private func save() {
        Haptics.pick()
        // The emoji stays as set on the web or the phone until this sheet can choose one.
        model.engine.setStatus(text: text, emoji: model.account.status?.emoji ?? "", busy: busy, end: chosen)
        dismiss()
    }
}
