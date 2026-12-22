import XCTest
@testable import OpenMail

final class MailTests: XCTestCase {
    func testSuggestionPreservesSemicolonRecipients() {
        let list = RecipientList("first@acme.example; jo")
        XCTAssertEqual(list.query, "jo")
        let updated = RecipientList(list.picking("jonas@acme.example"))
        XCTAssertEqual(updated.addresses, ["first@acme.example", "jonas@acme.example"])
        XCTAssertTrue(updated.query.isEmpty)
    }

    func testQuotedCommaAndPastedLines() {
        let list = RecipientList("\"Berg, Anna\" <anna@acme.example>, b@example.org\nc@example.org; ")
        XCTAssertEqual(list.addresses, ["\"Berg, Anna\" <anna@acme.example>", "b@example.org", "c@example.org"])
        XCTAssertTrue(list.query.isEmpty)
    }

    func testFilingAThreadMemberStaysInTheConversation() {
        let rows = [row([100, 102]), row([101])]
        XCTAssertEqual(Desk.neighbor(in: rows, index: 0, removing: [rows[0].reference]), rows[0].members[1])
    }

    func testFilingTheLastConversationSkipsDrafts() {
        let rows = [row([100]), row([101], draft: true), row([102])]
        XCTAssertEqual(Desk.neighbor(in: rows, index: 2, removing: rows[2].members), rows[0].reference)
    }

    func testFilingAConversationSelectsTheNextOlderMessage() {
        let rows = [row([100, 102]), row([101])]
        XCTAssertEqual(Desk.neighbor(in: rows, index: 0, removing: rows[0].members), rows[1].reference)
    }

    private func row(_ ids: [UInt32], draft: Bool = false) -> MailRow {
        let refs = ids.map { MessageRef(workspace: "acme", mailbox: "anna:inbox", uid: $0) }
        return MailRow(id: refs[0].id, reference: refs[0], correspondent: "", subject: "", preview: "",
                       date: 0, seen: true, flagged: false, answered: false, draft: draft,
                       attachments: false, origin: "", members: refs)
    }
}
