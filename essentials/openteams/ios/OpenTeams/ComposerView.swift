import AVFoundation
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Where the person writes, pinned to the keyboard: it grows with its text up to six lines,
/// suggests people after `@` (their names stay readable here and become mentions when sent)
/// and emoji after `:` and two letters of their name,
/// carries attached photos and files, and keeps an unsent draft per conversation. A hardware
/// keyboard's Return sends, Shift-Return starts a new line.
final class ComposerView: UIView, UITextViewDelegate, PHPickerViewControllerDelegate, UIDocumentPickerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    var sent: (() -> Void)?
    var edit: (() -> Void)?

    private let model: AppModel
    private let thread: Bool
    private var conv: ConversationView?
    private var draftKey: String?
    private var filming: String?

    private let background = UIVisualEffectView(effect: UIBlurEffect(style: .systemChromeMaterial))
    private let stack = UIStackView()
    private let typing = UILabel()
    private let suggestions = UIStackView()
    private let editBanner = UIStackView()
    private let strip = UIScrollView()
    private let chips = UIStackView()
    private let also = UIButton(type: .system)
    private let row = UIStackView()
    /// One rounded field around the plus, the text and the send button, as in Slack.
    private let field = UIView()
    private let attach = UIButton(type: .system)
    private let input = InputTextView.make()
    private let send = RoomyButton(type: .system)
    private let join = UIButton(type: .system)
    private var inputHeight: NSLayoutConstraint!

    private var mentions: [String: PersonView] = [:]
    private var candidates: [PersonView] = []
    /// `@channel` and `@here`, offered below the people in a channel.
    private var everyone: [EveryoneMention] = []
    /// The Slack apps' commands shown after `/`, while the first word is typed.
    private var commandsShown: [CommandView] = []
    /// The emoji offered for the `:name` before the caret, as in Slack.
    private var emojiFound: EmojiSearch?
    /// The composer's files as the engine holds them: they upload as soon as they are in.
    private var files: [AttachmentView] = []
    private var alsoInChannel = false
    /// The text's length after its last change: one more now means one character was typed.
    private var length = 0
    private var editing: MessageView?
    nonisolated(unsafe) private var drafting: NSObjectProtocol?
    private static let maxHeight: CGFloat = 132

    init(model: AppModel, thread: Bool) {
        self.model = model
        self.thread = thread
        super.init(frame: .zero)
        build()
        drafting = NotificationCenter.default.addObserver(forName: .assistantDraft, object: nil, queue: .main) { [weak self] note in
            guard let draft = note.object as? AssistantDraft else { return }
            MainActor.assumeIsolated { self?.take(draft) }
        }
    }

    deinit {
        if let drafting { NotificationCenter.default.removeObserver(drafting) }
    }

    /// A message the assistant wrote for this composer: after what the person began, for them to send.
    private func take(_ draft: AssistantDraft) {
        guard draft.thread == thread, editing == nil else { return }
        let kept = (input.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        setText(kept.isEmpty ? draft.text : kept + "\n\n" + draft.text)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private func build() {
        background.translatesAutoresizingMaskIntoConstraints = false
        addSubview(background)
        let hairline = UIView()
        hairline.backgroundColor = .separator
        hairline.translatesAutoresizingMaskIntoConstraints = false
        addSubview(hairline)

        stack.axis = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        typing.font = .preferredFont(forTextStyle: .caption1)
        typing.textColor = .secondaryLabel
        typing.isHidden = true

        suggestions.axis = .vertical
        suggestions.spacing = 2
        suggestions.isHidden = true

        let editLabel = UILabel()
        editLabel.text = L("Edit message")
        editLabel.font = .preferredFont(forTextStyle: .footnote).bold
        editLabel.textColor = .tintColor
        let cancelEdit = UIButton(type: .system)
        cancelEdit.setTitle(L("Cancel"), for: .normal)
        cancelEdit.titleLabel?.font = .preferredFont(forTextStyle: .footnote)
        cancelEdit.addAction(UIAction { [weak self] _ in self?.stopEditing() }, for: .primaryActionTriggered)
        editBanner.addArrangedSubview(editLabel)
        editBanner.addArrangedSubview(UIView())
        editBanner.addArrangedSubview(cancelEdit)
        editBanner.isHidden = true

        chips.axis = .horizontal
        chips.spacing = 8
        chips.translatesAutoresizingMaskIntoConstraints = false
        strip.addSubview(chips)
        strip.showsHorizontalScrollIndicator = false
        strip.isHidden = true
        NSLayoutConstraint.activate([
            chips.leadingAnchor.constraint(equalTo: strip.contentLayoutGuide.leadingAnchor),
            chips.trailingAnchor.constraint(equalTo: strip.contentLayoutGuide.trailingAnchor),
            chips.topAnchor.constraint(equalTo: strip.contentLayoutGuide.topAnchor),
            chips.bottomAnchor.constraint(equalTo: strip.contentLayoutGuide.bottomAnchor),
            chips.heightAnchor.constraint(equalTo: strip.frameLayoutGuide.heightAnchor),
            strip.heightAnchor.constraint(equalToConstant: 64),
        ])

        var alsoConfig = UIButton.Configuration.plain()
        alsoConfig.contentInsets = .zero
        alsoConfig.imagePadding = 6
        alsoConfig.title = L("Also send to channel")
        alsoConfig.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var a = attributes
            a.font = .preferredFont(forTextStyle: .footnote)
            return a
        }
        also.configuration = alsoConfig
        also.contentHorizontalAlignment = .leading
        also.isHidden = !thread
        also.addAction(UIAction { [weak self] _ in self?.toggleAlso() }, for: .primaryActionTriggered)
        setAlso(false)

        attach.setImage(UIImage(systemName: "plus.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 28, weight: .regular)), for: .normal)
        attach.tintColor = .secondaryLabel
        attach.showsMenuAsPrimaryAction = true
        attach.menu = UIMenu(children: [
            UIAction(title: L("Photos and videos"), image: UIImage(systemName: "photo.on.rectangle")) { [weak self] _ in self?.pickPhotos() },
            UIAction(title: L("Record voice message"), image: UIImage(systemName: "mic")) { [weak self] _ in self?.record(video: false) },
            UIAction(title: L("Record video"), image: UIImage(systemName: "video")) { [weak self] _ in self?.record(video: true) },
            UIAction(title: L("Files"), image: UIImage(systemName: "folder")) { [weak self] _ in self?.pickFiles() },
            UIAction(title: L("Mention someone"), image: UIImage(systemName: "at")) { [weak self] _ in self?.insertAt() },
        ])
        attach.accessibilityLabel = L("Attach")
        attach.setContentHuggingPriority(.required, for: .horizontal)
        attach.setContentCompressionResistancePriority(.required, for: .horizontal)

        input.delegate = self
        input.mentionNames = { [weak self] in self.map { Array($0.mentions.keys) } ?? [] }
        input.font = .preferredFont(forTextStyle: .body)
        input.adjustsFontForContentSizeCategory = true
        input.backgroundColor = .clear
        input.textContainerInset = UIEdgeInsets(top: 8, left: 2, bottom: 8, right: 2)
        input.isScrollEnabled = false
        input.returnPressed = { [weak self] in self?.submit(key: true) }
        input.pastedFiles = { [weak self] files in self?.add(files) }
        input.arrowUp = { [weak self] in
            guard let self, self.input.text.isEmpty, self.editing == nil else { return false }
            self.edit?()
            return true
        }
        inputHeight = input.heightAnchor.constraint(equalToConstant: 36)
        inputHeight.isActive = true
        // Without scrolling the text view asks to be as wide as its longest line; the row's
        // buttons must not give way to that.
        input.setContentHuggingPriority(.defaultLow, for: .horizontal)
        input.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        send.setImage(UIImage(systemName: "arrow.up.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 30, weight: .semibold)), for: .normal)
        send.addAction(UIAction { [weak self] _ in self?.submit(key: false) }, for: .primaryActionTriggered)
        send.accessibilityLabel = L("Send")
        send.setContentHuggingPriority(.required, for: .horizontal)
        send.setContentCompressionResistancePriority(.required, for: .horizontal)
        send.widthAnchor.constraint(equalToConstant: 36).isActive = true
        send.heightAnchor.constraint(equalToConstant: 36).isActive = true

        row.axis = .horizontal
        row.alignment = .bottom
        row.spacing = 6
        row.addArrangedSubview(attach)
        row.addArrangedSubview(input)
        row.addArrangedSubview(send)
        row.translatesAutoresizingMaskIntoConstraints = false
        field.backgroundColor = .secondarySystemBackground
        field.layer.cornerRadius = 22
        field.layer.cornerCurve = .continuous
        field.layer.borderWidth = 0.5
        field.layer.borderColor = UIColor.separator.resolvedColor(with: traitCollection).cgColor
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: ComposerView, _: UITraitCollection) in
            view.field.layer.borderColor = UIColor.separator.resolvedColor(with: view.traitCollection).cgColor
        }
        field.addSubview(row)
        NSLayoutConstraint.activate([
            row.topAnchor.constraint(equalTo: field.topAnchor, constant: 4),
            row.bottomAnchor.constraint(equalTo: field.bottomAnchor, constant: -4),
            row.leadingAnchor.constraint(equalTo: field.leadingAnchor, constant: 6),
            row.trailingAnchor.constraint(equalTo: field.trailingAnchor, constant: -6),
        ])

        var joinConfig = UIButton.Configuration.filled()
        joinConfig.title = L("Join channel")
        joinConfig.cornerStyle = .large
        join.configuration = joinConfig
        join.isHidden = true
        join.addAction(UIAction { [weak self] _ in
            guard let self, let conv = self.conv else { return }
            Haptics.tap()
            self.model.engine.join(channel: conv.channel)
        }, for: .primaryActionTriggered)
        join.heightAnchor.constraint(equalToConstant: 44).isActive = true

        for view in [typing, suggestions, editBanner, strip, also, field, join] as [UIView] { stack.addArrangedSubview(view) }

        NSLayoutConstraint.activate([
            background.topAnchor.constraint(equalTo: topAnchor),
            background.leadingAnchor.constraint(equalTo: leadingAnchor),
            background.trailingAnchor.constraint(equalTo: trailingAnchor),
            // Reaches below the composer to the screen's edge, under the home indicator.
            background.bottomAnchor.constraint(equalTo: bottomAnchor, constant: 120),
            hairline.topAnchor.constraint(equalTo: topAnchor),
            hairline.leadingAnchor.constraint(equalTo: leadingAnchor),
            hairline.trailingAnchor.constraint(equalTo: trailingAnchor),
            hairline.heightAnchor.constraint(equalToConstant: 0.5),
            stack.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            stack.leadingAnchor.constraint(equalTo: safeAreaLayoutGuide.leadingAnchor, constant: 10),
            stack.trailingAnchor.constraint(equalTo: safeAreaLayoutGuide.trailingAnchor, constant: -10),
            stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
        ])
        updateSend()
    }

    // MARK: Conversation

    func update(conv: ConversationView) {
        let key = (thread ? "thread:\(conv.thread ?? "")" : "") + conv.channel
        let switched = key != draftKey
        if switched {
            keepDraft()
            draftKey = key
            restoreDraft()
        }
        self.conv = conv
        if thread {
            also.configuration?.title = conv.direct ? L("Also send to conversation") : L("Also send to channel")
        }
        input.placeholder = conv.placeholder
        let member = conv.member || thread
        field.isHidden = !member
        join.isHidden = member
        attach.isHidden = !member
        show(conv.attachments)
        if typing.text != conv.typing {
            typing.text = conv.typing
            UIView.animate(withDuration: 0.2) { self.typing.isHidden = conv.typing == nil }
        }
    }

    func keepDraft() {
        guard let draftKey, editing == nil else { return }
        let text = input.text ?? ""
        model.drafts[draftKey] = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : AppModel.Draft(text: text, mentions: mentions)
    }

    private func restoreDraft() {
        let draft = draftKey.flatMap { model.drafts[$0] }
        input.text = draft?.text ?? ""
        mentions = draft?.mentions ?? [:]
        textChanged(report: false)
    }

    func setText(_ text: String) {
        input.text = text
        textChanged(report: true)
        if !text.isEmpty { input.becomeFirstResponder() }
    }

    // MARK: Editing an earlier message

    func beginEditing(_ message: MessageView) {
        editing = message
        var text = ""
        mentions = [:]
        for span in message.spans {
            switch span.kind {
            case .mention, .mentionMe:
                let name = span.text.hasPrefix("@") ? String(span.text.dropFirst()) : span.text
                text += "@\(name)"
                mentions[name] = PersonView(id: span.target, name: name, initials: "", color: 0, online: false, image: nil, statusEmoji: "")
            default:
                text += markup(spans: [span])
            }
        }
        input.text = text
        editBanner.isHidden = false
        also.isHidden = true
        textChanged(report: false)
        input.becomeFirstResponder()
    }

    private func stopEditing() {
        editing = nil
        editBanner.isHidden = true
        also.isHidden = !thread
        restoreDraft()
    }

    // MARK: Text

    func textViewDidChange(_ textView: UITextView) {
        if (input.text as NSString).length == length + 1 { swapEmoji() }
        textChanged(report: true)
    }

    /// `:tada:` and `:)` become their emoji as they are typed, as in Slack.
    private func swapEmoji() {
        let caret = input.selectedRange
        guard caret.length == 0, input.markedTextRange == nil,
              let swap = emojiTyped(text: input.text ?? "", caret: UInt32(caret.location)),
              let start = input.position(from: input.beginningOfDocument, offset: Int(swap.start)),
              let end = input.position(from: input.beginningOfDocument, offset: Int(swap.end)),
              let span = input.textRange(from: start, to: end) else { return }
        input.replace(span, withText: swap.emoji)
        input.selectedRange = NSRange(location: caret.location - Int(swap.end - swap.start) + (swap.emoji as NSString).length, length: 0)
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
        input.selectionMoved()
        suggest()
    }

    func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        guard text.isEmpty else { return true }
        let wider = input.deletion(for: range)
        guard wider != range else { return true }
        if wider.length > 0, let start = input.position(from: input.beginningOfDocument, offset: wider.location),
           let end = input.position(from: start, offset: wider.length), let span = input.textRange(from: start, to: end) {
            input.replace(span, withText: "")
            textChanged(report: true)
        }
        return false
    }

    /// Formatting is picked from the selection's menu, so nobody has to know Markdown.
    func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
        let items: [(String, String, Format)] = [
            (L("Bold"), "bold", .bold),
            (L("Italic"), "italic", .italic),
            (L("Strikethrough"), "strikethrough", .strike),
            (L("Code"), "chevron.left.forwardslash.chevron.right", .code),
            (L("Link"), "link", .link),
        ]
        let format = UIMenu(title: L("Format"), image: UIImage(systemName: "textformat"), children: items.map { title, symbol, format in
            UIAction(title: title, image: UIImage(systemName: symbol)) { [weak self] _ in self?.apply(format) }
        })
        return UIMenu(children: suggestedActions + [format])
    }

    private func apply(_ format: Format) {
        let selected = input.selectedRange
        let edit = formatText(text: input.text ?? "", start: UInt32(selected.location), end: UInt32(selected.location + selected.length), format: format)
        input.text = edit.text
        input.selectedRange = NSRange(location: Int(edit.start), length: Int(edit.end) - Int(edit.start))
        textChanged(report: true)
    }

    private func textChanged(report: Bool) {
        length = (input.text as NSString).length
        if report && editing == nil { model.engine.typed(thread: thread, text: input.text ?? "") }
        input.placeholderVisible = input.text.isEmpty
        resize()
        suggest()
        updateSend()
    }

    private var lastWidth: CGFloat = 0

    override func layoutSubviews() {
        super.layoutSubviews()
        guard input.bounds.width != lastWidth else { return }
        lastWidth = input.bounds.width
        resize(animated: false)
    }

    private func resize(animated: Bool = true) {
        let width = input.bounds.width > 0 ? input.bounds.width : max(bounds.width - 100, 100)
        let fit = input.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let height = min(max(fit, 36), Self.maxHeight)
        input.isScrollEnabled = fit > Self.maxHeight
        guard inputHeight.constant != height else { return }
        inputHeight.constant = height
        guard animated else { return }
        UIView.animate(withDuration: 0.18, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.superview?.layoutIfNeeded()
        }
    }

    private var beforeCaret: String {
        guard let range = input.selectedTextRange,
              let head = input.textRange(from: input.beginningOfDocument, to: range.start),
              let text = input.text(in: head)
        else { return input.text ?? "" }
        return text
    }

    private func suggest() {
        let typed = input.text ?? ""
        let commands = typed.hasPrefix("/") && !typed.contains(where: \.isWhitespace)
            ? Array((conv?.commands ?? []).filter { $0.command.hasPrefix(typed.lowercased()) }.prefix(5))
            : []
        if commands != commandsShown {
            commandsShown = commands
            candidates = []
            everyone = []
            emojiFound = nil
            suggestions.arrangedSubviews.forEach { $0.removeFromSuperview() }
            for command in commands {
                var config = UIButton.Configuration.plain()
                config.title = command.command
                config.subtitle = [command.hint, command.app].filter { !$0.isEmpty }.joined(separator: " · ")
                config.titlePadding = 1
                config.baseForegroundColor = .label
                config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 6)
                let button = UIButton(configuration: config)
                button.contentHorizontalAlignment = .leading
                button.addAction(UIAction { [weak self] _ in
                    guard let self else { return }
                    Haptics.pick()
                    self.input.text = command.command + " "
                    self.textChanged(report: true)
                }, for: .primaryActionTriggered)
                suggestions.addArrangedSubview(button)
            }
            UIView.animate(withDuration: 0.15) {
                self.suggestions.isHidden = commands.isEmpty
                self.superview?.layoutIfNeeded()
            }
        }
        if !commands.isEmpty { return }
        if suggestEmoji() { return }
        let next: [PersonView]
        let words: [EveryoneMention]
        if let query = mentionQuery(text: beforeCaret) {
            next = Array(model.engine.mentionCandidates(query: query).prefix(5))
            words = conv.map { everyoneMentions(kind: $0.kind, query: query) } ?? []
        } else {
            next = []
            words = []
        }
        guard next != candidates || words != everyone else { return }
        candidates = next
        everyone = words
        suggestions.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for person in next {
            let button = UIButton(type: .system)
            var config = UIButton.Configuration.plain()
            config.title = person.name
            config.subtitle = person.online ? L("Active") : L("Away")
            config.image = Self.avatar(person, size: 30)
            config.imagePadding = 10
            config.titlePadding = 1
            config.baseForegroundColor = .label
            config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 4, bottom: 6, trailing: 6)
            config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
                var a = attributes
                a.font = .preferredFont(forTextStyle: .body).bold
                return a
            }
            config.subtitleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
                var a = attributes
                a.font = .preferredFont(forTextStyle: .caption1)
                a.foregroundColor = .secondaryLabel
                return a
            }
            button.configuration = config
            button.contentHorizontalAlignment = .leading
            button.addAction(UIAction { [weak self] _ in self?.pick(person) }, for: .primaryActionTriggered)
            suggestions.addArrangedSubview(button)
        }
        for word in words {
            let button = UIButton(type: .system)
            var config = UIButton.Configuration.plain()
            config.title = word.text
            config.subtitle = word.about
            config.image = UIImage(systemName: "megaphone")
            config.imagePadding = 10
            config.titlePadding = 1
            config.baseForegroundColor = .label
            config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 6)
            config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
                var a = attributes
                a.font = .preferredFont(forTextStyle: .body).bold
                return a
            }
            config.subtitleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
                var a = attributes
                a.font = .preferredFont(forTextStyle: .caption1)
                a.foregroundColor = .secondaryLabel
                return a
            }
            button.configuration = config
            button.contentHorizontalAlignment = .leading
            button.addAction(UIAction { [weak self] _ in self?.pick(word) }, for: .primaryActionTriggered)
            suggestions.addArrangedSubview(button)
        }
        UIView.animate(withDuration: 0.15) {
            self.suggestions.isHidden = next.isEmpty && words.isEmpty
            self.superview?.layoutIfNeeded()
        }
    }

    /// Offers the emoji whose names hold the `:name` typed before the caret; true while it does.
    private func suggestEmoji() -> Bool {
        let caret = input.selectedRange
        let found = caret.length == 0 && input.markedTextRange == nil
            ? emojiSearch(text: input.text ?? "", caret: UInt32(caret.location))
            : nil
        guard found != emojiFound else { return found != nil }
        emojiFound = found
        suggestions.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if found != nil {
            candidates = []
            everyone = []
        }
        let typed = found.map { Int($0.end) - Int($0.start) - 1 } ?? 0
        for choice in found?.choices ?? [] {
            suggestions.addArrangedSubview(emojiRow(choice, typed: typed))
        }
        UIView.animate(withDuration: 0.15) {
            self.suggestions.isHidden = found == nil
            self.superview?.layoutIfNeeded()
        }
        return found != nil
    }

    /// The emoji, then `:name:` with the letters typed so far in bold, as in Slack.
    private func emojiRow(_ choice: EmojiChoice, typed: Int) -> UIButton {
        let body = UIFont.preferredFont(forTextStyle: .body)
        let title = NSMutableAttributedString(string: ":\(choice.name):", attributes: [.font: body])
        let at = min(1 + Int(choice.at), title.length - 1)
        title.addAttribute(.font, value: body.bold, range: NSRange(location: at, length: max(0, min(typed, title.length - 1 - at))))
        var config = UIButton.Configuration.plain()
        config.attributedTitle = AttributedString(title)
        config.image = Self.emojiImage(choice.emoji, size: 30)
        config.imagePadding = 10
        config.baseForegroundColor = .label
        config.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 4, bottom: 6, trailing: 6)
        let button = UIButton(configuration: config)
        button.contentHorizontalAlignment = .leading
        button.accessibilityLabel = "\(choice.emoji), :\(choice.name):"
        // As tall as a person's row, whose name and presence take two lines.
        let rowHeight = ceil(body.lineHeight + 1 + UIFont.preferredFont(forTextStyle: .caption1).lineHeight + 12)
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: rowHeight).isActive = true
        button.addAction(UIAction { [weak self] _ in self?.pick(choice) }, for: .primaryActionTriggered)
        return button
    }

    /// An emoji drawn where a suggestion's picture goes.
    private static func emojiImage(_ emoji: String, size: CGFloat) -> UIImage {
        let image = UIGraphicsImageRenderer(size: CGSize(width: size + 3, height: size + 3)).image { _ in
            let text = emoji as NSString
            let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: size * 0.8)]
            let measured = text.size(withAttributes: attributes)
            text.draw(at: CGPoint(x: (size - measured.width) / 2, y: (size - measured.height) / 2), withAttributes: attributes)
        }
        return image.withRenderingMode(.alwaysOriginal)
    }

    /// Puts the emoji and a space where its `:name` was typed, as an edit undo can take back.
    private func pick(_ choice: EmojiChoice) {
        guard let found = emojiFound,
              let start = input.position(from: input.beginningOfDocument, offset: Int(found.start)),
              let end = input.position(from: input.beginningOfDocument, offset: Int(found.end)),
              let span = input.textRange(from: start, to: end) else { return }
        Haptics.pick()
        let inserted = choice.emoji + " "
        input.replace(span, withText: inserted)
        input.selectedRange = NSRange(location: Int(found.start) + (inserted as NSString).length, length: 0)
        textChanged(report: true)
    }

    /// A person's picture (or initials) with their presence, for a suggestion.
    private static func avatar(_ person: PersonView, size: CGFloat) -> UIImage {
        let rect = CGRect(x: 0, y: 0, width: size, height: size)
        let image = UIGraphicsImageRenderer(size: CGSize(width: size + 3, height: size + 3)).image { _ in
            UIGraphicsGetCurrentContext()?.saveGState()
            UIBezierPath(roundedRect: rect, cornerRadius: size * 0.28).addClip()
            if let file = person.image, let picture = UIImage(contentsOfFile: file) {
                let scale = max(size / max(picture.size.width, 1), size / max(picture.size.height, 1))
                let drawn = CGSize(width: picture.size.width * scale, height: picture.size.height * scale)
                picture.draw(in: CGRect(x: (size - drawn.width) / 2, y: (size - drawn.height) / 2, width: drawn.width, height: drawn.height))
            } else {
                let c = person.color
                UIColor(red: CGFloat((c >> 16) & 0xFF) / 255, green: CGFloat((c >> 8) & 0xFF) / 255, blue: CGFloat(c & 0xFF) / 255, alpha: 1).setFill()
                UIRectFill(rect)
                let text = person.initials as NSString
                let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: size * 0.4, weight: .semibold), .foregroundColor: UIColor.white]
                let measured = text.size(withAttributes: attributes)
                text.draw(at: CGPoint(x: (size - measured.width) / 2, y: (size - measured.height) / 2), withAttributes: attributes)
            }
            UIGraphicsGetCurrentContext()?.restoreGState()
            let dot = CGRect(x: size - 8, y: size - 8, width: 11, height: 11)
            UIColor.systemBackground.setFill()
            UIBezierPath(ovalIn: dot).fill()
            (person.online ? UIColor.systemGreen : UIColor.systemGray3).setFill()
            UIBezierPath(ovalIn: dot.insetBy(dx: 2, dy: 2)).fill()
        }
        return image.withRenderingMode(.alwaysOriginal)
    }

    private func pick(_ person: PersonView) {
        mentions[person.name] = person
        replaceQuery(with: "@\(person.name) ")
    }

    private func pick(_ word: EveryoneMention) {
        replaceQuery(with: word.text + " ")
    }

    private func replaceQuery(with inserted: String) {
        Haptics.pick()
        let before = beforeCaret
        guard let at = before.lastIndex(of: "@") else { return }
        let after = String((input.text ?? "").dropFirst(before.count))
        let head = String(before[..<at]) + inserted
        input.text = head + after
        if let position = input.position(from: input.beginningOfDocument, offset: (head as NSString).length) {
            input.selectedTextRange = input.textRange(from: position, to: position)
        }
        textChanged(report: true)
    }

    private func insertAt() {
        let text = input.text ?? ""
        input.insertText(text.isEmpty || text.hasSuffix(" ") || text.hasSuffix("\n") ? "@" : " @")
        input.becomeFirstResponder()
    }

    private var trimmed: String { (input.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    private func updateSend() {
        let refused = files.contains { $0.state == .failed }
        let ready = (!trimmed.isEmpty || (!files.isEmpty && editing == nil)) && !refused
        send.isEnabled = ready
        send.tintColor = ready ? .tintColor : .tertiaryLabel
    }

    private func marked(_ text: String) -> String {
        var out = text
        for (name, person) in mentions.sorted(by: { $0.key.count > $1.key.count }) {
            out = out.replacingOccurrences(of: "@\(name)", with: mentionText(person: person).trimmingCharacters(in: .whitespaces))
        }
        return out
    }

    private func submit(key: Bool) {
        if key, let first = emojiFound?.choices.first {
            pick(first)
            return
        }
        if key, let first = candidates.first {
            pick(first)
            return
        }
        if key, let first = everyone.first {
            pick(first)
            return
        }
        let text = marked(trimmed)
        if let editing {
            if !text.isEmpty && text != markup(spans: editing.spans) { model.engine.edit(message: editing.id, text: text) }
            stopEditing()
            return
        }
        guard !text.isEmpty || !files.isEmpty, !files.contains(where: { $0.state == .failed }) else { return }
        model.engine.sendMessage(thread: thread, text: text, alsoInChannel: alsoInChannel)
        Haptics.tap()
        input.text = ""
        mentions = [:]
        setAlso(false)
        if let draftKey { model.drafts[draftKey] = nil }
        textChanged(report: true)
        sent?()
    }

    private func toggleAlso() {
        Haptics.pick()
        setAlso(!alsoInChannel)
    }

    private func setAlso(_ on: Bool) {
        alsoInChannel = on
        guard var config = also.configuration else { return }
        config.image = UIImage(systemName: on ? "checkmark.square.fill" : "square")
        config.baseForegroundColor = on ? .tintColor : .secondaryLabel
        also.configuration = config
    }

    // MARK: Attachments

    private var presenter: UIViewController? {
        var responder: UIResponder? = self
        while let next = responder?.next {
            if let controller = next as? UIViewController { return controller }
            responder = next
        }
        return nil
    }

    private func record(video: Bool) {
        guard let key = draftKey, editing == nil else { return }
        let unavailable = L("Recording unavailable. Check device permissions and end any active call.")
        guard model.call.view == nil, !model.call.open else { model.say(unavailable); return }
        if !video {
            let voice = VoiceRecording(model: model) { [weak self] url in
                self?.attachClip(url, name: L("Voice message"), to: key)
            }
            let sheet = UIHostingController(rootView: voice)
            sheet.sheetPresentationController?.detents = [.medium(), .large()]
            presenter?.present(sheet, animated: true)
            return
        }
        guard UIImagePickerController.isSourceTypeAvailable(.camera),
              UIImagePickerController.availableMediaTypes(for: .camera)?.contains(UTType.movie.identifier) == true
        else { model.say(unavailable); return }
        Task { [weak self] in
            let camera = await AVCaptureDevice.requestAccess(for: .video)
            let microphone = camera ? await AVAudioApplication.requestRecordPermission() : false
            guard let self, draftKey == key, window != nil else { return }
            guard microphone, model.call.view == nil, !model.call.open else { model.say(unavailable); return }
            let picker = UIImagePickerController()
            picker.sourceType = .camera
            picker.mediaTypes = [UTType.movie.identifier]
            picker.cameraCaptureMode = .video
            picker.videoQuality = .typeMedium
            picker.delegate = self
            filming = key
            presenter?.present(picker, animated: true)
        }
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        filming = nil
        picker.dismiss(animated: true)
    }

    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        defer { imagePickerControllerDidCancel(picker) }
        guard let key = filming, let url = info[.mediaURL] as? URL else { return }
        attachClip(url, name: L("Video clip"), to: key)
    }

    private func attachClip(_ url: URL, name: String, to key: String) {
        guard key == draftKey, editing == nil,
              let file = Host.adopt(url, name: name + "." + url.pathExtension, demo: model.demo)
        else { model.say(L("Couldn’t save the recording. Try again.")); return }
        add([file])
    }

    private func pickPhotos() {
        var config = PHPickerConfiguration(photoLibrary: .shared())
        config.selectionLimit = 10
        config.filter = .any(of: [.images, .videos, .livePhotos])
        config.preferredAssetRepresentationMode = .compatible
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        presenter?.present(picker, animated: true)
    }

    private func pickFiles() {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
        picker.allowsMultipleSelection = true
        picker.delegate = self
        presenter?.present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        let demo = model.demo
        for result in results {
            let provider = result.itemProvider
            let type: UTType = provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) ? .movie : .image
            let suggested = provider.suggestedName
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { [weak self] url, _ in
                guard let url else { return }
                let name = suggested.map { $0 + "." + url.pathExtension } ?? url.lastPathComponent
                guard let file = Host.adopt(url, name: name, demo: demo) else { return }
                DispatchQueue.main.async { self?.add([file]) }
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        add(urls.compactMap { Host.adopt($0, demo: model.demo) })
    }

    private func add(_ new: [NewFile]) {
        guard !new.isEmpty, editing == nil else { return }
        model.engine.attachFiles(thread: thread, files: new)
        input.becomeFirstResponder()
    }

    /// Follows the engine's files: a chip per file, its state kept up to date in place.
    private func show(_ next: [AttachmentView]) {
        guard next != files else { return }
        files = next
        let chipsNow = chips.arrangedSubviews.compactMap { $0 as? AttachmentChip }
        for chip in chipsNow where !next.contains(where: { $0.id == chip.file.id }) {
            UIView.animate(withDuration: 0.2) { chip.isHidden = true } completion: { _ in chip.removeFromSuperview() }
        }
        for file in next {
            if let chip = chipsNow.first(where: { $0.file.id == file.id }) {
                chip.update(file)
            } else {
                chips.addArrangedSubview(AttachmentChip(file: file) { [weak self] chip in self?.remove(chip) })
            }
        }
        if strip.isHidden == !next.isEmpty {
            UIView.animate(withDuration: 0.2) {
                self.strip.isHidden = next.isEmpty
                self.superview?.layoutIfNeeded()
            }
        }
        updateSend()
    }

    private func remove(_ chip: AttachmentChip) {
        Haptics.pick()
        model.engine.removeAttachment(thread: thread, id: chip.file.id)
    }
}

/// A file in the composer: its picture or kind, whether it is still uploading or was refused,
/// and a button to take it out again.
final class AttachmentChip: UIView {
    private(set) var file: AttachmentView
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let shade = UIView()
    private let warning = UIImageView(image: UIImage(systemName: "exclamationmark.triangle.fill"))

    init(file: AttachmentView, remove: @escaping (AttachmentChip) -> Void) {
        self.file = file
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = .secondarySystemBackground
        layer.cornerRadius = 10
        layer.cornerCurve = .continuous
        clipsToBounds = true

        let image = UIImageView()
        image.contentMode = .scaleAspectFill
        image.translatesAutoresizingMaskIntoConstraints = false
        addSubview(image)
        if file.image {
            Images.shared.load(file.path, pixels: 192) { image.image = $0 }
        } else {
            let type = UTType(filenameExtension: (file.name as NSString).pathExtension)
            image.image = UIImage(systemName: type?.conforms(to: .movie) == true ? "film" : "doc")
            image.contentMode = .center
            image.tintColor = .secondaryLabel
        }

        shade.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        spinner.color = .white
        warning.tintColor = .systemRed
        warning.contentMode = .center
        for view in [shade, spinner, warning] as [UIView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
        }

        let close = UIButton(type: .system)
        close.setImage(UIImage(systemName: "xmark.circle.fill"), for: .normal)
        close.tintColor = .white
        close.layer.shadowOpacity = 0.4
        close.layer.shadowRadius = 2
        close.layer.shadowOffset = .zero
        close.translatesAutoresizingMaskIntoConstraints = false
        close.accessibilityLabel = L("Remove %@", file.name)
        close.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            remove(self)
        }, for: .primaryActionTriggered)
        addSubview(close)

        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: 64),
            heightAnchor.constraint(equalToConstant: 64),
            image.topAnchor.constraint(equalTo: topAnchor),
            image.bottomAnchor.constraint(equalTo: bottomAnchor),
            image.leadingAnchor.constraint(equalTo: leadingAnchor),
            image.trailingAnchor.constraint(equalTo: trailingAnchor),
            shade.topAnchor.constraint(equalTo: topAnchor),
            shade.bottomAnchor.constraint(equalTo: bottomAnchor),
            shade.leadingAnchor.constraint(equalTo: leadingAnchor),
            shade.trailingAnchor.constraint(equalTo: trailingAnchor),
            spinner.centerXAnchor.constraint(equalTo: centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: centerYAnchor),
            warning.centerXAnchor.constraint(equalTo: centerXAnchor),
            warning.centerYAnchor.constraint(equalTo: centerYAnchor),
            close.topAnchor.constraint(equalTo: topAnchor),
            close.trailingAnchor.constraint(equalTo: trailingAnchor),
            close.widthAnchor.constraint(equalToConstant: 28),
            close.heightAnchor.constraint(equalToConstant: 28),
        ])
        update(file)
    }

    func update(_ next: AttachmentView) {
        file = next
        let uploading = next.state == .uploading
        let failed = next.state == .failed
        shade.isHidden = !uploading
        if uploading { spinner.startAnimating() } else { spinner.stopAnimating() }
        warning.isHidden = !failed
        layer.borderWidth = failed ? 2 : 0
        layer.borderColor = UIColor.systemRed.cgColor
        accessibilityLabel = [next.name, uploading ? L("uploading") : nil, next.error].compactMap { $0 }.joined(separator: ", ")
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }
}

