import CoreText
import SwiftUI

/// One part of a book, set in type and cut into pages of equal size.
struct Pages {
  let text: NSAttributedString
  let size: CGSize
  let ranges: [CFRange]
  /// Where each paragraph begins in `text`.
  let starts: [Int]
  /// The pictures of each page.
  let pictures: [[Picture]]
  private let setter: CTFramesetter

  struct Picture: Identifiable {
    /// Its order in the part. The same picture can appear twice.
    let id: Int
    let number: UInt32
    let description: String
    /// Its place on the page, from the top left.
    var place: CGRect
  }

  init(_ part: Part, size: CGSize, fontSize: CGFloat, fontName: String) {
    self.size = size
    let room: [Picture]
    (text, starts, room) = Self.compose(part, size: size, fontSize: fontSize, fontName: fontName)
    setter = CTFramesetterCreateWithAttributedString(text)
    var ranges: [CFRange] = []
    var pictures: [[Picture]] = []
    var start = 0
    while start < text.length {
      let frame = Self.frame(setter, start, size)
      let shown = CTFrameGetVisibleStringRange(frame)
      guard shown.length > 0 else { break }
      ranges.append(shown)
      pictures.append(room.isEmpty ? [] : Self.place(room, in: frame, size))
      start = shown.location + shown.length
    }
    self.ranges = ranges.isEmpty ? [CFRange(location: 0, length: text.length)] : ranges
    self.pictures = ranges.isEmpty ? [[]] : pictures
  }

  func string(_ page: Int) -> String {
    let range = ranges[page]
    return (text.string as NSString)
      .substring(with: NSRange(location: range.location, length: range.length))
      .replacingOccurrences(of: Self.mark, with: "")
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

  /// Stands for a picture in the text, with its index as an attribute.
  private static let mark = "\u{fffc}"
  private static let index = NSAttributedString.Key("picture")

  private static func place(_ pictures: [Picture], in frame: CTFrame, _ size: CGSize) -> [Picture] {
    let lines = CTFrameGetLines(frame) as! [CTLine]
    var origins = [CGPoint](repeating: .zero, count: lines.count)
    CTFrameGetLineOrigins(frame, CFRange(location: 0, length: 0), &origins)
    return zip(lines, origins).flatMap { line, origin in
      (CTLineGetGlyphRuns(line) as! [CTRun]).compactMap { run -> Picture? in
        let attributes = CTRunGetAttributes(run) as NSDictionary
        guard let n = attributes[index.rawValue] as? Int else { return nil }
        var picture = pictures[n]
        picture.place.origin = CGPoint(
          x: (size.width - picture.place.width) / 2,
          y: size.height - origin.y - picture.place.height)
        return picture
      }
    }
  }

  /// Keeps room for a picture on a line of its own.
  private static func room(for size: CGSize) -> CTRunDelegate? {
    final class Room {
      let size: CGSize
      init(_ size: CGSize) { self.size = size }
    }
    var callbacks = CTRunDelegateCallbacks(
      version: kCTRunDelegateCurrentVersion,
      dealloc: { Unmanaged<Room>.fromOpaque($0).release() },
      getAscent: { Unmanaged<Room>.fromOpaque($0).takeUnretainedValue().size.height },
      getDescent: { _ in 0 },
      getWidth: { Unmanaged<Room>.fromOpaque($0).takeUnretainedValue().size.width })
    return CTRunDelegateCreate(&callbacks, Unmanaged.passRetained(Room(size)).toOpaque())
  }

  private static func compose(_ part: Part, size: CGSize, fontSize: CGFloat, fontName: String)
    -> (NSAttributedString, [Int], [Picture])
  {
    let text = NSMutableAttributedString()
    var starts: [Int] = []
    var pictures: [Picture] = []
    /// At its own size, or smaller to fit on a page.
    func addPicture(_ number: UInt32, _ width: CGFloat, _ height: CGFloat, _ description: String) {
      let scale = max(0, min(1, size.width / width, (size.height - 4) / height))
      let picture = Picture(
        id: pictures.count, number: number, description: description,
        place: CGRect(x: 0, y: 0, width: width * scale, height: height * scale))
      // The smallest type, so that the line is as high as the picture.
      var attributes: [NSAttributedString.Key: Any] = [
        .init(kCTFontAttributeName as String): CTFontCreateWithName(fontName as CFString, 1, nil),
        .init(kCTForegroundColorFromContextAttributeName as String): true,
        .init(kCTParagraphStyleAttributeName as String): style(line: 0, after: fontSize * 0.8),
      ]
      let end = NSAttributedString(string: "\n", attributes: attributes)
      attributes[.init(kCTRunDelegateAttributeName as String)] = room(for: picture.place.size)
      attributes[index] = pictures.count
      text.append(NSAttributedString(string: mark, attributes: attributes))
      text.append(end)
      pictures.append(picture)
    }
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
      switch paragraph {
      // A gap is as high as an empty paragraph.
      case .words(let words, let gap): add(words, after: fontSize * (gap ? 3.5 : 0.8))
      case .picture(let number, let width, let height, let description):
        addPicture(number, CGFloat(width), CGFloat(height), description)
      }
    }
    return (text, starts, pictures)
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
