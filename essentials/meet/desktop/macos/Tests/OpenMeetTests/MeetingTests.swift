import AVFoundation
import XCTest
@testable import OpenMeet

final class MeetingTests: XCTestCase {
    private let room = MeetingRowView(key: "acme#design", workspace: "acme", title: "Design review",
                                      code: "kmn-pqrs-tuv", role: .host, live: false, inCall: 0,
                                      start: nil, end: nil, recent: 0, hasRecording: true, recordedAt: nil,
                                      recordingSize: nil, link: "https://acme.example/meet/g/demo-meeting-acme-design", origin: "Acme")

    private func event(_ key: String) -> UpcomingView {
        UpcomingView(key: key, workspace: room.workspace, title: room.title, start: 0, end: 100,
                     allDay: false, meeting: room.key, code: nil, url: nil, calendarCall: false,
                     label: nil, attendees: 3, origin: room.origin)
    }

    func testSearchRecognizesTheSameRoomByTitleCodeAndLinks() {
        for query in ["design", room.code, "KMNPQRSTUV", "https://acme.example/apps/meet/j/kmn-pqrs-tuv", room.link! + "?lang=de"] {
            let results = MeetingResults(visible: [room], events: [event("one")], query: query)
            XCTAssertTrue(results.others.isEmpty)
            XCTAssertEqual(results.upcoming.count, 1, query)
            XCTAssertEqual(results.roomByOccurrence["one"], room)
            XCTAssertTrue(results.contains(room.key))
        }
    }

    func testFilteringOutTheSelectionAndKeepingDistinctOccurrences() {
        let events = [event("one"), event("two")]
        XCTAssertFalse(MeetingResults(visible: [room], events: events, query: "daily").contains(room.key))
        let all = MeetingResults(visible: [room], events: events, query: "")
        XCTAssertEqual(all.upcoming, events)
        XCTAssertEqual(all.roomByOccurrence, ["one": room])
    }

    func testARepeatLimitIsFoundWhereverTheCalendarPutsIt() {
        for (rule, pattern, limit) in [
            ("FREQ=WEEKLY;COUNT=10;BYDAY=MO", "FREQ=WEEKLY;BYDAY=MO", "COUNT=10"),
            ("FREQ=WEEKLY;BYDAY=MO;COUNT=10", "FREQ=WEEKLY;BYDAY=MO", "COUNT=10"),
            ("FREQ=DAILY;UNTIL=20270131T225959Z", "FREQ=DAILY", "UNTIL=20270131T225959Z"),
        ] {
            let found = PlanSheet.limited(rule)
            XCTAssertEqual(found?.pattern, pattern, rule)
            XCTAssertEqual(found?.limit, limit, rule)
        }
        XCTAssertNil(PlanSheet.limited("FREQ=WEEKLY;BYDAY=MO"))
    }

    func testSampleMediaIsPlayable() async throws {
        let clip = AVURLAsset(url: try XCTUnwrap(MeetMedia.clip))
        let playable = try await clip.load(.isPlayable)
        let duration = try await clip.load(.duration)
        XCTAssertTrue(playable)
        XCTAssertEqual(duration.seconds, 8, accuracy: 0.1)
        let tone = try AVAudioPlayer(contentsOf: XCTUnwrap(MeetMedia.tone))
        XCTAssertGreaterThan(tone.duration, 0)
    }
}