/// A button that takes touches 44 points around its middle however small it is drawn, so the
/// composer row keeps its height.
final class RoomyButton: UIButton {
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let dx = min(0, (bounds.width - 44) / 2)
        let dy = min(0, (bounds.height - 44) / 2)
        return bounds.insetBy(dx: dx, dy: dy).contains(point)
    }
}

/// The composer's text view: a placeholder, Return on a hardware keyboard, ↑ to edit the last
/// message, and pictures pasted from the clipboard become attachments. It writes Markdown and
/// shows it formatted, as the message will look: bold as bold, a link as its label, the `**`
/// and `_` that carry it hidden (the engine reads the marks as it reads a sent message).
final class InputTextView: UITextView, NSTextStorageDelegate, NSLayoutManagerDelegate {
    var returnPressed: (() -> Void)?
    var pastedFiles: (([NewFile]) -> Void)?
    var arrowUp: (() -> Bool)?
    /// The names picked after `@`, drawn as the mentions they become when sent.
    var mentionNames: () -> [String] = { [] }
    private let hint = UILabel()
    private var marks: [Mark] = []
    /// The link whose address shows, because the caret is in it.
    private var revealed: NSRange?
    private var lastSelection = NSRange(location: 0, length: 0)
    private var movingCaret = false

    /// On TextKit 1, whose layout can leave the hidden marks out; TextKit 2 cannot.
    static func make() -> InputTextView {
        let storage = NSTextStorage()
        let layout = NSLayoutManager()
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: CGSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)
        let view = InputTextView(frame: .zero, textContainer: container)
        storage.delegate = view
        layout.delegate = view
        return view
    }

    var placeholder: String {
        get { hint.text ?? "" }
        set { hint.text = newValue }
    }

    var placeholderVisible: Bool {
        get { !hint.isHidden }
        set { hint.isHidden = !newValue }
    }

    override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        hint.textColor = .placeholderText
        hint.font = .preferredFont(forTextStyle: .body)
        hint.adjustsFontForContentSizeCategory = true
        hint.translatesAutoresizingMaskIntoConstraints = false
        addSubview(hint)
        NSLayoutConstraint.activate([
            hint.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 15),
            hint.topAnchor.constraint(equalTo: topAnchor, constant: 8),
            hint.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -30),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var keyCommands: [UIKeyCommand]? {
        let send = UIKeyCommand(input: "\r", modifierFlags: [], action: #selector(sendKey))
        send.wantsPriorityOverSystemBehavior = true
        let up = UIKeyCommand(input: UIKeyCommand.inputUpArrow, modifierFlags: [], action: #selector(upKey))
        return [send, up]
    }

    @objc private func sendKey() { returnPressed?() }

    @objc private func upKey() {
        if arrowUp?() == true { return }
        if let range = selectedTextRange, let up = position(from: range.start, in: .up, offset: 1) {
            selectedTextRange = textRange(from: up, to: up)
        }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)) && UIPasteboard.general.hasImages { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
        let board = UIPasteboard.general
        guard board.hasImages, !board.hasStrings, let images = board.images else {
            super.paste(sender)
            return
        }
        let demo = Host.demo
        let files = images.enumerated().compactMap { index, image -> NewFile? in
            guard let data = image.jpegData(compressionQuality: 0.85) else { return nil }
            return Host.adopt(data: data, name: (images.count == 1 ? L("Image") : L("Image %@", String(index + 1))) + ".jpg", demo: demo)
        }
        pastedFiles?(files)
    }

    // MARK: Formatting shown instead of Markdown

    private static let hiddenKey = NSAttributedString.Key("OpenTeamsHidden")

    func textStorage(_ storage: NSTextStorage, didProcessEditing edited: NSTextStorage.EditActions, range: NSRange, changeInLength delta: Int) {
        // A letter still being composed keeps the underline the system draws under it; the next
        // edit, which ends it, draws the marks again.
        guard edited.contains(.editedCharacters), markedTextRange == nil else { return }
        marks = composerMarks(text: storage.string)
        revealed = link(at: selectedRange)
        style(storage)
    }

    /// The marks of the link that holds `selection`, from its `[` to its `)`.
    private func link(at selection: NSRange) -> NSRange? {
        for (i, mark) in marks.enumerated() where mark.kind == .address && i > 0 && marks[i - 1].kind == .link {
            let start = Int(marks[i - 1].start) - 1
            let end = Int(mark.end)
            if selection.location >= start && NSMaxRange(selection) <= end { return NSRange(location: start, length: end - start) }
        }
        return nil
    }

    private func style(_ storage: NSTextStorage) {
        // Not `font`: a text view answers that with its first letter's font, which may be bold.
        let base = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traitCollection)
        let size = base.pointSize
        let mono = UIFont.monospacedSystemFont(ofSize: size * 0.92, weight: .regular)
        let italic = base.fontDescriptor.withSymbolicTraits(.traitItalic).map { UIFont(descriptor: $0, size: size) } ?? base
        let all = NSRange(location: 0, length: storage.length)
        storage.setAttributes([.font: base, .foregroundColor: UIColor.label], range: all)
        for mark in marks {
            let range = NSRange(location: Int(mark.start), length: Int(mark.end) - Int(mark.start))
            guard NSMaxRange(range) <= storage.length else { continue }
            let attributes: [NSAttributedString.Key: Any]
            switch mark.kind {
            case .bold: attributes = [.font: UIFont.systemFont(ofSize: size, weight: .bold)]
            case .italic: attributes = [.font: italic]
            case .strike: attributes = [.strikethroughStyle: NSUnderlineStyle.single.rawValue]
            // The text's own colour on a tint, as in the sent message: red and pink mean new, error and delete.
            case .code, .codeBlock: attributes = [.font: mono, .backgroundColor: UIColor.tertiarySystemFill]
            case .link: attributes = [.foregroundColor: UIColor.tintColor, .underlineStyle: NSUnderlineStyle.single.rawValue]
            case .mention: attributes = [.foregroundColor: UIColor.tintColor, .font: UIFont.systemFont(ofSize: size, weight: .semibold)]
            case .sign: attributes = [.foregroundColor: UIColor.tertiaryLabel]
            case .hidden: attributes = [Self.hiddenKey: true]
            case .address:
                attributes = revealed.map { NSIntersectionRange($0, range).length > 0 } == true
                    ? [.foregroundColor: UIColor.secondaryLabel] : [Self.hiddenKey: true]
            }
            storage.addAttributes(attributes, range: range)
        }
        let text = storage.string as NSString
        for name in mentionNames() {
            var from = 0
            while from < text.length {
                let found = text.range(of: "@" + name, range: NSRange(location: from, length: text.length - from))
                guard found.location != NSNotFound else { break }
                storage.addAttributes([.foregroundColor: UIColor.tintColor, .font: UIFont.systemFont(ofSize: size, weight: .semibold)], range: found)
                from = NSMaxRange(found)
            }
        }
        // Setting the font above took away the fallback the system gives characters the font
        // lacks: without it an emoji has no glyph and is in the text but never drawn.
        storage.fixAttributes(in: all)
    }

    /// The caret never stops inside hidden `**`, and a link's address shows while the caret is
    /// in the link, where it is typed or changed.
    func selectionMoved() {
        guard !movingCaret else { return }
        let old = lastSelection
        var now = selectedRange
        if now.length == 0, hidden(now.location - 1), hidden(now.location) {
            var at = now.location
            if at < old.location {
                while hidden(at - 1) { at -= 1 }
            } else {
                while hidden(at) { at += 1 }
            }
            now = NSRange(location: at, length: 0)
            movingCaret = true
            selectedRange = now
            movingCaret = false
        }
        lastSelection = now
        let link = link(at: now)
        guard link != revealed else { return }
        revealed = link
        textStorage.beginEditing()
        style(textStorage)
        textStorage.endEditing()
        layoutManager.invalidateGlyphs(forCharacterRange: NSRange(location: 0, length: textStorage.length), changeInLength: 0, actualCharacterRange: nil)
    }

    func layoutManager(
        _ layout: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
        properties: UnsafePointer<NSLayoutManager.GlyphProperty>, characterIndexes: UnsafePointer<Int>,
        font: UIFont, forGlyphRange range: NSRange
    ) -> Int {
        guard let storage = layout.textStorage else { return 0 }
        var changed = [NSLayoutManager.GlyphProperty]()
        var any = false
        for i in 0..<range.length {
            var property = properties[i]
            if characterIndexes[i] < storage.length, storage.attribute(Self.hiddenKey, at: characterIndexes[i], effectiveRange: nil) != nil {
                property.insert(.null)
                any = true
            }
            changed.append(property)
        }
        guard any else { return 0 }
        layout.setGlyphs(glyphs, properties: changed, characterIndexes: characterIndexes, font: font, forGlyphRange: range)
        return range.length
    }

    private func hidden(_ at: Int) -> Bool {
        at >= 0 && at < textStorage.length && textStorage.attribute(Self.hiddenKey, at: at, effectiveRange: nil) != nil
    }

    /// A character that only carries formatting: hidden, or a link's address shown for editing.
    private func syntax(_ at: Int) -> Bool {
        hidden(at) || marks.contains { $0.kind == .address && Int($0.start) <= at && at < Int($0.end) }
    }

    /// What Delete takes away instead of `range`: never only hidden characters (the letter next
    /// to them goes), and a run whose whole text goes takes its `**` with it.
    func deletion(for range: NSRange) -> NSRange {
        let text = textStorage.string as NSString
        var range = range
        if range.length > 0, (range.location..<NSMaxRange(range)).allSatisfy(hidden) {
            let back = selectedRange.location >= NSMaxRange(range)
            var at = back ? range.location : NSMaxRange(range)
            if back {
                while hidden(at - 1) { at -= 1 }
                guard at > 0 else { return NSRange(location: range.location, length: 0) }
                range = text.rangeOfComposedCharacterSequence(at: at - 1)
            } else {
                while hidden(at) { at += 1 }
                guard at < text.length else { return NSRange(location: range.location, length: 0) }
                range = text.rangeOfComposedCharacterSequence(at: at)
            }
        }
        let content: Set<MarkKind> = [.bold, .italic, .strike, .code, .link, .mention]
        for mark in marks where content.contains(mark.kind) {
            let inner = NSRange(location: Int(mark.start), length: Int(mark.end) - Int(mark.start))
            guard inner.location >= range.location, NSMaxRange(inner) <= NSMaxRange(range) else { continue }
            var start = range.location
            var end = NSMaxRange(range)
            if start == inner.location { while syntax(start - 1) { start -= 1 } }
            if end == NSMaxRange(inner) { while syntax(end) { end += 1 } }
            range = NSRange(location: start, length: end - start)
        }
        return range
    }
}

private extension UIFont {
    var bold: UIFont {
        guard let descriptor = fontDescriptor.withSymbolicTraits(.traitBold) else { return self }
        return UIFont(descriptor: descriptor, size: 0)
    }
}

/// Emoji to react with or to write, searchable by German and English words.
struct EmojiPicker: View {
    var title = L("Reaction")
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
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 4)], spacing: 4) {
                    ForEach(filtered, id: \.0) { emoji, _ in
                        Button { pick(emoji) } label: {
                            Text(emoji).font(.system(size: 30)).frame(width: 46, height: 46)
                        }
                        .buttonStyle(Springy())
                    }
                }
                .padding(12)
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Search emoji"))
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var filtered: [(String, String)] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? Self.all : Self.all.filter { $0.1.contains(q) }
    }
}
