import AppKit
import SwiftUI
import UniformTypeIdentifiers

/// Where the person writes, in Markdown as the web writes it. Return sends, Shift-Return starts a
/// new line; `@` suggests people, whose names stay readable here and become mentions when the
/// message is sent, and in a channel `@channel` and `@here`; `:` and two letters suggest emoji. Aa shows the formatting bar; files come from +, ⌘O, paste or drop.
struct Composer: View {
    @Environment(AppModel.self) private var model
    let thread: Bool
    let placeholder: String
    let channel: String
    /// Whether it is a channel, where `@channel` and `@here` are offered, or a direct message.
    let kind: RowKind
    let typing: String?
    /// The person's newest message here, which ↑ in the empty composer edits.
    let lastMine: String?
    let attachments: [AttachmentView]
    /// The Slack apps' slash commands, suggested after `/`.
    var commands: [CommandView] = []
    @State private var text = ""
    @State private var alsoInChannel = false
    @State private var mentions: [String: PersonView] = [:]
    @State private var candidates: [PersonView] = []
    @State private var everyone: [EveryoneMention] = []
    /// How many of `candidates` have a name with a word that starts as typed: they come before
    /// `@channel` and `@here`, the people who only contain it after them.
    @State private var strong = 0
    @State private var emoji: EmojiSearch?
    @State private var choice = 0
    @State private var picking = false
    @State private var focused = false
    @State private var formatting = false
    @State private var dropping = false
    @State private var height: CGFloat = 20
    @State private var editor = EditorHandle()
    /// A kept draft fades in when its conversation opens again.
    @State private var shown = 1.0
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if offered > 0 {
                MentionList(people: candidates, strong: strong, everyone: everyone, choice: choice, pick: pick, pickEveryone: pick)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            } else if let emoji {
                EmojiList(found: emoji, choice: choice, pick: pick)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            } else if !slash.isEmpty {
                CommandList(commands: slash) { text = $0.command + " " }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            VStack(alignment: .leading, spacing: 0) {
                if formatting {
                    FormatBar { editor.apply($0) }
                        .padding(.horizontal, 6)
                        .padding(.vertical, 4)
                        .transition(.opacity)
                    Divider().opacity(0.6)
                }
                if !attachments.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(attachments, id: \.id) { file in
                                AttachmentChip(file: file) { model.engine.removeAttachment(thread: thread, id: file.id) }
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.top, 10)
                    }
                    .transition(.opacity)
                }
                ComposerEditor(
                    text: $text, height: $height, focused: $focused, placeholder: placeholder, handle: editor,
                    key: key, upload: chooseFiles, files: attach
                )
                .frame(height: height)
                .padding(.horizontal, 10)
                .padding(.top, 10)
                .opacity(shown)
                .onChange(of: text) { _, new in changed(new) }
                HStack(spacing: 2) {
                    AddMenu(upload: chooseFiles, snippet: { editor.apply(.codeBlock) })
                    ComposerButton(symbol: "textformat", help: formatting ? L("Hide formatting") : L("Show formatting"), active: formatting) {
                        withAnimation(.snappy(duration: 0.15)) { formatting.toggle() }
                        editor.focus()
                    }
                    ComposerButton(symbol: smileySymbol(scheme), help: L("Emoji")) { picking = true }
                        .popover(isPresented: $picking, arrowEdge: .top) {
                            EmojiPicker { emoji in
                                picking = false
                                editor.insert(emoji)
                            }
                        }
                    ComposerButton(symbol: "at", help: L("Mention someone (@)")) {
                        text += text.isEmpty || text.hasSuffix(" ") || text.hasSuffix("\n") ? "@" : " @"
                        editor.focus()
                    }
                    Divider().frame(height: 16).padding(.horizontal, 4)
                    ComposerButton(symbol: "video", help: L("Start meeting")) { model.engine.startMeeting() }
                    if thread {
                        Toggle(L("Also in the channel"), isOn: $alsoInChannel)
                            .toggleStyle(.checkbox)
                            .font(.caption)
                            .fixedSize()
                            .help(L("The reply also shows in the channel"))
                            .padding(.leading, 6)
                    }
                    Spacer()
                    Button(action: send) {
                        Image(systemName: "paperplane.fill")
                            .foregroundStyle(canSend ? Color.white : Color.secondary)
                            .frame(width: 30, height: 26)
                            .background(canSend ? Color.accentColor : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                    }
                    .buttonStyle(.plain)
                    .disabled(!canSend)
                    .help(refused ? L("Remove the file that cannot be sent") : L("Send (↩)"))
                    .animation(.snappy(duration: 0.15), value: canSend)
                }
                .padding(.horizontal, 6)
                .padding(.vertical, 6)
            }
            .background(.page, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(
                        dropping || focused ? Color.accentColor.opacity(0.7) : Color.secondary.opacity(0.35),
                        style: StrokeStyle(lineWidth: dropping || focused ? 1.5 : 1, dash: dropping ? [5, 3] : [])
                    )
            )
            .onDrop(of: [.fileURL], isTargeted: $dropping, perform: drop)
            .animation(.snappy(duration: 0.15), value: attachments.map(\.id))
            HStack(spacing: 6) {
                if typing != nil { TypingDots() }
                Text(typing ?? " ")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .opacity(typing == nil ? 0 : 1)
            .animation(.easeInOut(duration: 0.2), value: typing)
        }
        .padding(.horizontal, 16)
        .padding(.top, 6)
        .padding(.bottom, 6)
        .animation(.snappy(duration: 0.15), value: offered)
        .animation(.snappy(duration: 0.15), value: emoji == nil)
        .onAppear {
            restore(channel)
            editor.focus()
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourCompose)) { note in
            guard !thread else { return }
            text = note.object as? String ?? ""
            editor.focus()
        }
        .onReceive(NotificationCenter.default.publisher(for: .assistantDraft)) { note in
            guard let draft = note.object as? AssistantDraft, draft.thread == thread else { return }
            let kept = text.trimmingCharacters(in: .whitespacesAndNewlines)
            withAnimation(.easeOut(duration: 0.2)) { text = kept.isEmpty ? draft.text : kept + "\n\n" + draft.text }
            editor.focus()
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourFormat)) { note in
            guard !thread else { return }
            formatting = note.object as? Bool ?? false
        }
        .onChange(of: channel) { old, new in
            keep(old)
            restore(new)
            editor.focus()
            if !text.isEmpty {
                shown = 0
                withAnimation(.easeOut(duration: 0.25)) { shown = 1 }
            }
        }
        .onDisappear { keep(channel) }
    }

    /// The people and then the mentions of the whole channel offered after `@`.
    private var offered: Int { candidates.count + everyone.count }
    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// The commands that start with what follows `/`, while the first word is typed.
    private var slash: [CommandView] {
        guard text.hasPrefix("/"), !text.contains(where: \.isWhitespace) else { return [] }
        let typed = text.lowercased()
        return Array(commands.filter { $0.command.hasPrefix(typed) }.prefix(8))
    }
    /// A file still uploading goes with the message once it is up; a refused one has to come out.
    private var refused: Bool { attachments.contains { $0.state == .failed } }
    private var canSend: Bool { (!trimmed.isEmpty || !attachments.isEmpty) && !refused }

    private func key(_ key: EditorKey) -> Bool {
        if let emoji, emojiKey(key, emoji.choices) { return true }
        switch key {
        case .send(let newline):
            if offered > 0 {
                choose(choice)
                return true
            }
            if newline { return false }
            send()
            return true
        case .tab:
            if offered == 0, let first = slash.first {
                text = first.command + " "
                return true
            }
            guard offered > 0 else { return false }
            choose(choice)
            return true
        case .down:
            guard offered > 0 else { return false }
            choice = (choice + 1) % offered
            return true
        case .up:
            if candidates.isEmpty, text.isEmpty, let lastMine {
                model.editing = lastMine
                return true
            }
            guard offered > 0 else { return false }
            choice = (choice + offered - 1) % offered
            return true
        case .escape:
            guard offered > 0 else { return false }
            candidates = []
            everyone = []
            return true
        }
    }

    /// ↩ and ⇥ take the marked emoji, ↑ and ↓ move the mark, Esc closes the list.
    private func emojiKey(_ key: EditorKey, _ choices: [EmojiChoice]) -> Bool {
        let count = choices.count
        switch key {
        case .send(newline: false), .tab:
            pick(choices[min(choice, count - 1)])
        case .down:
            choice = (choice + 1) % count
        case .up:
            choice = (choice + count - 1) % count
        case .escape:
            emoji = nil
        case .send(newline: true):
            return false
        }
        return true
    }

    private func changed(_ new: String) {
        model.engine.typed(thread: thread, text: new)
        emoji = nil
        if let q = mentionQuery(text: new) {
            candidates = model.engine.mentionCandidates(query: q)
            everyone = everyoneMentions(kind: kind, query: q)
            let typed = q.lowercased()
            strong = candidates.prefix { $0.name.lowercased().split(whereSeparator: \.isWhitespace).contains { $0.hasPrefix(typed) } }.count
            choice = 0
        } else {
            candidates = []
            everyone = []
            emoji = editor.emojiChoices()
            choice = 0
        }
    }

    private func choose(_ index: Int) {
        let at = min(index, offered - 1)
        if at < strong {
            pick(candidates[at])
        } else if at < strong + everyone.count {
            pick(everyone[at - strong])
        } else {
            pick(candidates[at - everyone.count])
        }
    }

    private func pick(_ person: PersonView) {
        replaceQuery(with: "@\(person.name) ")
        mentions[person.name] = person
    }

    private func pick(_ choice: EmojiChoice) {
        guard let found = emoji else { return }
        emoji = nil
        editor.replace(start: found.start, end: found.end, with: choice.emoji + " ")
    }

    private func pick(_ word: EveryoneMention) {
        replaceQuery(with: word.text + " ")
    }

    private func replaceQuery(with inserted: String) {
        if let at = text.lastIndex(of: "@") {
            text = String(text[..<at]) + inserted
        }
        candidates = []
        everyone = []
    }

    private func chooseFiles() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.prompt = L("Attach")
        panel.begin { answer in
            guard answer == .OK else { return }
            attach(panel.urls)
        }
    }

    private func attach(_ urls: [URL]) {
        for url in urls where url.isFileURL {
            model.engine.attachFile(thread: thread, path: url.path)
        }
        editor.focus()
    }

    private func drop(_ providers: [NSItemProvider]) -> Bool {
        let files = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) }
        for provider in files {
            _ = provider.loadObject(ofClass: URL.self) { url, _ in
                guard let url, !url.hasDirectoryPath else { return }
                DispatchQueue.main.async { attach([url]) }
            }
        }
        return !files.isEmpty
    }

    private func send() {
        guard canSend else { return }
        var out = trimmed
        for (name, person) in mentions.sorted(by: { $0.key.count > $1.key.count }) {
            out = out.replacingOccurrences(of: "@\(name)", with: mentionText(person: person).trimmingCharacters(in: .whitespaces))
        }
        model.engine.sendMessage(thread: thread, text: out, alsoInChannel: alsoInChannel)
        text = ""
        mentions = [:]
        alsoInChannel = false
    }
}

