import AppKit
import SwiftUI

/// Keys the composer answers itself before the text view does.
enum EditorKey {
    case send(newline: Bool)
    case tab, up, down, escape
}

/// The composer's way into its text view: formatting the selection, inserting at the caret, focus.
@MainActor
final class EditorHandle {
    weak var view: ComposerTextView?

    func focus() {
        DispatchQueue.main.async { [weak self] in
            guard let view = self?.view else { return }
            view.window?.makeFirstResponder(view)
        }
    }

    func apply(_ format: Format) {
        guard let view else { return }
        let selected = view.selectedRange()
        let edit = formatText(
            text: view.string,
            start: UInt32(selected.location),
            end: UInt32(selected.location + selected.length),
            format: format
        )
        view.replaceAll(with: edit.text)
        view.setSelectedRange(NSRange(location: Int(edit.start), length: Int(edit.end) - Int(edit.start)))
        view.window?.makeFirstResponder(view)
    }

    func insert(_ text: String) {
        guard let view else { return }
        view.insertText(text, replacementRange: view.selectedRange())
        view.window?.makeFirstResponder(view)
    }

    /// The emoji offered for the `:name` typed before the caret; none while a letter is still being composed.
    func emojiChoices() -> EmojiSearch? {
        guard let view, !view.hasMarkedText() else { return nil }
        let caret = view.selectedRange()
        guard caret.length == 0 else { return nil }
        return emojiSearch(text: view.string, caret: UInt32(caret.location))
    }

    func replace(start: UInt32, end: UInt32, with text: String) {
        guard let view else { return }
        view.insertText(text, replacementRange: NSRange(location: Int(start), length: Int(end) - Int(start)))
        view.window?.makeFirstResponder(view)
    }
}

/// A plain-text view that writes Markdown and shows it formatted: bold as bold, a link as its
/// label, the `**` and `_` that carry it hidden. It grows with its text, sends on Return,
/// continues lists on Shift-Return, and hands pasted or dropped files to the composer.
final class ComposerTextView: NSTextView, NSTextStorageDelegate, NSLayoutManagerDelegate {
    /// The composer's font. Never `font`, which answers with the font of the first character: once
    /// that is an emoji it is Apple Color Emoji, whose space is as wide as an emoji.
    static let textFont = NSFont.systemFont(ofSize: NSFont.systemFontSize)

    var placeholder = ""
    var onKey: ((EditorKey) -> Bool)?
    var onFormat: ((Format) -> Void)?
    var onUpload: (() -> Void)?
    var onFiles: (([URL]) -> Void)?
    var onFocus: ((Bool) -> Void)?
    var onWidth: (() -> Void)?
    private var marks: [Mark] = []
    /// The link whose address shows, because the caret is in it.
    private var revealed: NSRange?

    func replaceAll(with text: String) {
        insertText(text, replacementRange: NSRange(location: 0, length: (string as NSString).length))
    }

    override func keyDown(with event: NSEvent) {
        guard !hasMarkedText() else { return super.keyDown(with: event) }
        let mods = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        switch event.keyCode {
        case 36, 76:
            let newline = mods.contains(.shift) || mods.contains(.option)
            if onKey?(.send(newline: newline)) == true { return }
            if newline { return continueLine() }
        case 48 where mods.isEmpty:
            if onKey?(.tab) == true { return }
        case 125:
            if onKey?(.down) == true { return }
        case 126:
            if onKey?(.up) == true { return }
        case 53:
            if onKey?(.escape) == true { return }
        default:
            break
        }
        super.keyDown(with: event)
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard window?.firstResponder === self else { return super.performKeyEquivalent(with: event) }
        let mods = event.modifierFlags.intersection([.command, .shift, .option, .control])
        let key = event.charactersIgnoringModifiers?.lowercased() ?? ""
        if mods == .command, key == "o" {
            onUpload?()
            return true
        }
        guard let format = Self.format(mods: mods, key: key, code: event.keyCode) else {
            return super.performKeyEquivalent(with: event)
        }
        onFormat?(format)
        return true
    }

    /// The shortcuts of the formatting bar; list and quote go by key position (7, 8, 9), which
    /// keeps them on every keyboard layout.
    private static func format(mods: NSEvent.ModifierFlags, key: String, code: UInt16) -> Format? {
        if mods == .command {
            let plain: [String: Format] = ["b": .bold, "i": .italic]
            return plain[key]
        }
        if mods == [.command, .shift] {
            switch code {
            case 26: return .numbered
            case 28: return .bullet
            case 25: return .quote
            default:
                let shifted: [String: Format] = ["x": .strike, "u": .link, "c": .code]
                return shifted[key]
            }
        }
        if mods == [.command, .shift, .option], key == "c" { return .codeBlock }
        return nil
    }

