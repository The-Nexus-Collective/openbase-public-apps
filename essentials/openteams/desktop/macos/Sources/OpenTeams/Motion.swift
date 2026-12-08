import AppKit
import SwiftUI

/// Movement of the interface. With "reduce motion" in the system settings, whatever would
/// move, scale or bounce only fades.
enum Motion {
    static var reduced: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    static var rise: AnyTransition {
        reduced ? .opacity : .asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity)
    }

    static func pop(_ scale: CGFloat = 0.96, anchor: UnitPoint = .center) -> AnyTransition {
        reduced ? .opacity : .scale(scale: scale, anchor: anchor).combined(with: .opacity)
    }

    static func spring(response: Double = 0.3, damping: Double = 0.7) -> Animation {
        reduced ? .easeOut(duration: 0.15) : .spring(response: response, dampingFraction: damping)
    }

    /// A change shown at once, without the animations the system would add on its own. The
    /// column at the right (profile, thread, assistant) opens and closes so: sliding, it narrows the
    /// conversation only at its end, and every message re-wrapping then reads as them jumping.
    static func instantly(_ change: () -> Void) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction, change)
    }
}

/// Grey lines where messages will be, while a conversation loads for the first time.
struct SkeletonRows: View {
    private static let lines: [(CGFloat, CGFloat, Bool)] = [
        (96, 380, true), (120, 260, false), (84, 420, false), (140, 300, true), (104, 340, false), (112, 210, false), (76, 360, true),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            ForEach(Array(Self.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .top, spacing: 10) {
                    RoundedRectangle(cornerRadius: 10, style: .continuous).frame(width: 36, height: 36)
                    VStack(alignment: .leading, spacing: 8) {
                        Capsule().frame(width: line.0, height: 10)
                        Capsule().frame(width: line.1, height: 10)
                        if line.2 { Capsule().frame(width: line.1 * 0.6, height: 10) }
                    }
                    .padding(.top, 2)
                }
            }
        }
        .foregroundStyle(.quaternary)
        .padding(.horizontal, 16)
        .padding(.vertical, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(Breathing())
        .accessibilityLabel(L("Loading"))
    }
}

struct Breathing: ViewModifier {
    func body(content: Content) -> some View {
        if Motion.reduced {
            content
        } else {
            TimelineView(.animation) { context in
                let t = context.date.timeIntervalSinceReferenceDate
                content.opacity(0.6 + 0.4 * cos(t * 2 * .pi / 1.6))
            }
        }
    }
}

/// Whether the list should follow its newest message. On macOS 15 the place of the list decides
/// it: it stops as soon as the person scrolls away from the bottom, and starts again where the list
/// comes to rest at the bottom. Rows that grow below (an image arrives) do not count as leaving it,
/// and the person's scrolling toward the bottom is not taken over before they let go. Before macOS
/// 15 the bottom marker going in and out of view decides it.
struct FollowsPerson: ViewModifier {
    let follow: (Bool) -> Void
    @State private var scrolling = false

    static var available: Bool {
        if #available(macOS 15, *) { return true }
        return false
    }

    func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content
                .onScrollPhaseChange { old, new, context in
                    scrolling = Self.person(new)
                    if new == .idle && Self.person(old) { follow(Self.atBottom(context.geometry)) }
                }
                // While the person scrolls, leaving the bottom counts at once and arriving there
                // when they let go. Otherwise only arriving counts: the last step of a scroll that
                // lands after it settled, a jump there, rows that shrank, a list shorter than the view.
                .onScrollGeometryChange(for: Bool.self, of: Self.atBottom) { _, now in
                    if now != scrolling { follow(now) }
                }
        } else {
            content
        }
    }

    @available(macOS 15, *)
    private static func person(_ phase: ScrollPhase) -> Bool {
        phase == .interacting || phase == .decelerating || phase == .tracking
    }

    /// By what is in view, which takes in the bar over the top of the list: the offset and the
    /// container leave it out and put the bottom that far away.
    @available(macOS 15, *)
    private static func atBottom(_ g: ScrollGeometry) -> Bool {
        g.contentSize.height - g.visibleRect.maxY < 40
    }
}

/// While the list follows its newest message, rows that settle or arrive keep the bottom in place
/// as they come, instead of pushing it out of view until the next scroll brings it back (macOS 15).
struct KeepsBottom: ViewModifier {
    let on: Bool

    func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.defaultScrollAnchor(on ? .bottom : nil, for: .sizeChanges)
        } else {
            content
        }
    }
}

/// The window title stays (Mission Control, the Window menu) but the toolbar draws its own.
struct HidesToolbarTitle: ViewModifier {
    func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.toolbar(removing: .title)
        } else {
            content
        }
    }
}

/// A bar over the top of a message list, part of the title bar above it: the same ground, no line.
/// Messages scroll on under it and fade out at its edge, so the edge shows only while there is
/// something under it.
struct TopBar<Bar: View>: ViewModifier {
    @ViewBuilder let bar: () -> Bar

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .top, spacing: 0) {
            bar()
                .background(.page)
                .overlay(alignment: .bottom) {
                    LinearGradient(colors: [.page, .page.opacity(0)], startPoint: .top, endPoint: .bottom)
                        .frame(height: 16)
                        .offset(y: 16)
                        .allowsHitTesting(false)
                }
        }
    }
}