/// Bold, italic, struck, link, lists, quote and code for the selection, as the web writes them.
struct FormatBar: View {
    let apply: (Format) -> Void

    private struct Item {
        let format: Format
        let symbol: String
        let help: String
    }

    private static let groups: [[Item]] = [
        [
            Item(format: .bold, symbol: "bold", help: L("Bold (⌘B)")),
            Item(format: .italic, symbol: "italic", help: L("Italic (⌘I)")),
            Item(format: .strike, symbol: "strikethrough", help: L("Strikethrough (⌘⇧X)")),
        ],
        [Item(format: .link, symbol: "link", help: L("Link (⌘⇧U)"))],
        [
            Item(format: .numbered, symbol: "list.number", help: L("Numbered list (⌘⇧7)")),
            Item(format: .bullet, symbol: "list.bullet", help: L("Bulleted list (⌘⇧8)")),
        ],
        [Item(format: .quote, symbol: "text.quote", help: L("Quote (⌘⇧9)"))],
        [
            Item(format: .code, symbol: "chevron.left.forwardslash.chevron.right", help: L("Code (⌘⇧C)")),
            Item(format: .codeBlock, symbol: "curlybraces.square", help: L("Code block (⌘⌥⇧C)")),
        ],
    ]

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Self.groups.indices, id: \.self) { group in
                if group > 0 { Divider().frame(height: 14).padding(.horizontal, 3) }
                ForEach(Self.groups[group], id: \.symbol) { item in
                    ComposerButton(symbol: item.symbol, help: item.help) { apply(item.format) }
                }
            }
            Spacer()
        }
    }
}