    /// A new line that carries the list or quote of the current line on; Shift-Return on an empty
    /// item ends the list instead.
    private func continueLine() {
        let text = string as NSString
        let caret = selectedRange()
        let line = text.lineRange(for: NSRange(location: caret.location, length: 0))
        let before = text.substring(with: NSRange(location: line.location, length: caret.location - line.location))
        guard let prefix = Self.prefix(of: before) else { return insertNewlineIgnoringFieldEditor(nil) }
        if before == prefix {
            insertText("", replacementRange: NSRange(location: line.location, length: (prefix as NSString).length))
            return
        }
        insertText("\n" + Self.next(prefix), replacementRange: caret)
    }

    private static func prefix(of line: String) -> String? {
        for marker in ["- ", "• ", "* ", "> "] where line.hasPrefix(marker) { return marker }
        let digits = line.prefix { $0.isNumber }
        if !digits.isEmpty, line.dropFirst(digits.count).hasPrefix(". ") { return digits + ". " }
        return nil
    }

    private static func next(_ prefix: String) -> String {
        guard let n = Int(prefix.dropLast(2)) else { return prefix }
        return "\(n + 1). "
    }

    /// A plain-text view turns Paste off when the clipboard holds only a picture (a screenshot),
    /// so ⌘V would never reach `paste`, which makes the picture an attachment.
    override func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(paste(_:)), NSImage.canInit(with: NSPasteboard.general) { return true }
        return super.validateMenuItem(item)
    }

    override func paste(_ sender: Any?) {
        let board = NSPasteboard.general
        if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            return files(urls)
        }
        if !board.canReadObject(forClasses: [NSString.self], options: nil), let image = NSImage(pasteboard: board), let url = Self.write(image) {
            return files([url])
        }
        super.paste(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let board = sender.draggingPasteboard
        if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            files(urls)
            return true
        }
        return super.performDragOperation(sender)
    }

    private func files(_ urls: [URL]) {
        onFiles?(urls.filter { !$0.hasDirectoryPath })
    }

    /// A pasted picture becomes a PNG file, which then goes up like any other file.
    private static func write(_ image: NSImage) -> URL? {
        guard let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else {
            return nil
        }
        let format = DateFormatter()
        format.dateFormat = "yyyy-MM-dd HH.mm.ss"
        let stamp = format.string(from: Date())
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(L("Image %@", stamp) + ".png")
        return (try? png.write(to: url)) == nil ? nil : url
    }

    // MARK: Formatting shown instead of Markdown

    private static let hiddenKey = NSAttributedString.Key("OpenTeamsHidden")

    func textStorage(
        _ storage: NSTextStorage, didProcessEditing edited: NSTextStorageEditActions, range: NSRange, changeInLength delta: Int
    ) {
        // A letter still being composed (´ then e) keeps the underline the system draws under it;
        // the next edit, which ends it, draws the marks again.
        guard edited.contains(.editedCharacters), !hasMarkedText() else { return }
        marks = composerMarks(text: storage.string)
        revealed = link(at: selectedRange())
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
        let base = Self.textFont
        let size = base.pointSize
        let mono = NSFont.monospacedSystemFont(ofSize: size * 0.92, weight: .regular)
        storage.setAttributes([.font: base, .foregroundColor: NSColor.textColor], range: NSRange(location: 0, length: storage.length))
        for mark in marks {
            let range = NSRange(location: Int(mark.start), length: Int(mark.end) - Int(mark.start))
            guard NSMaxRange(range) <= storage.length else { continue }
            let attributes: [NSAttributedString.Key: Any]
            switch mark.kind {
            case .bold: attributes = [.font: NSFont.boldSystemFont(ofSize: size)]
            case .italic: attributes = [.font: NSFontManager.shared.convert(base, toHaveTrait: .italicFontMask)]
            case .strike: attributes = [.strikethroughStyle: NSUnderlineStyle.single.rawValue]
            case .code: attributes = [.font: mono, .foregroundColor: NSColor.systemPink, .backgroundColor: NSColor.quaternaryLabelColor]
            case .codeBlock: attributes = [.font: mono, .backgroundColor: NSColor.quaternaryLabelColor]
            case .link: attributes = [.foregroundColor: NSColor.linkColor, .underlineStyle: NSUnderlineStyle.single.rawValue]
            case .mention: attributes = [.foregroundColor: NSColor.controlAccentColor, .font: NSFont.systemFont(ofSize: size, weight: .semibold)]
            case .sign: attributes = [.foregroundColor: NSColor.tertiaryLabelColor]
            case .hidden: attributes = [Self.hiddenKey: true]
            case .address:
                attributes = revealed.map { NSIntersectionRange($0, range).length > 0 } == true
                    ? [.foregroundColor: NSColor.secondaryLabelColor] : [Self.hiddenKey: true]
            }
            storage.addAttributes(attributes, range: range)
        }
        // Setting the font above took away the fallback AppKit gives characters the font lacks:
        // without it an emoji has no glyph and is in the text but never drawn.
        storage.fixAttributes(in: NSRange(location: 0, length: storage.length))
    }

    /// A link's address shows while the caret is in the link, where it is typed or changed.
    func selectionMoved() {
        let now = link(at: selectedRange())
        guard now != revealed, let storage = textStorage, let layout = layoutManager else { return }
        revealed = now
        storage.beginEditing()
        style(storage)
        storage.endEditing()
        layout.invalidateGlyphs(forCharacterRange: NSRange(location: 0, length: storage.length), changeInLength: 0, actualCharacterRange: nil)
    }

    func layoutManager(
        _ layout: NSLayoutManager, shouldGenerateGlyphs glyphs: UnsafePointer<CGGlyph>,
        properties: UnsafePointer<NSLayoutManager.GlyphProperty>, characterIndexes: UnsafePointer<Int>,
        font: NSFont, forGlyphRange range: NSRange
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
        guard let storage = textStorage, at >= 0, at < storage.length else { return false }
        return storage.attribute(Self.hiddenKey, at: at, effectiveRange: nil) != nil
    }

    /// A character that only carries formatting: hidden, or a link's address shown for editing.
    private func syntax(_ at: Int) -> Bool {
        hidden(at) || marks.contains { $0.kind == .address && Int($0.start) <= at && at < Int($0.end) }
    }

    /// Where the caret goes instead of between hidden characters: an arrow key always passes a
    /// letter the person sees, and the caret never stops inside `**`.
    func caret(from old: NSRange, to new: NSRange) -> NSRange {
        guard new.length == 0, old.length == 0, new.location != old.location else { return new }
        let length = (string as NSString).length
        let back = new.location < old.location
        var at = new.location
        let typed = NSApp.currentEvent?.type == .keyDown
        let between = NSRange(location: min(old.location, at), length: abs(old.location - at))
        if typed, (between.location..<NSMaxRange(between)).allSatisfy(hidden) {
            if back {
                while at > 0 && hidden(at - 1) { at -= 1 }
                if at > 0 { at -= 1 }
            } else {
                while at < length && hidden(at) { at += 1 }
                if at < length { at += 1 }
            }
        }
        if hidden(at - 1) && hidden(at) {
            if back {
                while hidden(at - 1) { at -= 1 }
            } else {
                while hidden(at) { at += 1 }
            }
        }
        return NSRange(location: at, length: 0)
    }

    /// What Delete takes away instead of `range`: never only hidden characters (the letter next
    /// to them goes), and a run whose whole text goes takes its `**` with it.
    func deletion(for range: NSRange) -> NSRange {
        let text = string as NSString
        var range = range
        if range.length > 0, (range.location..<NSMaxRange(range)).allSatisfy(hidden) {
            let back = selectedRange().location >= NSMaxRange(range)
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

    override func becomeFirstResponder() -> Bool {
        let became = super.becomeFirstResponder()
        if became { onFocus?(true) }
        return became
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onFocus?(false) }
        return resigned
    }

    override func setFrameSize(_ newSize: NSSize) {
        let widthChanged = newSize.width != frame.width
        super.setFrameSize(newSize)
        if widthChanged { onWidth?() }
    }

    override func draw(_ dirtyRect: NSRect) {
        super.draw(dirtyRect)
        guard string.isEmpty, !hasMarkedText(), !placeholder.isEmpty else { return }
        let attributes: [NSAttributedString.Key: Any] = [
            .font: Self.textFont,
            .foregroundColor: NSColor.placeholderTextColor,
        ]
        let x = textContainerInset.width + (textContainer?.lineFragmentPadding ?? 0)
        (placeholder as NSString).draw(at: NSPoint(x: x, y: textContainerInset.height), withAttributes: attributes)
    }

    /// The height of the text, between one line and ten, rounded up to whole points so the frame
    /// never cuts the text by a fraction; `capped` when there is more, and the view scrolls.
    var fitting: (height: CGFloat, capped: Bool) {
        guard let layout = layoutManager, let container = textContainer else { return (20, false) }
        layout.ensureLayout(for: container)
        let line = layout.defaultLineHeight(for: Self.textFont)
        let used = layout.usedRect(for: container).height
        let most = line * 10
        return (ceil(min(max(used, line), most) + textContainerInset.height * 2), used > most + 0.5)
    }
}

