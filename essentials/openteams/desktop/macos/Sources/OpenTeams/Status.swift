import SwiftUI

/// The ends offered for a status, in the order the menu shows them; `nil` stands for a time the
/// person picks.
let statusEnds: [StatusEnd?] = [.never, .halfHour, .hour, .today, .week, nil]

/// A time to start the picker on: the next full hour after the coming one.
func suggestedStatusEnd(_ now: Date = Date()) -> Date {
    let hour = Calendar.current.dateInterval(of: .hour, for: now)?.start ?? now
    return hour.addingTimeInterval(2 * 3600)
}

/// The person's own status as one line: what they wrote, busy, and until when.
func statusLine(_ status: OwnStatusView) -> String {
    let said = [status.emoji, status.text].filter { !$0.isEmpty }.joined(separator: " ")
    let what = [said, status.busy ? L("Busy") : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    return [what, status.untilLabel].filter { !$0.isEmpty }.joined(separator: " ")
}

/// "Set status": an emoji and what the person writes, or one of the suggestions, whether they
/// are busy, and until when it all lasts. Others see it at once, on the web too.
struct StatusEditor: View {
    @Environment(AppModel.self) private var model
    let done: () -> Void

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
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Set status")).font(.headline)
            field
            if !filled {
                VStack(alignment: .leading, spacing: 0) {
                    Text(L("Suggested")).font(.caption).foregroundStyle(.secondary).padding(.bottom, 4)
                    ForEach(suggestions, id: \.text) { s in
                        SuggestionRow(suggestion: s) { pick(s) }
                    }
                }
            }
            Toggle(L("Busy"), isOn: $busy)
            // One row for one choice: a time picked by hand stands right beside the menu.
            HStack(spacing: 6) {
                Text(L("Until"))
                Picker(L("Until"), selection: $end) {
                    ForEach(statusEnds.indices, id: \.self) { i in
                        Text(statusEnds[i].map { statusEndLabel(end: $0) } ?? L("Choose a time …")).tag(i)
                    }
                }
                .labelsHidden()
                .fixedSize()
                if custom {
                    DatePicker(L("Until"), selection: $at, in: Date()...Date().addingTimeInterval(365 * 86400), displayedComponents: [.date, .hourAndMinute])
                        .labelsHidden()
                }
                Spacer(minLength: 0)
            }
            HStack {
                if let current, !current.text.isEmpty || !current.emoji.isEmpty || current.busy {
                    Button(L("Clear status")) {
                        model.engine.clearStatus()
                        done()
                    }
                }
                Spacer()
                Button(L("Cancel"), action: done).keyboardShortcut(.cancelAction)
                Button(L("Save"), action: save)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!filled && !busy && current.map { $0.text.isEmpty && $0.emoji.isEmpty } != false)
            }
        }
        .padding(16)
        .frame(width: 360, alignment: .leading)
        .onAppear(perform: fill)
    }

    /// The emoji button, what they write, and a cross that empties both.
    private var field: some View {
        HStack(spacing: 6) {
            Button { picking = true } label: {
                Group {
                    if emoji.isEmpty && written.isEmpty {
                        Image(systemName: "face.smiling").foregroundStyle(.secondary)
                    } else {
                        Text(emoji.isEmpty ? "💬" : emoji)
                    }
                }
                .font(.system(size: 15))
                .frame(width: 22, height: 22)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(L("Emoji"))
            .popover(isPresented: $picking, arrowEdge: .bottom) {
                EmojiPicker { picked in
                    picking = false
                    emoji = picked
                }
            }
            TextField(L("What's your status?"), text: $text)
                .textFieldStyle(.plain)
                .onChange(of: text) { if text.count > 100 { text = String(text.prefix(100)) } }
                .onSubmit(save)
            if filled {
                Button {
                    text = ""
                    emoji = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                .help(L("Clear"))
            }
        }
        .padding(.horizontal, 6)
        .frame(height: 30)
        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Color(nsColor: .textBackgroundColor)))
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(.separator))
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
        emoji = s.emoji
        text = s.text
        end = statusEnds.firstIndex(of: s.end) ?? 0
    }

    private func save() {
        model.engine.setStatus(text: text, emoji: emoji, busy: busy, end: chosen)
        done()
    }
}

/// One suggestion: its emoji, its text and how long it lasts.
private struct SuggestionRow: View {
    let suggestion: StatusSuggestion
    let pick: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: pick) {
            HStack(spacing: 8) {
                Text(suggestion.emoji).frame(width: 22)
                Text(suggestion.text).fontWeight(.medium)
                    + Text(" — " + statusEndLabel(end: suggestion.end)).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
            .lineLimit(1)
            .padding(.vertical, 4)
            .padding(.horizontal, 4)
            .background(hover ? Color.primary.opacity(0.07) : .clear, in: RoundedRectangle(cornerRadius: 5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}
