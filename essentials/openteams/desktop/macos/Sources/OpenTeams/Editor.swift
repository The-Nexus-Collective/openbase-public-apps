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
}

/// A plain-text view that writes Markdown: it grows with its text, sends on Return, continues
/// lists on Shift-Return, and hands pasted or dropped files to the composer.
final class ComposerTextView: NSTextView {
    var placeholder = ""
    var onKey: ((EditorKey) -> Bool)?
    var onFormat: ((Format) -> Void)?
    var onUpload: (() -> Void)?
    var onFiles: (([URL]) -> Void)?
    var onFocus: ((Bool) -> Void)?
    var onWidth: (() -> Void)?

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
            .font: font ?? NSFont.systemFont(ofSize: NSFont.systemFontSize),
            .foregroundColor: NSColor.placeholderTextColor,
        ]
        let x = textContainerInset.width + (textContainer?.lineFragmentPadding ?? 0)
        (placeholder as NSString).draw(at: NSPoint(x: x, y: textContainerInset.height), withAttributes: attributes)
    }

    /// The height of the text, between one line and ten, rounded up to whole points so the frame
    /// never cuts the text by a fraction; `capped` when there is more, and the view scrolls.
    var fitting: (height: CGFloat, capped: Bool) {
        let font = font ?? NSFont.systemFont(ofSize: NSFont.systemFontSize)
        guard let layout = layoutManager, let container = textContainer else { return (20, false) }
        layout.ensureLayout(for: container)
        let line = layout.defaultLineHeight(for: font)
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
        view.minSize = .zero
        view.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = [.width]
        view.isRichText = false
        view.importsGraphics = false
        view.allowsUndo = true
        view.drawsBackground = false
        view.font = .systemFont(ofSize: NSFont.systemFontSize)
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
        view.placeholder = placeholder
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

        init(_ parent: ComposerEditor) { self.parent = parent }

        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? ComposerTextView else { return }
            parent.text = view.string
            view.needsDisplay = true
            // At once, so the frame and the text never disagree for a moment.
            apply(view)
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
