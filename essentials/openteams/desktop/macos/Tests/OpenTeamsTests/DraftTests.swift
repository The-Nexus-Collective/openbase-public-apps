import XCTest
@testable import OpenTeams

final class DraftTests: XCTestCase {
    private func key(_ parent: String?, workspace: String = "one", person: String = "a", channel: String = "product") -> DraftKey {
        DraftKey(workspace: workspace, person: person, channel: channel, parent: parent)
    }

    func testSwitchingThreadsKeepsTextAndMentionsButRequiresFreshCrossPostConsent() {
        var drafts = Drafts()
        let ben = PersonView(id: "b", name: "Ben", initials: "B", color: 0, online: false, image: nil, statusEmoji: "")
        drafts.keep(ComposerDraft(text: "@Ben settings", mentions: ["Ben": ben], alsoInChannel: true), for: key("settings"))
        let next = drafts.take(key("performance"))
        XCTAssertTrue(next.text.isEmpty)
        XCTAssertTrue(next.mentions.isEmpty)
        XCTAssertFalse(next.alsoInChannel)
        drafts.keep(ComposerDraft(text: "device"), for: key("performance"))

        let first = drafts.take(key("settings"))
        XCTAssertEqual(first.text, "@Ben settings")
        XCTAssertEqual(first.mentions["Ben"], ben)
        XCTAssertFalse(first.alsoInChannel)
        XCTAssertEqual(drafts.take(key("performance")).text, "device")
    }

    func testDraftDoesNotFollowTheUserBetweenDestinations() {
        var drafts = Drafts()
        drafts.keep(ComposerDraft(text: "private"), for: key("parent"))
        XCTAssertNil(drafts[key(nil)])
        XCTAssertNil(drafts[key("parent", channel: "dm")])
        XCTAssertNil(drafts[key("parent", workspace: "two")])
        XCTAssertNil(drafts[key("parent", person: "b")])
        XCTAssertEqual(drafts.take(key("parent")).text, "private")
        XCTAssertNil(drafts[key("parent")])
    }

    func testClearingAConversationRemovesItsDraftPreview() {
        var drafts = Drafts()
        drafts.keep(ComposerDraft(text: "hello"), for: key(nil))
        XCTAssertEqual(drafts[key(nil)]?.text, "hello")
        drafts.keep(ComposerDraft(text: " \n"), for: key(nil))
        XCTAssertNil(drafts[key(nil)])
    }
}
