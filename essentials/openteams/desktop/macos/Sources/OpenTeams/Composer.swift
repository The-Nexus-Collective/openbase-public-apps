import SwiftUI

/// Where the person writes. Return sends, Shift-Return starts a new line; `@` suggests people,
/// whose names stay readable here and become mentions when the message is sent.
struct Composer: View {
    @Environment(AppModel.self) private var model
    let thread: Bool
    let placeholder: String
    let channel: String
    let typing: String?
    /// The person's newest message here, which ↑ in the empty composer edits.
    let lastMine: String?
    @State private var text = ""
    @State private var alsoInChannel = false
    @State private var mentions: [String: PersonView] = [:]
    @State private var candidates: [PersonView] = []
    @State private var choice = 0
    @State private var picking = false
    @FocusState private var focused: Bool
    /// A kept draft fades in when its conversation opens again.
    @State private var shown = 1.0

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !candidates.isEmpty {
                MentionList(people: candidates, choice: choice) { pick($0) }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            VStack(alignment: .leading, spacing: 6) {
                TextField(placeholder, text: $text, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.body)
                    .lineLimit(1...10)
                    .focused($focused)
                    .onKeyPress(.return, phases: .down) { press in
                        if !candidates.isEmpty { pick(candidates[min(choice, candidates.count - 1)]); return .handled }
                        if press.modifiers.contains(.shift) || press.modifiers.contains(.option) { text += "\n"; return .handled }
                        send()
                        return .handled
                    }
                    .onKeyPress(.tab) {
                        guard !candidates.isEmpty else { return .ignored }
                        pick(candidates[min(choice, candidates.count - 1)])
                        return .handled
                    }
                    .onKeyPress(.downArrow) {
                        guard !candidates.isEmpty else { return .ignored }
                        choice = (choice + 1) % candidates.count
                        return .handled
                    }
                    .onKeyPress(.upArrow) {
                        if candidates.isEmpty, text.isEmpty, let lastMine {
                            model.editing = lastMine
                            return .handled
                        }
                        guard !candidates.isEmpty else { return .ignored }
                        choice = (choice + candidates.count - 1) % candidates.count
                        return .handled
                    }
                    .onKeyPress(.escape) {
                        guard !candidates.isEmpty else { return .ignored }
                        candidates = []
                        return .handled
                    }
                    .onChange(of: text) { _, new in changed(new) }
                    .opacity(shown)
                HStack(spacing: 10) {
                    ComposerButton(symbol: "at", help: "Person erwähnen (@)") {
                        text += text.isEmpty || text.hasSuffix(" ") || text.hasSuffix("\n") ? "@" : " @"
                        focused = true
                    }
                    ComposerButton(symbol: "face.smiling", help: "Emoji") { picking = true }
                        .popover(isPresented: $picking, arrowEdge: .top) {
                            EmojiPicker { emoji in
                                text += emoji
                                picking = false
                                focused = true
                            }
                        }
                    if thread {
                        Toggle("Auch im Kanal", isOn: $alsoInChannel)
                            .toggleStyle(.checkbox)
                            .font(.caption)
                            .fixedSize()
                            .help("Die Antwort erscheint auch im Kanal")
                    }
                    Spacer()
                    Button(action: send) {
                        Image(systemName: "paperplane.fill")
                            .foregroundStyle(trimmed.isEmpty ? Color.secondary : Color.white)
                            .frame(width: 30, height: 26)
                            .background(trimmed.isEmpty ? Color.clear : Color.accentColor, in: RoundedRectangle(cornerRadius: 6))
                    }
                    .buttonStyle(.plain)
                    .disabled(trimmed.isEmpty)
                    .help("Senden (↩)")
                    .animation(.snappy(duration: 0.15), value: trimmed.isEmpty)
                }
            }
            .padding(10)
            .background(.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(focused ? Color.accentColor.opacity(0.7) : Color.secondary.opacity(0.35), lineWidth: focused ? 1.5 : 1)
            )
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
        .animation(.snappy(duration: 0.15), value: candidates)
        .onAppear {
            restore(channel)
            focused = true
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourCompose)) { note in
            guard !thread else { return }
            text = note.object as? String ?? ""
            focused = true
        }
        .onChange(of: channel) { old, new in
            keep(old)
            restore(new)
            focused = true
            if !text.isEmpty {
                shown = 0
                withAnimation(.easeOut(duration: 0.25)) { shown = 1 }
            }
        }
        .onDisappear { keep(channel) }
    }

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func changed(_ new: String) {
        model.engine.typed(thread: thread, text: new)
        if let q = mentionQuery(text: new) {
            candidates = model.engine.mentionCandidates(query: q)
            choice = 0
        } else {
            candidates = []
        }
    }

    private func pick(_ person: PersonView) {
        if let at = text.lastIndex(of: "@") {
            text = String(text[..<at]) + "@\(person.name) "
        }
        mentions[person.name] = person
        candidates = []
    }

    private func send() {
        guard !trimmed.isEmpty else { return }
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
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(hover ? .primary : .secondary)
                .frame(width: 26, height: 24)
                .background(hover ? Color.primary.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .animation(.easeOut(duration: 0.12), value: hover)
        .help(help)
    }
}

struct MentionList: View {
    let people: [PersonView]
    let choice: Int
    let pick: (PersonView) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(people.enumerated()), id: \.element.id) { index, person in
                Button { pick(person) } label: {
                    HStack(spacing: 8) {
                        Avatar(person: person, size: 22)
                        Text(person.name)
                        Spacer()
                        Circle().fill(person.online ? Color.green : Color.clear).frame(width: 7, height: 7)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(index == choice ? Color.accentColor.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 6))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(4)
        .frame(maxWidth: 320)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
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
        ("🙃", "ironisch upside down"),
    ]

    var body: some View {
        VStack(spacing: 8) {
            TextField("Emoji suchen", text: $query).textFieldStyle(.roundedBorder)
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(34), spacing: 2), count: 8), spacing: 2) {
                    ForEach(filtered, id: \.0) { emoji, _ in
                        Button { pick(emoji) } label: {
                            Text(emoji).font(.system(size: 22)).frame(width: 34, height: 34)
                        }
                        .buttonStyle(.plain)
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
