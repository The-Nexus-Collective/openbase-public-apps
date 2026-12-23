import SwiftUI
import UIKit

/// The messages of a conversation or thread and the composer below them. A collection view
/// with a diffable data source keyed by the engine's stable message key: a message that goes
/// from pending to delivered keeps its cell, a changed message redraws only its own cell, older
/// messages arriving above keep what the person reads where it is, and the list stays on the
/// newest message while the keyboard or the composer moves it.
final class MessagesController: UIViewController, UICollectionViewDelegate, UICollectionViewDataSourcePrefetching {
    enum Item: Hashable {
        case start
        case loading
        case skeleton
        case root(String)
        case replies
        case message(String)
    }

    private let model: AppModel
    private let thread: Bool
    private var conv: ConversationView?
    private var messages: [String: MessageView] = [:]
    private var collection: UICollectionView!
    private var source: UICollectionViewDiffableDataSource<Int, Item>!
    private lazy var composer = ComposerView(model: model, thread: thread)
    private let jump = JumpButton()

    /// Follows the newest message: true while the person is at the bottom.
    private var stick = true
    private var reportedBottom: Bool?
    private var appliedScroll: UInt64?
    private var positioned = false
    private var askedOlder = false
    private var askedNewer = false
    private var unseen = 0
    private var visible = false
    private var scrollingToBottom = false
    private var growing: NSKeyValueObservation?
    /// Keeps the composer above the keyboard by the keyboard's own frame. The keyboard layout guide
    /// moves it frame by frame, also while the list drags the keyboard down, but in a controller
    /// SwiftUI hosts it sometimes stays where the keyboard was not, and the keyboard then covered
    /// the composer.
    private var keyboardLift: NSLayoutConstraint!
    private var benchmark: (link: CADisplayLink, meter: HitchMeter, start: CFTimeInterval, done: (String) -> Void)?

    init(model: AppModel, thread: Bool) {
        self.model = model
        self.thread = thread
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        var list = UICollectionLayoutListConfiguration(appearance: .plain)
        list.showsSeparators = false
        list.backgroundColor = .systemBackground
        let layout = UICollectionViewCompositionalLayout.list(using: list)
        collection = UICollectionView(frame: .zero, collectionViewLayout: layout)
        collection.translatesAutoresizingMaskIntoConstraints = false
        collection.contentInsetAdjustmentBehavior = .never
        collection.keyboardDismissMode = .interactive
        collection.alwaysBounceVertical = true
        collection.allowsSelection = false
        collection.delegate = self
        collection.prefetchDataSource = self
        // Not .enabledIncludingConstraints: the hosted SwiftUI rows touch their constraints while
        // they are measured, and UIKit ends the app when that keeps the list resizing.
        collection.selfSizingInvalidation = .enabled
        view.addSubview(collection)
        // A row is measured only once it comes into view, so the scroll to a message just added
        // below lands on its estimated height and its last lines stayed under the composer.
        growing = collection.observe(\.contentSize, options: [.old, .new]) { [weak self] _, change in
            guard change.oldValue?.height != change.newValue?.height else { return }
            MainActor.assumeIsolated { self?.followNewest(inLayout: true) }
        }

        composer.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(composer)
        jump.translatesAutoresizingMaskIntoConstraints = false
        jump.alpha = 0
        jump.addAction(UIAction { [weak self] _ in self?.jumpToNewest() }, for: .primaryActionTriggered)
        view.addSubview(jump)

        let followKeyboard = composer.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
        followKeyboard.priority = .required - 1
        keyboardLift = composer.bottomAnchor.constraint(lessThanOrEqualTo: view.bottomAnchor)
        NSLayoutConstraint.activate([
            // Inside the safe area, so no row ever has a safe-area inset: a row measured against
            // the inset of where it stands changes height as it moves, and UIKit ends the app for
            // the layout loop. The composer's blur reaches over the strip below.
            collection.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            collection.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            collection.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            collection.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            composer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            composer.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            followKeyboard,
            keyboardLift,
            // The trailing corner, where lines end; centred it sat on the text being read.
            jump.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -14),
            jump.bottomAnchor.constraint(equalTo: composer.topAnchor, constant: -12),
            jump.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            jump.widthAnchor.constraint(greaterThanOrEqualToConstant: 44),
        ])
        composer.sent = { [weak self] in self?.followAfterSending() }
        composer.edit = { [weak self] in self?.editLast() }
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillHide(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)

