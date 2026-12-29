import SwiftUI

/// The engine, plus what views need to notice when its answers change.
@MainActor @Observable
final class Model {
  let engine: Engine
  private(set) var account: Account
  /// Grows whenever feeds may look different.
  private(set) var version = 0
  private(set) var offline = false
  /// Grows when a cover was replaced under the same book.
  var coverEdits = 0
  var notice: String?
  /// Text that tests publish, as they can't choose a file.
  let testManuscript: String?

  init() {
    #if DEBUG
      let environment = ProcessInfo.processInfo.environment
    #else
      let environment: [String: String] = [:]
    #endif
    testManuscript = environment["YB_MANUSCRIPT"]
    let folder = URL.applicationSupportDirectory
      .appending(path: environment["YB_FOLDER"] ?? "engine")
    do {
      engine = try Engine(dir: folder.path(percentEncoded: false), site: environment["YB_SITE"])
    } catch {
      fatalError("No writable folder: \(error)")
    }
    account = engine.account()
  }

  func changed() {
    account = engine.account()
    version += 1
  }

  func refresh() async {
    do {
      try await work { try $0.refresh() }
      offline = false
    } catch {
      offline = true
    }
    changed()
  }

  /// Runs an engine call that may wait for the network.
  func work<T: Sendable>(_ call: @escaping @Sendable (Engine) throws -> T) async throws -> T {
    let engine = engine
    return try await Task.detached { try call(engine) }.value
  }

  func toggleSaved(_ book: Book) {
    engine.setSaved(id: book.id, saved: !engine.isSaved(id: book.id))
    changed()
  }

  func follow(_ author: Author) async {
    do {
      try await work { try $0.follow(author: author.id, following: !author.following) }
    } catch {
      notice = error.text
    }
    changed()
  }
}

/// A book opened from a list, which decides what comes next.
struct Reading: Identifiable, Hashable {
  struct ID: Hashable, Codable {
    var book: String
    var list: [String]
    /// Absent to continue at the last position.
    var place: Place?
  }
  struct Place: Hashable, Codable {
    var part: UInt32
    var paragraph: UInt32
  }
  let id: ID
}

extension Int64 {
  /// A time from the server as a Korean date.
  var day: String {
    let style = Date.FormatStyle(date: .numeric, time: .omitted, locale: Locale(identifier: "ko"))
    return Date(timeIntervalSince1970: TimeInterval(self)).formatted(style)
  }
}

extension View {
  /// Cuts off what the server would refuse as too long.
  func limit(_ text: Binding<String>, to count: Int) -> some View {
    onChange(of: text.wrappedValue) { _, new in
      if new.unicodeScalars.count > count {
        text.wrappedValue = String(String.UnicodeScalarView(new.unicodeScalars.prefix(count)))
      }
    }
  }
}

extension Error {
  /// The engine words its errors for readers.
  var text: String {
    switch self as? EngineError {
    case .Offline(let message), .Refused(let message), .Missing(let message),
      .Storage(let message):
      message
    case nil: localizedDescription
    }
  }
}

extension Color {
  private init(light: UInt32, dark: UInt32) {
    #if os(macOS)
      self.init(
        nsColor: NSColor(name: nil) { appearance in
          let isDark = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
          return NSColor(Color(hex: isDark ? dark : light))
        })
    #else
      self.init(
        uiColor: UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)) })
    #endif
  }
  private init(hex: UInt32) {
    self.init(
      red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255,
      blue: Double(hex & 255) / 255)
  }
  static let paper = Color(light: 0xFFFFFF, dark: 0x111413)
  static let ink = Color(light: 0x151917, dark: 0xF5F6F5)
  static let faint = Color(light: 0x626966, dark: 0xBBC2BE)
  static let brand = Color(light: 0x164F44, dark: 0xA3D7BD)
  static let onBrand = Color(light: 0xFFFFFF, dark: 0x111413)
  static let chip = Color(light: 0xF1F3F3, dark: 0x242A28)
}