/// + : a file from this computer, or a text snippet (a block of code).
struct AddMenu: View {
    let upload: () -> Void
    let snippet: () -> Void
    @State private var hover = false

    var body: some View {
        Menu {
            Button(L("Upload a file from the computer …"), action: upload).keyboardShortcut("o")
            Button(L("Text snippet"), action: snippet).keyboardShortcut("c", modifiers: [.command, .shift, .option])
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(hover ? .primary : .secondary)
                .frame(width: 22, height: 22)
                .background(Color.primary.opacity(hover ? 0.14 : 0.08), in: Circle())
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .frame(width: 28, height: 24)
        .onHover { hover = $0 }
        .help(L("Attach"))
    }
}

/// A file in the composer: its picture or type, its upload, and a way to take it out.
struct AttachmentChip: View {
    let file: AttachmentView
    let remove: () -> Void
    @State private var hover = false

    var body: some View {
        HStack(spacing: 8) {
            preview
                .frame(width: 36, height: 36)
                .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                Text(file.name).font(.callout.weight(.medium)).lineLimit(1).truncationMode(.middle)
                Group {
                    switch file.state {
                    case .uploading: Text(L("Uploading …"))
                    case .ready: Text(file.size)
                    case .failed: Text(file.error ?? L("Upload failed")).foregroundStyle(.red)
                    }
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            .frame(maxWidth: 160, alignment: .leading)
        }
        .padding(6)
        .padding(.trailing, 6)
        .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .strokeBorder(file.state == .failed ? Color.red.opacity(0.6) : Color.secondary.opacity(0.25))
        )
        .overlay(alignment: .topTrailing) {
            Button(action: remove) {
                Image(systemName: "xmark.circle.fill")
                    .font(.system(size: 15))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, .black.opacity(0.7))
            }
            .buttonStyle(.plain)
            .help(L("Remove"))
            .offset(x: 6, y: -6)
            .opacity(hover || file.state == .failed ? 1 : 0)
        }
        .onHover { hover = $0 }
        .animation(.easeOut(duration: 0.12), value: hover)
    }

