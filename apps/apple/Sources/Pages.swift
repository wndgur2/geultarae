import CoreText
import SwiftUI

/// One part of a book, set in type and cut into pages of equal size.
struct Pages {
  let text: NSAttributedString
  let size: CGSize
  let ranges: [CFRange]
  /// Where each paragraph begins in `text`.
  let starts: [Int]
  private let setter: CTFramesetter

  init(_ part: Part, size: CGSize, fontSize: CGFloat, fontName: String) {
    self.size = size
    (text, starts) = Self.compose(part, fontSize: fontSize, fontName: fontName)
    setter = CTFramesetterCreateWithAttributedString(text)
    var ranges: [CFRange] = []
    var start = 0
    while start < text.length {
      let shown = CTFrameGetVisibleStringRange(Self.frame(setter, start, size))
      guard shown.length > 0 else { break }
      ranges.append(shown)
      start = shown.location + shown.length
    }
    self.ranges = ranges.isEmpty ? [CFRange(location: 0, length: text.length)] : ranges
  }

  func string(_ page: Int) -> String {
    let range = ranges[page]
    return (text.string as NSString)
      .substring(with: NSRange(location: range.location, length: range.length))
  }

  func page(at character: Int) -> Int {
    ranges.lastIndex { $0.location <= character } ?? 0
  }

  func draw(_ page: Int, in context: CGContext, color: CGColor) {
    context.saveGState()
    context.textMatrix = .identity
    context.translateBy(x: 0, y: size.height)
    context.scaleBy(x: 1, y: -1)
    context.setFillColor(color)
    CTFrameDraw(Self.frame(setter, ranges[page].location, size), context)
    context.restoreGState()
  }

  private static func frame(_ setter: CTFramesetter, _ start: Int, _ size: CGSize) -> CTFrame {
    let path = CGPath(rect: CGRect(origin: .zero, size: size), transform: nil)
    return CTFramesetterCreateFrame(setter, CFRange(location: start, length: 0), path, nil)
  }

  private static func compose(_ part: Part, fontSize: CGFloat, fontName: String)
    -> (NSAttributedString, [Int])
  {
    let text = NSMutableAttributedString()
    var starts: [Int] = []
    func add(_ string: String, scale: CGFloat = 1, bold: Bool = false, after: CGFloat) {
      let size = fontSize * scale
      var font = CTFontCreateWithName(fontName as CFString, size, nil)
      if bold, let heavy = CTFontCreateCopyWithSymbolicTraits(font, 0, nil, .traitBold, .traitBold) {
        font = heavy
      }
      text.append(
        NSAttributedString(
          string: string + "\n",
          attributes: [
            .init(kCTFontAttributeName as String): font,
            .init(kCTForegroundColorFromContextAttributeName as String): true,
            .init(kCTParagraphStyleAttributeName as String): style(
              line: size * (bold ? 1.5 : 1.9), after: after),
          ]))
    }
    if let introduction = part.introduction {
      add(introduction, scale: 0.85, after: fontSize * 2)
    }
    if let title = part.title { add(title, scale: 1.45, bold: true, after: fontSize * 1.2) }
    for paragraph in part.paragraphs {
      starts.append(text.length)
      add(paragraph, after: fontSize * 0.8)
    }
    return (text, starts)
  }

  private static func style(line: CGFloat, after: CGFloat) -> CTParagraphStyle {
    var (line, after) = (line, after)
    return withUnsafeBytes(of: &line) { line in
      withUnsafeBytes(of: &after) { after in
        let size = MemoryLayout<CGFloat>.size
        let settings = [
          CTParagraphStyleSetting(
            spec: .minimumLineHeight, valueSize: size, value: line.baseAddress!),
          CTParagraphStyleSetting(
            spec: .maximumLineHeight, valueSize: size, value: line.baseAddress!),
          CTParagraphStyleSetting(
            spec: .paragraphSpacing, valueSize: size, value: after.baseAddress!),
        ]
        return CTParagraphStyleCreate(settings, settings.count)
      }
    }
  }
}

/// The serif the web reader uses. iPhones download it from Apple when asked.
enum BookFont {
  static let name = "AppleMyungjo"

  static var isReady: Bool {
    CTFontCopyPostScriptName(CTFontCreateWithName(name as CFString, 12, nil)) as String == name
  }

  /// Returns once the font can be used, or Apple doesn't provide it.
  static func load() async {
    guard !isReady else { return }
    let wanted = CTFontDescriptorCreateWithNameAndSize(name as CFString, 12)
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      let once = Once(done)
      CTFontDescriptorMatchFontDescriptorsWithProgressHandler([wanted] as CFArray, nil) {
        state, _ in
        if state == .didFinish || state == .didFailWithError { once.resume() }
        return true
      }
    }
  }

  private final class Once: @unchecked Sendable {
    private var continuation: CheckedContinuation<Void, Never>?
    private let lock = NSLock()
    init(_ continuation: CheckedContinuation<Void, Never>) { self.continuation = continuation }
    func resume() {
      lock.lock()
      defer { lock.unlock() }
      continuation?.resume()
      continuation = nil
    }
  }
}
