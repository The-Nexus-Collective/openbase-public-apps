import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// The other mail of the conversation, each a line that opens it. Above the open mail, the
/// older ones fold into one line when there are many, as the web reader folds them.
struct ThreadItems: View {
    @Environment(AppModel.self) private var model
    let items: [ThreadItemView]
    let folds: Bool
    @State private var unfolded = false

    var body: some View {
        if !items.isEmpty {
            VStack(spacing: 6) {
                if folds && items.count > 2 && !unfolded {
                    line(items[0])
                    Button { unfolded = true } label: {
                        Text(items.count == 3 ? L("1 older message") : L("%@ older messages", "\(items.count - 2)"))
                            .font(.subheadline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.borderless)
                    line(items[items.count - 1])
                } else {
                    ForEach(items, id: \.reference) { line($0) }
                }
            }
        }
    }

    private func line(_ item: ThreadItemView) -> some View {
        Button { model.selected = item.reference } label: {
            HStack(alignment: .top, spacing: 8) {
                Circle()
                    .fill(item.seen ? Color.clear : Color.accentColor)
                    .frame(width: 8, height: 8)
                    .padding(.top, 6)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(item.from.first?.label ?? L("(no sender)"))
                            .font(.subheadline.weight(item.seen ? .regular : .semibold))
                            .lineLimit(1)
                        Spacer(minLength: 6)
                        if item.attachments { Image(systemName: "paperclip").font(.caption2).foregroundStyle(.secondary) }
                        if item.flagged { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.orange) }
                        Text(shortDate(item.date)).font(.caption).foregroundStyle(.secondary)
                    }
                    Text(item.preview).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Platform.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

extension PersonView {
    var label: String { name.trimmingCharacters(in: .whitespaces).isEmpty ? address : name }
    var full: String { name.trimmingCharacters(in: .whitespaces).isEmpty ? address : "\(name) <\(address)>" }
}

/// The open mail as it came, as mail programs show it: the facts on top, then every header and part.
struct OriginalSheet: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            Group {
                if let message = model.message, let original = message.original {
                    content(message, original)
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(L("Original message"))
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Done")) { model.engine.closeOriginal() }
                }
                if let path = model.message?.original?.path {
                    ToolbarItemGroup(placement: .primaryAction) {
                        Button { Platform.copy((try? String(contentsOfFile: path, encoding: .utf8)) ?? "") } label: {
                            Image(systemName: "doc.on.doc")
                        }
                        .accessibilityLabel(L("Copy"))
                        ShareLink(item: URL(fileURLWithPath: path)) { Image(systemName: "square.and.arrow.up") }
                            .accessibilityLabel(L("Share"))
                    }
                }
            }
        }
        .sheetSize(width: 720, height: 560)
    }

    private func content(_ message: MessageView, _ original: OriginalView) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
                fact(L("Message ID"), message.messageId ?? "—")
                fact(L("Created at"), Date(seconds: message.date).formatted(date: .abbreviated, time: .standard))
                fact(L("From"), message.from.map(\.full).joined(separator: ", "))
                fact(L("To"), message.to.map(\.full).joined(separator: ", "))
                fact(L("Subject"), message.subject)
                ForEach(original.checks, id: \.method) { check in
                    fact(check.method.uppercased(), check.domain.map { "\(check.result.uppercased()) · \($0)" } ?? check.result.uppercased())
                }
            }
            .font(.footnote)
            .padding()
            Divider()
            if original.loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let path = original.path {
                SourceText(path: path)
            } else {
                Text(original.error ?? L("This mail is larger than 10 MB, too large to show its original here."))
                    .foregroundStyle(.secondary)
                    .padding()
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    private func fact(_ label: String, _ value: String) -> some View {
        GridRow {
            Text(label).foregroundStyle(.secondary)
            Text(value).textSelection(.enabled).lineLimit(3)
        }
    }
}

/// The source as selectable monospaced text; the system's text view lays out megabytes only as
/// they scroll by.
#if os(iOS)
private struct SourceText: UIViewRepresentable {
    let path: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.dataDetectorTypes = []
        view.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        view.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        guard context.coordinator.shown != path else { return }
        context.coordinator.shown = path
        view.text = (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
    }

    final class Coordinator {
        var shown: String?
    }
}
#else
private struct SourceText: NSViewRepresentable {
    let path: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView()
        if let view = scroll.documentView as? NSTextView {
            view.isEditable = false
            view.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
            view.textContainerInset = NSSize(width: 12, height: 12)
        }
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard context.coordinator.shown != path, let view = scroll.documentView as? NSTextView else { return }
        context.coordinator.shown = path
        view.string = (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
    }

    final class Coordinator {
        var shown: String?
    }
}
#endif

/// An invitation in the mail, answered right here.
struct InvitationCard: View {
    @Environment(AppModel.self) private var model
    let invitation: InvitationView

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(invitation.summary, systemImage: invitation.cancelled ? "calendar.badge.minus" : "calendar")
                .font(.headline)
            if let start = invitation.start {
                Text(when(start, invitation.end)).font(.subheadline)
            }
            if !invitation.location.isEmpty {
                Label(invitation.location, systemImage: "mappin").font(.subheadline).foregroundStyle(.secondary)
            }
            if invitation.cancelled {
                Text(L("This event was cancelled.")).font(.subheadline).foregroundStyle(.red)
            } else if invitation.answerable {
                HStack {
                    answer(L("Accept"), "ACCEPTED")
                    answer(L("Maybe"), "TENTATIVE")
                    answer(L("Decline"), "DECLINED")
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func answer(_ title: String, _ value: String) -> some View {
        let chosen = invitation.response == value
        return Button {
            model.engine.respond(answer: value)
        } label: {
            if chosen { Image(systemName: "checkmark") }
            Text(title)
        }
            .buttonStyle(.bordered)
            .tint(chosen ? .accentColor : .secondary)
            .fontWeight(chosen ? .semibold : .regular)
    }

    private func when(_ start: Int64, _ end: Int64?) -> String {
        let from = Date(seconds: start)
        if invitation.allDay { return from.formatted(date: .complete, time: .omitted) }
        guard let end else { return from.formatted(date: .complete, time: .shortened) }
        return (from..<max(from, Date(seconds: end))).formatted(.interval.weekday().day().month().hour().minute())
    }
}