struct ComposerEditor: NSViewRepresentable {
    @Binding var text: String
    @Binding var height: CGFloat
    @Binding var focused: Bool
    let placeholder: String
    let handle: EditorHandle
    let key: (EditorKey) -> Bool
    let upload: () -> Void
    let files: ([URL]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSScrollView {
        let storage = NSTextStorage()
        let layout = NSLayoutManager()
        storage.addLayoutManager(layout)
        let container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.widthTracksTextView = true
        layout.addTextContainer(container)

        let view = ComposerTextView(frame: .zero, textContainer: container)
        storage.delegate = view
        layout.delegate = view
        view.minSize = .zero
        view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = [.width]
        view.isRichText = false
        view.importsGraphics = false
        view.allowsUndo = true
        view.drawsBackground = false
        view.font = ComposerTextView.textFont
        view.textContainerInset = NSSize(width: 0, height: 2)
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.isContinuousSpellCheckingEnabled = true
        view.delegate = context.coordinator
        view.string = text
        handle.view = view

        // The scroller comes only once the text is longer than the composer grows (`apply`): one
        // that came and went with each line took width from the text, which wrapped again and
        // changed the height, and the composer flickered and stalled in between.
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.hasVerticalScroller = false
        scroll.autohidesScrollers = true
        scroll.documentView = view
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        context.coordinator.parent = self
        guard let view = scroll.documentView as? ComposerTextView else { return }
        handle.view = view
        if view.placeholder != placeholder {
            view.placeholder = placeholder
            view.needsDisplay = true
        }
        view.onKey = key
        view.onFormat = { [weak handle] in handle?.apply($0) }
        view.onUpload = upload
        view.onFiles = files
        view.onFocus = { focused in DispatchQueue.main.async { self.focused = focused } }
        view.onWidth = { [weak coordinator = context.coordinator] in coordinator?.measure() }
        // A letter still being composed (´ then e) is not in `text` yet; replacing the string
        // then would drop it and put the caret at the end.
        if view.string != text && !view.hasMarkedText() {
            view.string = text
            view.setSelectedRange(NSRange(location: (text as NSString).length, length: 0))
            view.needsDisplay = true
            context.coordinator.measure()
        }
    }

    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: ComposerEditor
        /// The edit under way is one typed character, after which an emoticon or shortcode may be complete.
        private var typed = false

        init(_ parent: ComposerEditor) { self.parent = parent }

        func textView(_ view: NSTextView, willChangeSelectionFromCharacterRange old: NSRange, toCharacterRange new: NSRange) -> NSRange {
            (view as? ComposerTextView)?.caret(from: old, to: new) ?? new
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            (notification.object as? ComposerTextView)?.selectionMoved()
        }

        func textView(_ view: NSTextView, shouldChangeTextIn range: NSRange, replacementString text: String?) -> Bool {
            typed = text?.count == 1
            guard text == "", let view = view as? ComposerTextView else { return true }
            let wider = view.deletion(for: range)
            guard wider != range else { return true }
            if wider.length > 0 { view.insertText("", replacementRange: wider) }
            return false
        }

        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? ComposerTextView else { return }
            if typed {
                typed = false
                swapEmoji(view)
            }
            parent.text = view.string
            view.needsDisplay = true
            // At once, so the frame and the text never disagree for a moment.
            apply(view)
        }

