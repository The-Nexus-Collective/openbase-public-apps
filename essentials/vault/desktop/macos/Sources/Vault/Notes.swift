import AppKit
import SwiftUI
import VaultText

enum NoteBlock: Equatable {
    case heading(Int, String)
    case paragraph(String)
    case bullet(Int, String)
    case numbered(Int, String, String)
    case quote(String)
    case code(String)
    case rule
}

enum NoteMarkdown {
    static func blocks(_ text: String) -> [NoteBlock] {
        var blocks: [NoteBlock] = []
        var paragraph: [String] = []
        var code: [String]?
        var indented = false
        let flush = {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))) }
            paragraph = []
        }
        for raw in text.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let lines = code {
                    blocks.append(.code(lines.joined(separator: "\n")))
                    code = nil
                } else {
                    flush()
                    code = []
                }
                continue
            }
            if code != nil {
                code?.append(raw)
                continue
            }
            if line.isEmpty {
                flush()
                indented = false
                continue
            }
            if paragraph.isEmpty, raw.hasPrefix("    ") || raw.hasPrefix("\t") {
                let body = raw.hasPrefix("\t") ? String(raw.dropFirst()) : String(raw.dropFirst(4))
                if indented, case .code(let previous)? = blocks.last {
                    blocks[blocks.count - 1] = .code(previous + "\n" + body)
                } else {
                    blocks.append(.code(body))
                }
                indented = true
                continue
            }
            indented = false
            if ["---", "***", "___"].contains(line.replacingOccurrences(of: " ", with: "")) {
                flush()
                blocks.append(.rule)
                continue
            }
            if let heading = heading(line) {
                flush()
                blocks.append(heading)
                continue
            }
            if line.hasPrefix(">") {
                flush()
                blocks.append(.quote(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)))
                continue
            }
            let indent = raw.prefix { $0 == " " }.count / 2
            if let first = line.first, "-*+".contains(first), line.dropFirst().first == " " {
                flush()
                blocks.append(.bullet(indent, String(line.dropFirst(2))))
                continue
            }
            let digits = line.prefix { $0.isASCII && $0.isNumber }
            if !digits.isEmpty, digits.count <= 9 {
                let rest = line.dropFirst(digits.count)
                if let mark = rest.first, ".)".contains(mark), rest.dropFirst().first == " " {
                    flush()
                    blocks.append(.numbered(indent, String(digits), String(rest.dropFirst(2))))
                    continue
                }
            }
            paragraph.append(line)
        }
        if let lines = code { blocks.append(.code(lines.joined(separator: "\n"))) }
        flush()
        return blocks
    }

    private static func heading(_ line: String) -> NoteBlock? {
        let marks = line.prefix { $0 == "#" }.count
        guard (1...6).contains(marks), line.dropFirst(marks).first == " " else { return nil }
        return .heading(marks, String(line.dropFirst(marks + 1)).trimmingCharacters(in: .whitespaces))
    }

    static func inline(_ text: String) -> AttributedString {
        var styled = (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
        let plain = String(styled.characters)
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return styled }
        for match in detector.matches(in: plain, range: NSRange(plain.startIndex..., in: plain)) {
            guard let url = match.url, ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
                  let range = Range<AttributedString.Index>(match.range, in: styled),
                  styled[range].runs.allSatisfy({ $0.link == nil })
            else { continue }
            styled[range].link = url
        }
        return styled
    }
}

struct NotesText: View {
    let text: String
    @AppStorage(Preferences.markdownNotes) private var markdown = true

    var body: some View {
        Group {
            if markdown {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(NoteMarkdown.blocks(text).enumerated()), id: \.offset) { _, block in
                        NoteBlockView(block: block)
                    }
                }
            } else {
                Text(text)
            }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .environment(\.openURL, OpenURLAction { url in
            ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded
        })
    }
}

struct NoteBlockView: View {
    let block: NoteBlock

    var body: some View {
        switch block {
        case .heading(let level, let text):
            Text(NoteMarkdown.inline(text))
                .font(level == 1 ? .title2.weight(.bold) : level == 2 ? .title3.weight(.semibold) : .headline)
                .padding(.top, 4)
        case .paragraph(let text):
            Text(NoteMarkdown.inline(text)).fixedSize(horizontal: false, vertical: true)
        case .bullet(let indent, let text):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: indent % 2 == 0 ? "•" : "◦")
                Text(NoteMarkdown.inline(text)).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.leading, CGFloat(indent) * 16)
        case .numbered(let indent, let number, let text):
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: "\(number).").monospacedDigit()
                Text(NoteMarkdown.inline(text)).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.leading, CGFloat(indent) * 16)
        case .quote(let text):
            Text(NoteMarkdown.inline(text))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(.tertiary).frame(width: 3) }
        case .code(let text):
            Text(text)
                .font(.body.monospaced())
                .fixedSize(horizontal: false, vertical: true)
                .padding(8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 6))
        case .rule:
            Divider()
        }
    }
}
