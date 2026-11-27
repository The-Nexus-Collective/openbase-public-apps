import SwiftUI

/// The ends offered for a status, in the order the picker shows them; `nil` stands for a time
/// the person picks.
private let statusEnds: [StatusEnd?] = [.never, .halfHour, .hour, .today, .week, nil]

/// A time to start the picker on: the next full hour after the coming one.
private func suggestedStatusEnd(_ now: Date = Date()) -> Date {
    let hour = Calendar.current.dateInterval(of: .hour, for: now)?.start ?? now
    return hour.addingTimeInterval(2 * 3600)
}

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

/// "Set status": an emoji and what the person writes, or one of the suggestions, whether they
/// are busy, and until when it all lasts. Others see it at once, on the web too.
struct StatusSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    @State private var text = ""
    @State private var emoji = ""
    @State private var busy = false
    /// Index into `statusEnds`.
    @State private var end = 0
    @State private var at = suggestedStatusEnd()
    @State private var picking = false
    private let suggestions = statusSuggestions()

    private var custom: Bool { statusEnds[end] == nil }
    private var chosen: StatusEnd { statusEnds[end] ?? .at(seconds: Int64(at.timeIntervalSince1970)) }
    private var current: OwnStatusView? { model.account.status }
    private var written: String { text.trimmingCharacters(in: .whitespaces) }
    private var filled: Bool { !written.isEmpty || !emoji.isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    field
                    Toggle(L("Busy"), isOn: $busy)
                }
                if !filled {
                    Section(L("Suggested")) {
                        ForEach(suggestions, id: \.text) { s in
                            Button { pick(s) } label: {
                                HStack(spacing: 10) {
                                    Text(s.emoji).frame(width: 26)
                                    Text(s.text).fontWeight(.medium)
                                        + Text(" — " + statusEndLabel(end: s.end)).foregroundStyle(.secondary)
                                }
                                .lineLimit(1)
                            }
                            .foregroundStyle(.primary)
                        }
                    }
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
                        .disabled(!filled && !busy && current.map { $0.text.isEmpty && $0.emoji.isEmpty } != false)
                }
            }
            .sheet(isPresented: $picking) {
                EmojiPicker(title: L("Emoji")) { picked in
                    picking = false
                    emoji = picked
                }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
        }
        .presentationDetents([.medium, .large])
        // The system's glass lets the messages behind show through the rows of the form.
        .presentationBackground(Color(uiColor: .systemGroupedBackground))
        .onAppear(perform: fill)
    }

    /// The emoji button, what they write, and a cross that empties both.
    private var field: some View {
        HStack(spacing: 10) {
            Button { picking = true } label: {
                Group {
                    if emoji.isEmpty && written.isEmpty {
                        Image(systemName: "face.smiling").foregroundStyle(.secondary)
                    } else {
                        Text(emoji.isEmpty ? "💬" : emoji)
                    }
                }
                .font(.system(size: 20))
                .frame(width: 28, height: 28)
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(L("Emoji"))
            TextField(L("What's your status?"), text: $text)
                .onChange(of: text) { if text.count > 100 { text = String(text.prefix(100)) } }
                .submitLabel(.done)
                .onSubmit(save)
            if filled {
                Button {
                    text = ""
                    emoji = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(L("Clear"))
            }
        }
    }

    /// Starts on the status as it is.
    private func fill() {
        model.engine.loadStatus()
        guard let current else { return }
        text = current.text
        emoji = current.emoji
        busy = current.busy
        if let until = current.until {
            end = statusEnds.count - 1
            at = Date(timeIntervalSince1970: TimeInterval(until))
        }
    }

    private func pick(_ s: StatusSuggestion) {
        Haptics.pick()
        emoji = s.emoji
        text = s.text
        end = statusEnds.firstIndex(of: s.end) ?? 0
    }

    private func save() {
        Haptics.pick()
        model.engine.setStatus(text: text, emoji: emoji, busy: busy, end: chosen)
        dismiss()
    }
}
