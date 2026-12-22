import Foundation
import XCTest
@testable import Calendar

final class DayAxisTests: XCTestCase {
    private var calendar: Foundation.Calendar {
        var calendar = Foundation.Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Warsaw")!
        return calendar
    }

    private func axis(month: Int, day: Int) -> DayAxis {
        DayAxis(calendar.date(from: DateComponents(year: 2027, month: month, day: day))!, calendar: calendar)
    }

    func testSpringSunday() {
        let grid = axis(month: 3, day: 28)
        XCTAssertEqual(calendar.component(.hour, from: grid.snapped(600)), 10)
        XCTAssertEqual(grid.position(grid.snapped(600)), 600)
        XCTAssertEqual(grid.position(grid.snapped(135)), 180)
        XCTAssertEqual(grid.date(at: 1440), grid.end)
    }

    func testFallSunday() {
        let grid = axis(month: 10, day: 31)
        XCTAssertEqual(calendar.component(.hour, from: grid.snapped(600)), 10)
        XCTAssertEqual(grid.position(grid.snapped(600)), 600)
        XCTAssertEqual(grid.date(at: 1440), grid.end)
    }

    func testBothPassesThroughTheRepeatedHourAreSelectable() {
        let grid = axis(month: 10, day: 31)
        let first = grid.start.addingTimeInterval(2.5 * 3600)
        let second = first.addingTimeInterval(3600)
        XCTAssertEqual(grid.position(first), 135)
        XCTAssertEqual(grid.position(second), 165)
        XCTAssertEqual(grid.date(at: 135), first)
        XCTAssertEqual(grid.date(at: 165), second)
    }

    func testSnapUsesNearestQuarterAndKeepsStartsOnThisDay() {
        let grid = axis(month: 3, day: 27)
        XCTAssertEqual(grid.position(grid.snapped(661)), 660)
        XCTAssertEqual(grid.position(grid.snapped(740)), 735)
        XCTAssertEqual(grid.position(grid.snapped(1439)), 1425)
        XCTAssertEqual(grid.snapped(1439, ending: true), grid.end)
    }
}

final class EditorTests: XCTestCase {
    private func draft() -> EditorState {
        let calendar = CalendarView(workspace: "sample", id: "one", name: "", accountName: "", color: "",
                                    own: true, isDefault: true, canSend: true, hidden: false)
        let prefs = PrefsView(weekStart: .monday, duration: 120, video: true, declined: true, reminder: 10)
        return EditorState(new: calendar, start: Days.date("2027-01-15")!.addingTimeInterval(16 * 3600), prefs: prefs)
    }

    func testRoundTripPreservesTimingAvailabilityAndReminders() {
        var state = draft()
        state.reminders = [5, 120]
        let before = state.draft(scope: .all)
        state.allDay = true
        state.allDay = false
        XCTAssertTrue(state.valid)
        XCTAssertEqual(state.draft(scope: .all), before)
    }

    private func saved(allDay: Bool, zone: String?) -> EventView {
        let start = Days.date("2027-01-15")!
        let row = EventRow(searchText: "", key: "sample#one", workspace: "sample", calendar: "one", calendarName: "", color: "",
                           title: "Weekly", location: "", guestSearch: "", start: start.seconds, end: start.seconds + 3600, allDay: allDay,
                           startDay: "2027-01-15", endDay: "2027-01-16", cancelled: false, transparent: allDay, recurring: !allDay,
                           editable: true, response: nil, meeting: nil, ownVideo: false, origin: "")
        return EventView(timeZone: zone, row: row, description: "", organizer: nil, organizerName: "", guests: [], links: [],
                         ownVideo: false, guestLink: nil, reminders: [], repeat: nil, rrule: nil, loading: false, error: nil)
    }

    func testSwitchingAllDayOffAndOnKeepsItsDays() {
        var state = draft()
        state.allDay = true
        state.end = Days.add(2, to: state.start)
        state.reminders = [2880]
        let before = state.draft(scope: .all)
        state.allDay = false
        state.allDay = true
        XCTAssertEqual(state.draft(scope: .all), before)
    }

    func testOnlyAChosenZoneMovesTheEvent() {
        var state = EditorState(event: saved(allDay: false, zone: "Asia/Tokyo"))
        XCTAssertEqual(state.draft(scope: .all).timeZone, "Asia/Tokyo")
        XCTAssertFalse(state.draft(scope: .all).zoneChanged)
        state.zone = TimeZone(identifier: "America/New_York")!
        XCTAssertTrue(state.draft(scope: .all).zoneChanged)
    }

    func testACopyOfAnAllDayEventIsBusyOnceItHasATime() {
        let calendar = CalendarView(workspace: "sample", id: "one", name: "", accountName: "", color: "",
                                    own: true, isDefault: true, canSend: true, hidden: false)
        var state = EditorState(duplicate: saved(allDay: true, zone: nil), into: calendar)
        XCTAssertTrue(state.transparent)
        state.allDay = false
        XCTAssertFalse(state.transparent)
    }

    func testMovingAnAllDayEventKeepsItsDatesInclusive() {
        var state = draft()
        state.allDay = true
        state.moveStart(to: Days.date("2027-03-28")!)
        let saved = state.draft(scope: .all)
        XCTAssertEqual(saved.start, "2027-03-28")
        XCTAssertEqual(saved.end, "2027-03-29")
    }

    func testBadGuestIsRejected() {
        var state = draft()
        state.pendingGuest = "guest@"
        XCTAssertFalse(state.commitGuest(calendars: []))
        XCTAssertEqual(state.pendingGuest, "guest@")
        XCTAssertTrue(state.guests.isEmpty)
    }

    func testFirstGuestAddsVideoOnlyOnce() {
        var state = draft()
        let guest = GuestDraft(address: "guest@example.invalid", name: "", optional: false)
        state.pendingGuest = guest.address
        XCTAssertTrue(state.commitGuest(calendars: []))
        XCTAssertTrue(state.pendingGuest.isEmpty)
        XCTAssertEqual(state.draft(scope: .all).guests, [guest])
        XCTAssertTrue(state.video)
        state.video = false
        XCTAssertTrue(state.invite(guest, calendars: []))
        XCTAssertFalse(state.video)
        XCTAssertEqual(state.guests, [guest])
    }
}

@MainActor
final class BoardTests: XCTestCase {
    func testPickingAViewLeavesSearch() {
        let kept = UserDefaults.standard.string(forKey: "span")
        defer { UserDefaults.standard.set(kept, forKey: "span") }
        let board = Board()
        board.query = "review"
        board.searching = true
        board.span = .month
        XCTAssertFalse(board.hasQuery)
        XCTAssertFalse(board.searching)
    }
}