    private var preview: some View {
        ZStack {
            if file.image, let image = Thumbnails.image(file.path) {
                Image(nsImage: image).resizable().scaledToFill()
            } else {
                Color.accentColor.opacity(0.15)
                Image(systemName: "doc.fill").foregroundStyle(Color.accentColor)
            }
            if file.state == .uploading {
                Color.black.opacity(0.35)
                ProgressView().controlSize(.small).tint(.white)
            }
        }
    }
}

/// Pictures in the composer, read from disk once each.
@MainActor
enum Thumbnails {
    private static let cache = NSCache<NSString, NSImage>()

    static func image(_ path: String) -> NSImage? {
        if let hit = cache.object(forKey: path as NSString) { return hit }
        guard let image = NSImage(contentsOfFile: path) else { return nil }
        let side: CGFloat = 72
        let scale = side / max(1, min(image.size.width, image.size.height))
        let size = NSSize(width: image.size.width * scale, height: image.size.height * scale)
        let small = NSImage(size: size, flipped: false) { rect in
            image.draw(in: rect)
            return true
        }
        cache.setObject(small, forKey: path as NSString)
        return small
    }
}

extension Composer {
    private func key(_ channel: String) -> String { (thread ? "thread:" : "") + channel }

    func keep(_ channel: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        model.drafts[key(channel)] = trimmed.isEmpty ? nil : (text, mentions)
    }