        /// `:tada:` and `:)` become their emoji as they are typed, as in Slack.
        private func swapEmoji(_ view: ComposerTextView) {
            let caret = view.selectedRange()
            guard caret.length == 0, !view.hasMarkedText(), let swap = emojiTyped(text: view.string, caret: UInt32(caret.location)) else { return }
            let range = NSRange(location: Int(swap.start), length: Int(swap.end) - Int(swap.start))
            view.insertText(swap.emoji, replacementRange: range)
            view.setSelectedRange(NSRange(location: caret.location - range.length + (swap.emoji as NSString).length, length: 0))
        }

        /// From layout and SwiftUI updates, where the height cannot change right away.
        func measure() {
            DispatchQueue.main.async { [weak self] in
                guard let self, let view = self.parent.handle.view else { return }
                self.apply(view)
            }
        }

        private func apply(_ view: ComposerTextView) {
            let fit = view.fitting
            if let scroll = view.enclosingScrollView {
                if scroll.hasVerticalScroller != fit.capped { scroll.hasVerticalScroller = fit.capped }
                // Grown back to the whole text: no line may stay scrolled out above.
                if !fit.capped && scroll.contentView.bounds.origin.y != 0 {
                    scroll.contentView.scroll(to: .zero)
                    scroll.reflectScrolledClipView(scroll.contentView)
                }
            }
            if abs(fit.height - parent.height) > 0.5 { parent.height = fit.height }
        }
    }
}