        let cell = UICollectionView.CellRegistration<UICollectionViewCell, Item> { [unowned self] cell, _, item in
            cell.contentConfiguration = content(item)
            cell.backgroundConfiguration = .clear()
        }
        source = UICollectionViewDiffableDataSource(collectionView: collection) { view, index, item in
            view.dequeueConfiguredReusableCell(using: cell, for: index, item: item)
        }
        if let conv { render(conv, previous: nil) }

        NotificationCenter.default.addObserver(forName: .tourScroll, object: nil, queue: .main) { [weak self] note in
            MainActor.assumeIsolated {
                guard let self, !self.thread, let done = note.object as? (String) -> Void else { return }
                self.runBenchmark(done)
            }
        }
        NotificationCenter.default.addObserver(forName: .tourCompose, object: nil, queue: .main) { [weak self] note in
            MainActor.assumeIsolated {
                guard let self, !self.thread else { return }
                self.composer.setText(note.object as? String ?? "")
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        visible = true
        reportBottom(force: true)
        Metrics.firstFrame()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        visible = false
        composer.keepDraft()
        model.engine.setAtBottom(thread: thread, atBottom: false)
        reportedBottom = false
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let bottom = max(collection.frame.maxY - composer.frame.minY, 0)
        let insets = UIEdgeInsets(top: 0, left: 0, bottom: bottom, right: 0)
        if collection.contentInset != insets {
            collection.contentInset = insets
            collection.verticalScrollIndicatorInsets = insets
        }
        guard collection.bounds.height > 0, conv != nil else { return }
        if !positioned {
            positioned = true
            scrollToBottom(animated: false)
            applyScrollTarget()
        } else {
            followNewest()
        }
    }

    // MARK: Updates

    func apply(_ new: ConversationView) {
        guard new != conv else { return }
        let previous = conv
        conv = new
        composer.update(conv: new)
        guard isViewLoaded else { return }
        render(new, previous: previous)
    }

    private func render(_ new: ConversationView, previous: ConversationView?) {
        if let previous, previous.channel != new.channel || previous.thread != new.thread {
            positioned = false
            stick = true
            unseen = 0
            source.apply(NSDiffableDataSourceSnapshot<Int, Item>(), animatingDifferences: false)
            view.setNeedsLayout()
        }
        let old = messages
        var fresh: [String: MessageView] = [:]
        fresh.reserveCapacity(new.messages.count + 1)
        for m in new.messages { fresh[m.key] = m }
        if let root = new.root { fresh[root.key] = root }
        messages = fresh

        var items: [Item] = []
        if thread {
            if let root = new.root {
                items.append(.root(root.key))
                items.append(.replies)
            }
        } else if !new.hasOlder && new.fresh {
            items.append(.start)
        }
        if new.loadingOlder { items.append(.loading) }
        if new.messages.isEmpty && !new.fresh { items.append(.skeleton) }
        items.append(contentsOf: new.messages.map { .message($0.key) })

        let before = source.snapshot()
        let had = Set(before.itemIdentifiers)
        var snapshot = NSDiffableDataSourceSnapshot<Int, Item>()
        snapshot.appendSections([0])
        snapshot.appendItems(items)
        let changed = items.filter { item in
            guard had.contains(item) else { return false }
            switch item {
            case .message(let key), .root(let key): return old[key] != fresh[key]
            case .start, .replies: return previous?.title != new.title || previous?.topic != new.topic || previous?.root?.replies != new.root?.replies
            case .loading, .skeleton: return false
            }
        }
        if !changed.isEmpty { snapshot.reconfigureItems(changed) }

        let lastBefore = before.itemIdentifiers.last
        let firstMessageBefore = previous?.messages.first?.key
        let grewAtBottom = items.last != lastBefore && lastBefore.map { items.contains($0) } == true
        let grewAtTop = firstMessageBefore != nil && new.messages.first?.key != firstMessageBefore
            && new.messages.contains { $0.key == firstMessageBefore }
        if grewAtBottom && !stick {
            let added = new.messages.reversed().prefix { m in Item.message(m.key) != lastBefore }.filter { !$0.mine }.count
            unseen += added
        }
        if new.loadingOlder == false { askedOlder = false }
        if new.loadingNewer == false { askedNewer = false }

        if grewAtTop && !stick {
            let anchor = visibleAnchor()
            source.apply(snapshot, animatingDifferences: false)
            restore(anchor)
        } else {
            let animate = positioned && grewAtBottom && stick && !UIAccessibility.isReduceMotionEnabled
            source.apply(snapshot, animatingDifferences: animate)
            if stick && positioned { scrollToBottom(animated: animate) }
        }
        applyScrollTarget()
        updateJump()
    }

    private func content(_ item: Item) -> UIContentConfiguration {
        switch item {
        case .message(let key), .root(let key):
            guard let message = messages[key] else { return UIListContentConfiguration.cell() }
            return hosted { MessageRow(message: message, thread: thread).environment(model) }.minSize(height: 0)
        case .start:
            guard let conv else { return UIListContentConfiguration.cell() }
            return hosted { ConversationStart(conv: conv) }
        case .replies:
            return hosted { ThreadDivider(count: Int(conv?.root?.replies ?? 0)) }
        case .loading:
            return hosted { ProgressView().frame(maxWidth: .infinity).padding(.vertical, 12) }
        case .skeleton:
            return hosted { SkeletonRows() }
        }
    }

    /// A row drawn by SwiftUI. It ignores the keyboard's safe area for the same reason the list
    /// stays inside the container's: a row padded by it grew each time it was measured, until
    /// UIKit ended the app for the layout loop.
    private func hosted<Content: View>(@ViewBuilder _ content: () -> Content) -> UIHostingConfiguration<some View, EmptyView> {
        UIHostingConfiguration { content().ignoresSafeArea() }.margins(.all, 0)
    }

    // MARK: Position

    private var distanceFromBottom: CGFloat {
        collection.contentSize.height + collection.contentInset.bottom - (collection.contentOffset.y + collection.bounds.height)
    }

    private func scrollToBottom(animated: Bool, inLayout: Bool = false) {
        let count = collection.numberOfItems(inSection: 0)
        guard count > 0 else { return }
        // While the list lays itself out, a forced layout from here nests a second pass in it.
        if !inLayout { collection.layoutIfNeeded() }
        let y = max(-collection.contentInset.top, collection.contentSize.height + collection.contentInset.bottom - collection.bounds.height)
        guard collection.contentOffset.y != y else { return }
        scrollingToBottom = animated
        collection.setContentOffset(CGPoint(x: 0, y: y), animated: animated)
    }

    /// Back onto the newest message after the list or the space for it changed size, unless the
    /// person is moving it. A scroll already on its way keeps going, to the new end.
    private func followNewest(inLayout: Bool = false) {
        guard positioned, stick, !collection.isTracking, !collection.isDecelerating, benchmark == nil else { return }
        scrollToBottom(animated: scrollingToBottom, inLayout: inLayout)
    }

    private func visibleAnchor() -> (Item, CGFloat)? {
        let top = collection.contentOffset.y + collection.contentInset.top
        let paths = collection.indexPathsForVisibleItems.sorted()
        for path in paths {
            guard let attributes = collection.layoutAttributesForItem(at: path), attributes.frame.maxY > top,
                  let item = source.itemIdentifier(for: path), case .message = item else { continue }
            return (item, attributes.frame.minY - collection.contentOffset.y)
        }
        return nil
    }

    private func restore(_ anchor: (Item, CGFloat)?) {
        guard let anchor, let path = source.indexPath(for: anchor.0) else { return }
        collection.layoutIfNeeded()
        guard let attributes = collection.layoutAttributesForItem(at: path) else { return }
        collection.contentOffset.y = attributes.frame.minY - anchor.1
    }

    private func applyScrollTarget() {
        guard let conv, positioned, conv.scroll.serial != appliedScroll else { return }
        appliedScroll = conv.scroll.serial
        if let id = conv.scroll.message, let target = conv.messages.first(where: { $0.id == id }) ?? conv.root.flatMap({ $0.id == id ? $0 : nil }) {
            let item: Item = conv.root?.key == target.key ? .root(target.key) : .message(target.key)
            guard let path = source.indexPath(for: item) else { return }
            stick = false
            collection.layoutIfNeeded()
            collection.scrollToItem(at: path, at: .centeredVertically, animated: positioned && visible)
        } else {
            stick = true
            scrollToBottom(animated: false)
        }
        updateJump()
    }

    private func jumpToNewest() {
        Haptics.tap()
        guard let conv else { return }
        if conv.hasNewer { model.engine.showNewest(thread: thread) }
        stick = true
        unseen = 0
        scrollToBottom(animated: true)
        updateJump()
    }

    private func followAfterSending() {
        stick = true
        unseen = 0
        scrollToBottom(animated: true)
        updateJump()
    }

    private func editLast() {
        guard let conv, let id = conv.lastMine, let last = conv.messages.last(where: { $0.id == id }) else { return }
        composer.beginEditing(last)
    }

    private func updateJump() {
        let show = (!stick && distanceFromBottom > 240) || conv?.hasNewer == true
        jump.set(unseen: unseen)
        UIView.animate(withDuration: 0.22, delay: 0, usingSpringWithDamping: 0.85, initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.jump.alpha = show ? 1 : 0
            self.jump.transform = show || UIAccessibility.isReduceMotionEnabled ? .identity : CGAffineTransform(translationX: 0, y: 16)
        }
    }

    private func reportBottom(force: Bool = false) {
        guard visible else { return }
        let atBottom = distanceFromBottom < 40 && conv?.hasNewer != true
        if force || atBottom != reportedBottom {
            reportedBottom = atBottom
            model.engine.setAtBottom(thread: thread, atBottom: atBottom)
        }
    }

    // MARK: Keyboard

    @objc private func keyboardWillChange(_ note: Notification) {
        guard let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, let screen = view.window?.screen else { return }
        let frame = view.convert(end, from: screen.coordinateSpace)
        // A keyboard that is not docked to the bottom (iPad, floating) covers no composer.
        let docked = frame.maxY >= view.bounds.maxY - 1
        lift(by: docked ? max(view.bounds.maxY - frame.minY, 0) : 0, along: note)
    }

    @objc private func keyboardWillHide(_ note: Notification) {
        lift(by: 0, along: note)
    }

    private func lift(by height: CGFloat, along note: Notification) {
        guard keyboardLift.constant != -height else { return }
        keyboardLift.constant = -height
        guard isViewLoaded, view.window != nil else { return }
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState]) {
            self.view.layoutIfNeeded()
        }
    }

    // MARK: UIScrollViewDelegate

    /// The list drags the keyboard down with the finger: the layout guide follows it, the keyboard's
    /// frame comes only at the end. So the lift lets go while the guide stands where the keyboard
    /// is, and holds the composer up while it does not.
    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        guard keyboardLift.constant < 0 else { return }
        let guideTop = view.keyboardLayoutGuide.layoutFrame.minY
        if abs(guideTop - (view.bounds.maxY + keyboardLift.constant)) < 2 { keyboardLift.constant = 0 }
    }

    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        scrollingToBottom = false
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard let conv, positioned else { return }
        if scrollView.contentOffset.y + scrollView.contentInset.top < 900, conv.hasOlder, !conv.loadingOlder, !askedOlder {
            askedOlder = true
            model.engine.loadOlder(thread: thread)
        }
        if distanceFromBottom < 900, conv.hasNewer, !conv.loadingNewer, !askedNewer {
            askedNewer = true
            model.engine.loadNewer(thread: thread)
        }
        if scrollView.isTracking || scrollView.isDecelerating {
            stick = distanceFromBottom < 40 && !conv.hasNewer
            if stick { unseen = 0 }
        }
        reportBottom()
        updateJump()
    }

    // MARK: Prefetching

    func collectionView(_ collectionView: UICollectionView, prefetchItemsAt indexPaths: [IndexPath]) {
        let pixels = Int(280 * traitCollection.displayScale)
        let avatar = Int(36 * traitCollection.displayScale)
        for path in indexPaths {
            guard let item = source.itemIdentifier(for: path) else { continue }
            switch item {
            case .message(let key), .root(let key):
                guard let m = messages[key] else { continue }
                if let image = m.author.image { Images.shared.prefetch(image, pixels: avatar) }
                for file in m.files where file.image {
                    if let preview = file.preview { Images.shared.prefetch(preview, pixels: pixels) }
                }
            default: continue
            }
        }
    }

    // MARK: Context menu

    func collectionView(_ collectionView: UICollectionView, contextMenuConfigurationForItemsAt indexPaths: [IndexPath], point: CGPoint) -> UIContextMenuConfiguration? {
        guard !model.pressingReaction, let path = indexPaths.first, let item = source.itemIdentifier(for: path) else { return nil }
        let key: String
        switch item {
        case .message(let k), .root(let k): key = k
        default: return nil
        }
        guard let message = messages[key], !message.deleted, !message.pending else { return nil }
        return UIContextMenuConfiguration(identifier: key as NSString, previewProvider: nil) { [weak self] _ in
            self?.menu(for: message)
        }
    }

    private func menu(for message: MessageView) -> UIMenu {
        let engine = model.engine
        // A small-element row holds four; a fifth and sixth would fall into rows of their own.
        let reactions = quickReactions().prefix(4).map { emoji in
            UIAction(title: emoji) { _ in
                Haptics.pick()
                engine.react(message: message.id, emoji: emoji)
            }
        }
        let react = UIMenu(options: .displayInline, preferredElementSize: .small, children: Array(reactions))
        let more = UIMenu(options: .displayInline, children: [
            UIAction(title: L("More"), image: UIImage(systemName: "face.smiling")) { [weak self] _ in self?.pickEmoji(for: message) },
        ])

        var actions: [UIMenuElement] = []
        if !thread {
            actions.append(UIAction(title: L("Reply in thread"), image: UIImage(systemName: "bubble.left.and.bubble.right")) { _ in
                engine.openThread(message: message.id)
            })
        }
        if !thread && model.assistant.available && !message.notice {
            actions.append(UIAction(title: L("Ask %@ about it", model.assistant.name), image: UIImage(systemName: "sparkle")) { _ in
                engine.askAssistantAbout(message: message.id)
            })
        }
        actions.append(UIAction(title: L("Copy text"), image: UIImage(systemName: "doc.on.doc")) { _ in
            UIPasteboard.general.string = message.plain
        })
        actions.append(UIAction(title: message.saved ? L("Remove from saved") : L("Save for later"), image: UIImage(systemName: message.saved ? "bookmark.slash" : "bookmark")) { _ in
            engine.save(message: message.id, saved: !message.saved)
        })
        actions.append(UIAction(title: message.pinned ? L("Unpin") : L("Pin"), image: UIImage(systemName: message.pinned ? "pin.slash" : "pin")) { _ in
            engine.pin(message: message.id, pinned: !message.pinned)
        })
        var own: [UIMenuElement] = []
        if message.mine && !message.notice {
            own.append(UIAction(title: L("Edit"), image: UIImage(systemName: "pencil")) { [weak self] _ in
                self?.composer.beginEditing(message)
            })
            own.append(UIAction(title: L("Delete"), image: UIImage(systemName: "trash"), attributes: .destructive) { [weak self] _ in
                self?.confirmDelete(message)
            })
        }
        if !message.mine && !message.notice && message.bot == nil {
            own.append(UIAction(title: L("Report"), image: UIImage(systemName: "flag"), attributes: .destructive) { [weak self] _ in
                self?.report(message)
            })
        }
        return UIMenu(children: [react, more, UIMenu(options: .displayInline, children: actions), UIMenu(options: .displayInline, children: own)])
    }

    private func pickEmoji(for message: MessageView) {
        let engine = model.engine
        let picker = UIHostingController(rootView: EmojiPicker { [weak self] emoji in
            engine.react(message: message.id, emoji: emoji)
            self?.dismiss(animated: true)
        })
        if let sheet = picker.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        present(picker, animated: true)
    }

    private func confirmDelete(_ message: MessageView) {
        let alert = UIAlertController(title: L("Delete message?"), message: L("This cannot be undone."), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: L("Cancel"), style: .cancel))
        alert.addAction(UIAlertAction(title: L("Delete"), style: .destructive) { [model = self.model] _ in
            model.engine.delete(message: message.id)
        })
        present(alert, animated: true)
    }

    private func report(_ message: MessageView) {
        let alert = UIAlertController(title: L("Report message?"), message: L("Your workspace's admins see the message, who wrote it and your reason. The person who wrote it is not told."), preferredStyle: .alert)
        alert.addTextField { $0.placeholder = L("Reason (optional)") }
        alert.addAction(UIAlertAction(title: L("Cancel"), style: .cancel))
        alert.addAction(UIAlertAction(title: L("Report"), style: .destructive) { [model = self.model, weak alert] _ in
            model.engine.report(message: message.id, reason: alert?.textFields?.first?.text ?? "")
        })
        present(alert, animated: true)
    }

    // MARK: Tour

    /// Scrolls through the whole list and back by itself while counting late frames.
    private func runBenchmark(_ done: @escaping (String) -> Void) {
        let meter = HitchMeter()
        let link = CADisplayLink(target: self, selector: #selector(stepBenchmark(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        benchmark = (link, meter, CACurrentMediaTime(), done)
        meter.start()
        link.add(to: .main, forMode: .common)
    }

    @objc private func stepBenchmark(_ link: CADisplayLink) {
        guard let run = benchmark else { return }
        let t = CACurrentMediaTime() - run.start
        let duration = 4.0
        let top = -collection.contentInset.top
        let bottom = max(top, collection.contentSize.height + collection.contentInset.bottom - collection.bounds.height)
        if t >= duration {
            link.invalidate()
            benchmark = nil
            collection.contentOffset.y = bottom
            run.done(run.meter.stop())
            return
        }
        let phase = t / duration
        let along = phase < 0.5 ? phase * 2 : (1 - phase) * 2
        let eased = 0.5 - cos(along * .pi) / 2
        collection.contentOffset.y = bottom - (bottom - top) * eased
    }
}

/// Back to the newest messages; it says how many arrived while the person read further up.
final class JumpButton: UIButton {
    override init(frame: CGRect) {
        super.init(frame: frame)
        var config = UIButton.Configuration.filled()
        config.cornerStyle = .capsule
        config.image = UIImage(systemName: "arrow.down", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold))
        config.imagePadding = 6
        config.baseBackgroundColor = .secondarySystemBackground
        config.baseForegroundColor = .label
        config.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12)
        configuration = config
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.16
        layer.shadowRadius = 8
        layer.shadowOffset = CGSize(width: 0, height: 3)
        accessibilityLabel = L("Jump to the newest messages")
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    func set(unseen: Int) {
        guard var config = configuration else { return }
        let title = unseen == 0 ? nil : L(count: Int(unseen), "%@ new messages")
        guard config.title != title else { return }
        config.title = title
        config.baseBackgroundColor = unseen > 0 ? .tintColor : .secondarySystemBackground
        config.baseForegroundColor = unseen > 0 ? .white : .label
        configuration = config
    }
}

extension Notification.Name {
    static let tourScroll = Notification.Name("OpenTeamsTourScroll")
    static let tourCompose = Notification.Name("OpenTeamsTourCompose")
}