    func restore(_ channel: String) {
        let draft = model.drafts[key(channel)]
        text = draft?.text ?? ""
        mentions = draft?.mentions ?? [:]
    }
}

/// Three dots that rise in turn while someone writes.
struct TypingDots: View {
    var body: some View {
        TimelineView(.animation) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            HStack(spacing: 3) {
                ForEach(0..<3) { i in
                    let phase = (t * 2.4 - Double(i) * 0.35).truncatingRemainder(dividingBy: 2 * .pi)
                    Circle()
                        .frame(width: 4, height: 4)
                        .offset(y: Motion.reduced ? 0 : -2.5 * max(0, sin(phase)))
                        .opacity(0.45 + 0.55 * max(0, sin(phase)))
                }
            }
        }
        .frame(height: 8)
    }
}

struct ComposerButton: View {
    let symbol: String
    let help: String
    var active = false
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(hover || active ? .primary : .secondary)
                .frame(width: 26, height: 24)
                .background(active ? Color.primary.opacity(0.12) : hover ? Color.primary.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .animation(.easeOut(duration: 0.12), value: hover)
        .help(help)
    }
}

/// The people after `@`, then in a channel `@channel` and `@here`; `choice` counts across both.
struct MentionList: View {
    let people: [PersonView]
    /// The first `strong` people come before `everyone`, the others after.
    let strong: Int
    let everyone: [EveryoneMention]
    let choice: Int
    let pick: (PersonView) -> Void
    let pickEveryone: (EveryoneMention) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(people.prefix(strong).enumerated()), id: \.element.id) { index, person in
                row(person, at: index)
            }
            ForEach(Array(everyone.enumerated()), id: \.element.text) { index, word in
                row(word, at: strong + index)
            }
            ForEach(Array(people.dropFirst(strong).enumerated()), id: \.element.id) { index, person in
                row(person, at: strong + everyone.count + index)
            }
        }
        .padding(4)
        .frame(maxWidth: 420)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
    }

    private func row(_ person: PersonView, at index: Int) -> some View {
        Button { pick(person) } label: {
            HStack(spacing: 8) {
                Avatar(person: person, size: 22)
                Text(person.name)
                Spacer()
                Circle().fill(person.online ? Color.green : Color.clear).frame(width: 8, height: 8)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(index == choice ? Color.accentColor.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func row(_ word: EveryoneMention, at index: Int) -> some View {
        Button { pickEveryone(word) } label: {
            HStack(spacing: 8) {
                Image(systemName: "megaphone")
                    .frame(width: 22, height: 22)
                    .foregroundStyle(.secondary)
                Text(word.text).fontWeight(.semibold)
                Text(word.about).foregroundStyle(.secondary).lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(index == choice ? Color.accentColor.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// The emoji whose names hold what was typed after `:`, the typed letters marked, as Slack lists them.
struct EmojiList: View {
    let found: EmojiSearch
    let choice: Int
    let pick: (EmojiChoice) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(found.choices.enumerated()), id: \.element.name) { index, item in
                Button { pick(item) } label: {
                    HStack(spacing: 8) {
                        Text(item.emoji)
                            .font(.system(size: 17))
                            .frame(width: 22, height: 22)
                        Text(name(item))
                        Spacer(minLength: 0)
                        if index == choice {
                            Text("↩")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 1)
                                .background(Color.primary.opacity(0.08), in: RoundedRectangle(cornerRadius: 4))
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(index == choice ? Color.accentColor.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 6))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .frame(maxWidth: 420)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
    }

    private func name(_ item: EmojiChoice) -> AttributedString {
        let letters = Array(item.name.utf16)
        let from = min(Int(item.at), letters.count)
        let to = min(from + Int(found.end - found.start) - 1, letters.count)
        func part(_ range: Range<Int>) -> String { String(decoding: letters[range], as: UTF16.self) }
        var typed = AttributedString(part(from..<to))
        typed.inlinePresentationIntent = .stronglyEmphasized
        typed.backgroundColor = Color.accentColor.opacity(0.22)
        return AttributedString(":" + part(0..<from)) + typed + AttributedString(part(to..<letters.count) + ":")
    }
}

struct EmojiPicker: View {
    let pick: (String) -> Void
    @State private var query = ""

    private static let all: [(String, String)] = [
        ("👍", "daumen gut ok thumbs up"), ("👎", "daumen schlecht thumbs down"), ("❤️", "herz liebe heart love"),
        ("😂", "lachen tränen laugh joy"), ("🎉", "party feiern tada"), ("👀", "augen schauen eyes look"),
        ("🙏", "bitte danke pray thanks"), ("💯", "hundert perfekt hundred"), ("🚀", "rakete schnell rocket"),
        ("✅", "erledigt fertig done check"), ("❌", "nein falsch no cross"), ("🔥", "feuer heiß fire"),
        ("😊", "lächeln froh smile"), ("😅", "puh schwitzen sweat"), ("🤔", "denken hmm think"),
        ("😮", "wow staunen surprised"), ("😢", "traurig weinen sad cry"), ("😍", "verliebt love eyes"),
        ("🙌", "hurra hände raise hands"), ("👏", "applaus klatschen clap"), ("💪", "stark muskel strong"),
        ("🤝", "einverstanden handschlag deal"), ("👋", "hallo winken wave hi"), ("✨", "glanz neu sparkles"),
        ("⭐", "stern star"), ("💡", "idee glühbirne idea"), ("📌", "pin wichtig pin"),
        ("📎", "anhang büroklammer clip"), ("📅", "kalender termin calendar"), ("⏰", "wecker zeit alarm"),
        ("☕", "kaffee pause coffee"), ("🍕", "pizza essen food"), ("🎂", "geburtstag kuchen cake birthday"),
        ("🥳", "feiern party celebrate"), ("😎", "cool sonnenbrille"), ("🤗", "umarmung hug"),
        ("🙈", "ups affe oops monkey"), ("😬", "peinlich grimace"), ("🤯", "umgehauen mind blown"),
        ("😴", "müde schlafen sleep"), ("🤒", "krank sick"), ("🏖️", "urlaub strand vacation beach"),
        ("🏠", "zuhause home"), ("💻", "laptop computer"), ("📈", "wachstum chart up"),
        ("📉", "rückgang chart down"), ("⚠️", "warnung achtung warning"), ("🐛", "bug fehler"),
        ("🔒", "sicher schloss lock"), ("💬", "nachricht reden chat"), ("📣", "ankündigung megaphone"),
        ("🎯", "ziel treffer target"), ("🏆", "gewinn pokal trophy"), ("🌟", "super stern glow"),
        ("☀️", "sonne sun"), ("🌧️", "regen rain"), ("❄️", "schnee kalt snow"),
        ("🐢", "langsam schildkröte slow"), ("⚡", "schnell blitz fast"), ("🧠", "klug gehirn brain"),
        ("👌", "ok perfekt"), ("🤞", "daumen drücken fingers crossed"), ("🫡", "jawohl salute"),
        ("🙃", "ironisch upside down"), ("🗓️", "meeting termin besprechung"), ("🚌", "unterwegs pendeln commuting bus"),
        ("🍽️", "mittag essen lunch"), ("🏡", "homeoffice remote zuhause"), ("🌴", "urlaub ferien holiday vacation"),
        ("🚆", "zug reise train travel"), ("🏢", "büro office"),
    ]

    var body: some View {
        VStack(spacing: 8) {
            TextField(L("Search emoji"), text: $query).textFieldStyle(.roundedBorder)
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(34), spacing: 2), count: 8), spacing: 2) {
                    ForEach(filtered, id: \.0) { emoji, _ in
                        EmojiCell(emoji: emoji) { pick(emoji) }
                    }
                }
            }
            .frame(height: 200)
        }
        .padding(10)
        .frame(width: 300)
    }

    private var filtered: [(String, String)] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? Self.all : Self.all.filter { $0.1.contains(q) }
    }
}

/// One emoji of the picker; under the pointer it gets the grey ground of the toolbar's quick ones.
struct EmojiCell: View {
    let emoji: String
    let pick: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: pick) {
            Text(emoji)
                .font(.system(size: 22))
                .frame(width: 34, height: 34)
                .background(hover ? Color.primary.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
    }
}
