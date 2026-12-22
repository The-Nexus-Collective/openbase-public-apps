import AppKit
import SwiftUI

/// A download is bound to the request that started it, even if another attachment is previewed.
final class AttachmentExport: Listener, @unchecked Sendable {
    func changed(topics: [Topic]) {}

    func openFile(path: String) {
        DispatchQueue.main.async {
            let source = URL(fileURLWithPath: path)
            let panel = NSSavePanel()
            panel.nameFieldStringValue = source.lastPathComponent
            panel.begin { response in
                Task { @MainActor in
                    do {
                        let destination = response == .OK ? panel.url : nil
                        try await Self.finish(source: source, destination: destination)
                    } catch {
                        NSApp.presentError(error)
                    }
                }
            }
        }
    }

    private static func finish(source: URL, destination: URL?) async throws {
        defer { try? FileManager.default.removeItem(at: source) }
        guard let destination else { return }
        try Data(contentsOf: source, options: .mappedIfSafe).write(to: destination, options: .atomic)
    }
}

@MainActor
func printMail(_ message: MessageView) {
    guard let info = NSPrintInfo.shared.copy() as? NSPrintInfo else { return }
    info.horizontalPagination = .fit
    info.verticalPagination = .automatic
    info.isVerticallyCentered = false
    let width = info.paperSize.width - info.leftMargin - info.rightMargin
    let view = NSTextView(frame: NSRect(x: 0, y: 0, width: width, height: 1))
    let heading = message.subject.isEmpty ? L("(no subject)") : message.subject
    let body = NSMutableAttributedString(string: heading + "\n\n", attributes: [.font: NSFont.boldSystemFont(ofSize: 16)])
    var lines = [
        message.from.map(\.address).joined(separator: ", "),
        Date(seconds: message.date).formatted(date: .long, time: .shortened),
        L("To: %@", message.to.map(\.address).joined(separator: ", "))
    ]
    if !message.cc.isEmpty { lines.append(L("Cc: %@", message.cc.map(\.address).joined(separator: ", "))) }
    body.append(NSAttributedString(string: lines.joined(separator: "\n") + "\n\n" + message.text,
                                   attributes: [.font: NSFont.systemFont(ofSize: 12)]))
    view.textStorage?.setAttributedString(body)
    view.sizeToFit()
    let job = NSPrintOperation(view: view, printInfo: info)
    job.jobTitle = heading
    job.run()
}

struct MarkdownPreview: View {
    let text: String

    var body: some View {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        let rendered = (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
        Text(rendered)
            .textSelection(.enabled)
            .font(.system(size: 14))
            .frame(maxWidth: .infinity, minHeight: 240, alignment: .topLeading)
    }
}
