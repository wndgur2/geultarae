import XCTest

/// Publishes, changes and removes a book on the server that
/// `apps/test-server.sh` starts.
final class PublishingTests: AppTests {
  private static let picture =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAABQAQMAAADoVSPKAAAABlBMVEUcXXgUMjxmS9t8AAAAx0lEQVR4nO2RsW0EMAwDz4SLdHaRAYxMomzmDTJi1nATMAX9xdfpglcjEwIPlAyvetVfa6e9gQBaRb9frRX9cXWf0Z/XPk66d+azA9Co6CUAxIquBkDncuwNMHwQ0KAAJh0BggWwEAI6MRbhDPsE4y1gQg+GErB4YJKkMutcjm1vGLaPMqMy67orr2SQ4mMmY2MzbPsEY1WY/WbTSvYkB83s1oKBE5/3iL/HR+U2Unys/IHa9c26t/uK/6Th7zx+0pp5KvG/9C88T1KeRUjCpwAAAABJRU5ErkJggg=="

  override var environment: [String: String] {
    [
      "YB_SITE": "http://127.0.0.1:4173",
      "YB_MANUSCRIPT": "# 하나\n첫 문장입니다.\n![등대](\(Self.picture))\n# 둘\n끝.",
    ]
  }

  func testPublishesAndManagesABook() {
    let publish = app.buttons["publish"].firstMatch
    XCTAssertTrue(publish.waitForExistence(timeout: 30))
    press(publish)
    // Publishing needs an account, and goes on after signing in.
    type("writer", into: "name")
    type("only-for-tests", into: "password")
    press(reveal("submit"))
    let manuscript = element("manuscript")
    XCTAssertTrue(manuscript.waitForExistence(timeout: 20), app.debugDescription)
    capture("editor")
    press(manuscript)
    let titled = app.textFields["title"].firstMatch.waitForExistence(timeout: 20)
    capture("manuscript")
    XCTAssertTrue(titled, app.debugDescription)
    type("tester\n", into: "author")
    capture("publish")
    turnOn("rights")
    turnOn("license")
    capture("publish-ready")
    press(reveal("submit"))
    wait(for: [expectation { !self.element("manuscript").exists }], timeout: 20)

    let book = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '원고, '")).firstMatch
    XCTAssertTrue(book.waitForExistence(timeout: 20), app.debugDescription)
    press(book)
    let shown = element("picture-0").waitForExistence(timeout: 20)
    capture("picture")
    XCTAssertTrue(shown, app.debugDescription)
    closeReader()

    press(app.buttons["account"].firstMatch)
    let own = ownBook(containing: "원고")
    XCTAssertTrue(own.waitForExistence(timeout: 20), app.debugDescription)
    capture("desk")
    press(own)
    XCTAssertTrue(app.textFields["title"].firstMatch.waitForExistence(timeout: 10))
    type("2\n", into: "title")
    capture("edit")
    press(reveal("submit"))
    let changed = ownBook(containing: "2")
    XCTAssertTrue(changed.waitForExistence(timeout: 20), app.debugDescription)

    press(changed)
    press(reveal("remove"))
    press(reveal("confirm-removal"))
    XCTAssertTrue(element("new-book").waitForExistence(timeout: 20), app.debugDescription)
    wait(for: [expectation { !self.ownBook(containing: "2").exists }], timeout: 20)

    press(reveal("admin"))
    let reported = app.staticTexts.matching(
      NSPredicate(format: "label == '신고된 책' OR value == '신고된 책'")
    ).firstMatch
    XCTAssertTrue(reported.waitForExistence(timeout: 20), app.debugDescription)
    capture("admin")
  }

  private func ownBook(containing title: String) -> XCUIElement {
    app.descendants(matching: .any).matching(
      NSPredicate(format: "identifier BEGINSWITH 'own-' AND identifier CONTAINS %@", title)
    ).firstMatch
  }

  private func type(_ text: String, into id: String) {
    let field = element(id)
    XCTAssertTrue(field.waitForExistence(timeout: 20), app.debugDescription)
    press(field)
    field.typeText(text)
  }

  private func turnOn(_ id: String) {
    let toggle = reveal(id)
    #if os(iOS)
      // The words beside the switch don't turn it.
      let control = toggle.switches.firstMatch
      press(control.exists ? control : toggle)
    #else
      press(toggle)
    #endif
    let isOn = expectation {
      let toggle = self.element(id)
      return toggle.exists && "\(toggle.value ?? "")" == "1"
    }
    XCTAssertEqual(XCTWaiter.wait(for: [isOn], timeout: 10), .completed, app.debugDescription)
  }

  /// Scrolls down to a control. Forms on iOS don't list what is far below.
  private func reveal(_ id: String) -> XCUIElement {
    let found = element(id)
    _ = found.waitForExistence(timeout: 2)
    for _ in 0..<8 where !(found.exists && found.isHittable) {
      #if os(iOS)
        app.swipeUp(velocity: .slow)
      #else
        app.sheets.scrollViews.firstMatch.scroll(byDeltaX: 0, deltaY: -150)
      #endif
    }
    XCTAssertTrue(found.exists && found.isHittable, "\(id)\n\(app.debugDescription)")
    return found
  }
}
