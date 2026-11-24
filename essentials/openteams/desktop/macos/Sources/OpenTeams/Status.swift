import SwiftUI

/// The ends offered for a status, in the order the menu shows them; `nil` stands for a time the
/// person picks.
let statusEnds: [StatusEnd?] = [.never, .hour, .today, .week, nil]

/// A time to start the picker on: the next full hour after the coming one.
func suggestedStatusEnd(_ now: Date = Date()) -> Date {
    let hour = Calendar.current.dateInterval(of: .hour, for: now)?.start ?? now
    return hour.addingTimeInterval(2 * 3600)
}

/// The person's own status as one line: what they wrote, busy, and until when.
func statusLine(_ status: OwnStatusView) -> String {
    let what = [status.text, status.busy ? L("Busy") : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    return [what, status.untilLabel].filter { !$0.isEmpty }.joined(separator: " ")
}

/// "Set status": what the person writes, whether they are busy, and until when both last.
/// Others see it at once, on the web too.
struct StatusEditor: View {
    @Environment(AppModel.self) private var model
    let done: () -> Void

    @State private var text = ""
    @State private var busy = false
    /// Index into `statusEnds`.
    @State private var end = 0
    @State private var at = suggestedStatusEnd()

    private var custom: Bool { statusEnds[end] == nil }
    private var chosen: StatusEnd { statusEnds[end] ?? .at(seconds: Int64(at.timeIntervalSince1970)) }
    private var current: OwnStatusView? { model.account.status }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Set status")).font(.headline)
            TextField(L("What's your status?"), text: $text)
                .textFieldStyle(.roundedBorder)
                .onChange(of: text) { if text.count > 100 { text = String(text.prefix(100)) } }
                .onSubmit(save)
            Toggle(L("Busy"), isOn: $busy)
            Picker(L("Until"), selection: $end) {
                ForEach(statusEnds.indices, id: \.self) { i in
                    Text(statusEnds[i].map { statusEndLabel(end: $0) } ?? L("Choose a time …")).tag(i)
                }
            }
            if custom {
                DatePicker(L("Until"), selection: $at, in: Date()...Date().addingTimeInterval(365 * 86400), displayedComponents: [.date, .hourAndMinute])
                    .labelsHidden()
            }
            HStack {
                if let current, !current.text.isEmpty || current.busy {
                    Button(L("Clear status")) {
                        model.engine.clearStatus()
                        done()
                    }
                }
                Spacer()
                Button(L("Cancel"), action: done).keyboardShortcut(.cancelAction)
                Button(L("Save"), action: save)
                    .keyboardShortcut(.defaultAction)
                    .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty && !busy)
            }
        }
        .padding(16)
        .frame(width: 300, alignment: .leading)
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
        model.engine.setStatus(text: text, busy: busy, end: chosen)
        done()
    }
}
