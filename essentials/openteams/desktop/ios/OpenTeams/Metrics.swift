import Darwin
import QuartzCore
import UIKit

/// What the tour measures: from the process' start to the first drawn conversation, and frames
/// that came late while the message list scrolls.
@MainActor
enum Metrics {
    private(set) static var launchToFrame: Double?
    private static var launchedAt: Double?

    static func launched() {
        launchedAt = CACurrentMediaTime()
    }

    /// Called when the first content (the list or the sign-in) is on screen.
    static func firstFrame() {
        guard launchToFrame == nil else { return }
        Task { @MainActor in
            launchToFrame = processAge() * 1000
        }
    }

    /// Seconds since the kernel started the process.
    static func processAge() -> Double {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return 0 }
        let start = info.kp_proc.p_un.__p_starttime
        let started = Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000
        return Date().timeIntervalSince1970 - started
    }
}

/// Counts frames that missed their deadline while it runs.
@MainActor
final class HitchMeter: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private(set) var frames = 0
    private(set) var hitches = 0
    private(set) var worst: Double = 0
    private(set) var hitchTime: Double = 0
    private var started: CFTimeInterval = 0

    func start() {
        frames = 0
        hitches = 0
        worst = 0
        hitchTime = 0
        last = 0
        started = CACurrentMediaTime()
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick(_ link: CADisplayLink) {
        let budget = link.targetTimestamp - link.timestamp
        if last > 0 {
            let took = link.timestamp - last
            frames += 1
            if took > budget * 1.5 {
                hitches += 1
                hitchTime += (took - budget) * 1000
            }
            worst = max(worst, took * 1000)
        }
        last = link.timestamp
    }

    /// Late milliseconds per second of scrolling, as Apple's hitch ratio counts them.
    func stop() -> String {
        link?.invalidate()
        link = nil
        let seconds = max(CACurrentMediaTime() - started, 0.001)
        let ratio = hitchTime / seconds
        return String(format: "frames %d, hitches %d, hitch ratio %.1f ms/s, worst frame %.1f ms", frames, hitches, ratio, worst)
    }
}
