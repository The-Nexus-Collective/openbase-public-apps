import Foundation

@main
struct BrowserSelectionTests {
    private static func noMatch() {
        var selection = BrowserSelection([])
        precondition(selection.selected == nil)
        precondition(!selection.choose("unknown"))
        precondition(selection.begin { true } == nil)
    }

    private static func singleWorkspace() {
        var selection = BrowserSelection(["a"])
        precondition(selection.selected == "a")
        precondition(!selection.choose("b"))
        let attempt = selection.begin { true }!
        precondition(attempt.workspace == "a")
        precondition(selection.consume(attempt))
        precondition(!selection.consume(attempt))
    }

    private static func explicitChoice() {
        var selection = BrowserSelection(["a", "b"])
        precondition(selection.selected == nil)
        precondition(selection.begin { true } == nil)
        precondition(!selection.choose("unverified"))
        precondition(selection.choose("b"))
        precondition(!selection.choose("b"))
        let attempt = selection.begin { true }!
        precondition(attempt.workspace == "b")
        precondition(selection.begin { true } == nil)
        precondition(!selection.choose("a"))
        precondition(selection.consume(attempt))
    }

    private static func cancelledChoiceCannotApproveAnotherAttempt() {
        var selection = BrowserSelection(["a", "b"])
        precondition(selection.choose("a"))
        let first = selection.begin { true }!
        selection.cancel()
        precondition(!first.valid())
        precondition(selection.choose("b"))
        let next = selection.begin { true }!
        precondition(!selection.consume(first))
        precondition(next.workspace == "b" && selection.consume(next))
        precondition(selection.choose("a"))
        let retry = selection.begin { true }!
        precondition(!selection.consume(first))
        precondition(selection.consume(retry))
    }

    private static func revokedRequest() {
        var selection = BrowserSelection(["a", "b"])
        precondition(selection.choose("a"))
        precondition(selection.begin { false } == nil)
        var connection = BrowserSelection(["connected"])
        let live = connection.begin { true }!
        let pending = selection.begin { live.valid() }!
        connection.cancel()
        precondition(!pending.valid())
        precondition(!selection.consume(pending))
    }

    static func main() {
        noMatch()
        singleWorkspace()
        explicitChoice()
        cancelledChoiceCannotApproveAnotherAttempt()
        revokedRequest()
        print("Browser selection, cancellation, retry and revocation passed")
    }
}
