import ImageIO
import SwiftUI

struct CoverView: View {
  let book: Book
  @Environment(Model.self) private var model
  @State private var picture: CGImage?

  private struct Request: Equatable {
    var book: String
    var hasCover: Bool
    var edits: Int
  }

  var body: some View {
    Color.clear
      .aspectRatio(20 / 29, contentMode: .fit)
      .overlay {
        if let image = picture ?? book.tile.flatMap(Artwork.tile) {
          Image(decorative: image, scale: 1).resizable().scaledToFill()
            .allowsHitTesting(false)
        } else {
          LinearGradient(
            colors: [
              Color(hue: hue(0), saturation: 0.52, brightness: 0.30),
              Color(hue: hue(40), saturation: 0.62, brightness: 0.74),
            ], startPoint: .topLeading, endPoint: .bottomTrailing)
        }
      }
      .overlay(alignment: .topLeading) {
        if !book.hasCover { lettering }
      }
      .overlay(alignment: .bottomLeading) {
        if let progress = book.progress {
          GeometryReader { area in
            Rectangle().fill(Color.orange)
              .frame(width: area.size.width * progress, height: 4)
              .frame(maxHeight: .infinity, alignment: .bottom)
          }
        }
      }
      .clipShape(.rect(cornerRadius: 4))
      .shadow(color: .black.opacity(0.22), radius: 5, y: 4)
      .task(id: Request(book: book.id, hasCover: book.hasCover, edits: model.coverEdits)) {
        guard book.hasCover else { return }
        let id = book.id
        picture = try? await model.work { Artwork.decode(try $0.cover(id: id)) }
      }
  }

  private func hue(_ shift: UInt32) -> Double { Double((book.hue + shift) % 360) / 360 }

  private var lettering: some View {
    GeometryReader { area in
      VStack(alignment: .leading, spacing: area.size.width * 0.04) {
        Text(book.title)
          .font(.custom("AppleMyungjo", fixedSize: area.size.width * 0.13).bold())
          .lineLimit(5)
        Text(book.author).font(.system(size: area.size.width * 0.06))
      }
      .foregroundStyle(Color(red: 1, green: 0.99, blue: 0.95))
      .padding(.horizontal, area.size.width * 0.1)
      .padding(.vertical, area.size.width * 0.14)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .background(
        LinearGradient(colors: [.black.opacity(0.62), .clear], startPoint: .top, endPoint: .bottom))
    }
    .accessibilityHidden(true)
  }
}

enum Artwork {
  static func decode(_ data: Data) -> CGImage? {
    CGImageSourceCreateWithData(data as CFData, nil)
      .flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) }
  }

  /// A picture cut to fill a cover, as the JPEG that the server takes.
  static func cover(_ data: Data) -> Data? {
    let (width, height) = (600, 870)
    let options =
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 3000,
      ] as CFDictionary
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options),
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return nil }
    let scale = max(
      CGFloat(width) / CGFloat(image.width), CGFloat(height) / CGFloat(image.height))
    let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
    context.interpolationQuality = .high
    context.draw(
      image,
      in: CGRect(
        x: (CGFloat(width) - size.width) / 2, y: (CGFloat(height) - size.height) / 2,
        width: size.width, height: size.height))
    let result = NSMutableData()
    guard let cut = context.makeImage(),
      let destination = CGImageDestinationCreateWithData(result, "public.jpeg" as CFString, 1, nil)
    else { return nil }
    let quality = [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary
    CGImageDestinationAddImage(destination, cut, quality)
    return CGImageDestinationFinalize(destination) ? result as Data : nil
  }

  private static let tiles: [CGImage] = {
    guard let url = Bundle.main.url(forResource: "feed", withExtension: "webp"),
      let data = try? Data(contentsOf: url), let all = decode(data)
    else { return [] }
    let (width, height) = (all.width / 3, all.height / 3)
    return (0..<9).compactMap { n in
      // A few pixels less, so that neighbours don't show at the edges.
      let cell = CGRect(x: n % 3 * width, y: n / 3 * height, width: width, height: height)
      return all.cropping(to: cell.insetBy(dx: 3, dy: 3))
    }
  }()

  static func tile(_ n: UInt8) -> CGImage? {
    tiles.indices.contains(Int(n)) ? tiles[Int(n)] : nil
  }
}
