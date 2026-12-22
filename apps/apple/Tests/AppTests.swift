import XCTest

/// Starts the app with nothing stored, on iOS and macOS alike.
@MainActor
class AppTests: XCTestCase {
  private(set) var app: XCUIApplication!
  /// Where nothing answers, unless a test needs a server.
  var environment: [String: String] { ["YB_SITE": "http://127.0.0.1:9"] }

  override func setUp() async throws {
    continueAfterFailure = false
    app = XCUIApplication()
    app.launchEnvironment = environment
    app.launchEnvironment["YB_FOLDER"] = "test-\(UUID().uuidString)"
    app.launch()
  }

  /// Presses a segment and waits until it is chosen.
  func choose(_ title: String) {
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

  func element(_ id: String) -> XCUIElement {
    app.descendants(matching: .any)[id].firstMatch
  }
  func letters(_ text: String) -> String { text.filter { !$0.isWhitespace } }
  func status() -> String {
    text(app.staticTexts["status"].firstMatch)
  }
  /// macOS reports static text as a value, iOS as a label.
  func text(_ element: XCUIElement) -> String {
    element.label.isEmpty ? element.value as? String ?? "" : element.label
  }
  func press(_ element: XCUIElement) {
    #if os(iOS)
      element.tap()
    #else
      element.click()
    #endif
  }
  func closeReader() {
    #if os(iOS)
      press(app.buttons["close"].firstMatch)
    #else
      app.typeKey("w", modifierFlags: .command)
    #endif
  }
  func expectation(_ met: @escaping () -> Bool) -> XCTestExpectation {
    XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in met() }, object: nil)
  }
  func capture(_ name: String) {
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}

extension XCUIApplication {
  func typeKeyIfPossible(_ key: XCUIKeyboardKey) {
    #if os(macOS)
      typeKey(key, modifierFlags: [])
    #endif
  }
}
