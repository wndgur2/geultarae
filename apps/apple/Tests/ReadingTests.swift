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
    let opened = page.waitForExistence(timeout: 20)
    capture("reader")
    XCTAssertTrue(opened, app.debugDescription)
    XCTAssertTrue(text(page).contains("소리가 돌아오는 곳"), text(page))
    let first = status()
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
    choose("회원가입")
    XCTAssertTrue(element("agreed").waitForExistence(timeout: 10))
    XCTAssertTrue(element("old-enough").exists)
    #if os(iOS)
      // The identifier of a link in a text is its address.
      let address = app.links["이용약관"].firstMatch.identifier
      XCTAssertTrue(address.hasSuffix("/terms.html"), address)
    #endif
    capture("signup")
  }

  func testShortsOpenTheBookAtThePassage() {
    #if os(iOS)
      let tab = app.buttons["쇼츠"].firstMatch
    #else
      let tab = app.staticTexts.matching(NSPredicate(format: "value == '쇼츠'")).firstMatch
    #endif
    XCTAssertTrue(tab.waitForExistence(timeout: 30), app.debugDescription)
    press(tab)
    let quote = element("passage-0")
    XCTAssertTrue(quote.waitForExistence(timeout: 20), app.debugDescription)
    capture("shorts")
    let words = letters(text(quote)).prefix(6)
    XCTAssertFalse(words.isEmpty)
    #if os(macOS)
      press(app.buttons["next-passage"].firstMatch)
      wait(for: [expectation { self.element("passage-1").isHittable }], timeout: 10)
      app.typeKeyIfPossible(.upArrow)
      wait(for: [expectation { self.element("passage-0").isHittable }], timeout: 10)
    #else
      app.swipeUp()
      wait(for: [expectation { self.element("passage-1").isHittable }], timeout: 10)
      capture("shorts-next")
      app.swipeDown()
      wait(for: [expectation { self.element("passage-0").isHittable }], timeout: 10)
    #endif
    press(app.buttons["read-0"].firstMatch)
    let page = element("page")
    XCTAssertTrue(page.waitForExistence(timeout: 20))
    let pages = app.descendants(matching: .any).matching(identifier: "page")
    let shown = (0..<pages.count).map { text(pages.element(boundBy: $0)) }.joined()
    XCTAssertTrue(letters(shown).contains(words), "\(words) is not in \(shown)")
    capture("passage")
  }

  func testSettings() {
    let settings = element("settings")
    XCTAssertTrue(settings.waitForExistence(timeout: 30))
    #if os(iOS)
      press(settings)
    #else
      app.typeKey(",", modifierFlags: .command)
    #endif
    XCTAssertTrue(element("theme").waitForExistence(timeout: 10), app.debugDescription)
    capture("settings")
    choose("어둡게")
    capture("settings-dark")
    choose("자동")
  }

  /// Presses a segment and waits until it is chosen.
  private func choose(_ title: String) {
    #if os(iOS)
      let segment = app.segmentedControls.buttons[title].firstMatch
    #else
      let segment = app.radioButtons[title].firstMatch
    #endif
    // A sheet on macOS lists its controls before they can be clicked.
    let ready = expectation { segment.exists && segment.isHittable }
    let shown = XCTWaiter.wait(for: [ready], timeout: 20)
    XCTAssertEqual(shown, .completed, app.debugDescription)
    press(segment)
    let chosen = expectation { segment.isSelected || segment.value as? Int == 1 }
    let result = XCTWaiter.wait(for: [chosen], timeout: 10)
    XCTAssertEqual(result, .completed, app.debugDescription)
  }

  private func element(_ id: String) -> XCUIElement {
    app.descendants(matching: .any)[id].firstMatch
  }
  private func letters(_ text: String) -> String { text.filter { !$0.isWhitespace } }
  private func status() -> String {
    text(app.staticTexts["status"].firstMatch)
  }
  /// macOS reports static text as a value, iOS as a label.
  private func text(_ element: XCUIElement) -> String {
    element.label.isEmpty ? element.value as? String ?? "" : element.label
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
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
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
