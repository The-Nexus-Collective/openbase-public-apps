// The largest ordinary window of a process as "<id> <width>x<height>", or nothing: window <pid>
import CoreGraphics
import Foundation

let pid = Int(CommandLine.arguments[1]) ?? 0
let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
let windows = (CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]]) ?? []
var largest = (id: 0, width: 0, height: 0)
for window in windows {
    let owner = (window["kCGWindowOwnerPID"] as? NSNumber)?.intValue ?? 0
    let layer = (window["kCGWindowLayer"] as? NSNumber)?.intValue ?? -1
    let id = (window["kCGWindowNumber"] as? NSNumber)?.intValue ?? 0
    let bounds = (window["kCGWindowBounds"] as? [String: NSNumber]) ?? [:]
    let width = bounds["Width"]?.intValue ?? 0
    let height = bounds["Height"]?.intValue ?? 0
    if owner == pid && layer == 0 && width >= 300 && height >= 200 && width * height > largest.width * largest.height {
        largest = (id: id, width: width, height: height)
    }
}
if largest.id != 0 {
    print("\(largest.id) \(largest.width)x\(largest.height)")
}
