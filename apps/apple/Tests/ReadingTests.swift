import XCTest

/// Reads a built-in book without a connection.
final class ReadingTests: AppTests {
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
}
