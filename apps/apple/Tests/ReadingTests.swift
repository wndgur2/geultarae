import XCTest

/// Reads a built-in book without a connection, on iOS and macOS alike.
@MainActor
final class ReadingTests: XCTestCase {
  private var app: XCUIApplication!

  override func setUp() async throws {
    continueAfterFailure = false
    app = XCUIApplication()
    app.launchEnvironment["YB_SITE"] = "http://127.0.0.1:9"
    app.launchEnvironment["YB_FOLDER"] = "test-\(UUID().uuidString)"
    app.launch()
  }

  func testReadsAndResumes() {
    let book = app.buttons["book-s0"].firstMatch
    XCTAssertTrue(book.waitForExistence(timeout: 30))
    capture("feed")
    press(book)

    let page = element("page")
    XCTAssertTrue(page.waitForExistence(timeout: 20))
    XCTAssertTrue(page.label.contains("소리가 돌아오는 곳"), page.label)
    let first = status()
    capture("reader")
    press(app.buttons["next"].firstMatch)
    wait(for: [expectation { self.status() != first }], timeout: 10)
    let second = status()
    app.typeKeyIfPossible(.rightArrow)

    closeReader()
    let resumed = app.buttons["book-s0"].firstMatch
    XCTAssertTrue(resumed.waitForExistence(timeout: 10))
    wait(for: [expectation { resumed.label.contains("이어 읽기") }], timeout: 10)
    press(resumed)
    XCTAssertTrue(element("page").waitForExistence(timeout: 20))
    #if os(iOS)
      XCTAssertEqual(status(), second)
    #else
      XCTAssertNotEqual(status(), first)
    #endif
  }

  func testAccountForm() {
    let account = app.buttons["account"].firstMatch
    XCTAssertTrue(account.waitForExistence(timeout: 30))
    press(account)
    XCTAssertTrue(app.textFields["name"].firstMatch.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["submit"].firstMatch.isEnabled)
    capture("account")
  }

  private func element(_ id: String) -> XCUIElement {
    app.descendants(matching: .any)[id].firstMatch
  }
  private func status() -> String {
    let status = app.staticTexts["status"].firstMatch
    return status.label.isEmpty ? status.value as? String ?? "" : status.label
  }
  private func press(_ element: XCUIElement) {
    #if os(iOS)
      element.tap()
    #else
      element.click()
    #endif
  }
  private func closeReader() {
    #if os(iOS)
      press(app.buttons["close"].firstMatch)
    #else
      app.typeKey("w", modifierFlags: .command)
    #endif
  }
  private func expectation(_ met: @escaping () -> Bool) -> XCTestExpectation {
    XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in met() }, object: nil)
  }
  private func capture(_ name: String) {
    #if os(iOS)
      let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    #else
      let shot = XCTAttachment(screenshot: app.windows.firstMatch.screenshot())
    #endif
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}

extension XCUIApplication {
  fileprivate func typeKeyIfPossible(_ key: XCUIKeyboardKey) {
    #if os(macOS)
      typeKey(key, modifierFlags: [])
    #endif
  }
}
