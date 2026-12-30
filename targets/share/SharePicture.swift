import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

// A shared picture, made ready to send (M15). The app does the same to a photo picked in it
// (src/lib/image.ts): a JPEG no longer than 2048 pixels, a 256-pixel thumbnail and a 640-pixel
// copy for triage. Here it is done with ImageIO, which reads a large photo down to 2048 pixels
// without ever holding it whole: a share extension is given far less memory than an app. What
// was shared is decoded once; the two small pictures are made from the 2048-pixel JPEG.
// Not built or run yet: docs/verify/m15.md has a step with a 48-megapixel photo for this.

struct PreparedPicture {
  /// What the picture is called, with `.jpg`, since that is what it now is.
  let name: String
  /// What was shared is a PNG: a screenshot, as the app's photo picker guesses.
  let screenshot: Bool
  /// The JPEG kept in the outbox: its size in bytes and in pixels.
  let bytes: Int
  let width: Int
  let height: Int
  let thumb: Data
  let triage: Data
}

enum SharePicture {
  private static let longest = 2048
  private static let thumbEdge = 256
  private static let triageEdge = 640
  /// The server takes a thumbnail of at most 120,000 base64 characters (packages/shared/src/capture.ts).
  private static let maxThumbBytes = 88_000
  /// And a triage picture of at most 400,000.
  private static let maxTriageBytes = 295_000
  /// PRD section 14, and the storage bucket's own limit.
  private static let maxOriginalBytes = 25 * 1024 * 1024

  /// The pictures in what was shared, in the order they were shared.
  static func providers(in items: [NSExtensionItem]) -> [NSItemProvider] {
    items.flatMap { $0.attachments ?? [] }.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
  }

  /// Makes the picture small, writes the JPEG to `<id>.jpg` in `folder`, and answers with the rest.
  /// Nil when it is not a picture that can be read, or the folder cannot be written.
  static func prepare(_ provider: NSItemProvider, id: String, into folder: URL) async -> PreparedPicture? {
    let screenshot = provider.hasItemConformingToTypeIdentifier(UTType.png.identifier)
    let name = jpegName(provider.suggestedName, screenshot: screenshot)
    let target = folder.appendingPathComponent("\(id).jpg")
    let build: (CGImageSource) -> PreparedPicture? = { source in
      convert(source, target: target, name: name, screenshot: screenshot)
    }

    // As a file first: the picture is then read from disk, piece by piece.
    if let made = await fromFile(provider, build) { return made }
    // Some apps hand over bytes only.
    if let made = await fromData(provider, build) { return made }
    // And some (a screenshot straight from its preview) only a picture already in memory.
    return await fromObject(provider, build)
  }

  private static func fromFile(_ provider: NSItemProvider, _ build: @escaping (CGImageSource) -> PreparedPicture?) async -> PreparedPicture? {
    await withCheckedContinuation { (done: CheckedContinuation<PreparedPicture?, Never>) in
      // The file is only there while this block runs, so the picture is made small inside it.
      _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
        guard let url, let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return done.resume(returning: nil) }
        done.resume(returning: build(source))
      }
    }
  }

  private static func fromData(_ provider: NSItemProvider, _ build: @escaping (CGImageSource) -> PreparedPicture?) async -> PreparedPicture? {
    await withCheckedContinuation { (done: CheckedContinuation<PreparedPicture?, Never>) in
      _ = provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
        guard let data, let source = CGImageSourceCreateWithData(data as CFData, nil) else { return done.resume(returning: nil) }
        done.resume(returning: build(source))
      }
    }
  }

  private static func fromObject(_ provider: NSItemProvider, _ build: @escaping (CGImageSource) -> PreparedPicture?) async -> PreparedPicture? {
    guard provider.canLoadObject(ofClass: UIImage.self) else { return nil }
    return await withCheckedContinuation { (done: CheckedContinuation<PreparedPicture?, Never>) in
      _ = provider.loadObject(ofClass: UIImage.self) { object, _ in
        guard let image = object as? UIImage, let data = image.jpegData(compressionQuality: 0.9), let source = CGImageSourceCreateWithData(data as CFData, nil) else {
          return done.resume(returning: nil)
        }
        done.resume(returning: build(source))
      }
    }
  }

  private static func convert(_ source: CGImageSource, target: URL, name: String, screenshot: Bool) -> PreparedPicture? {
    // Everything ImageIO makes on the way (the decoded pictures, the encoders' buffers) is let go
    // when this block ends, before the next picture is started: ten photos shared together are
    // made ready one after another, and what one leaves behind must not add up.
    return autoreleasepool { () -> PreparedPicture? in
      guard CGImageSourceGetCount(source) > 0, let side = longestSide(source) else { return nil }
      // The one time what was shared is decoded. A 48-megapixel photo is read down to 2048 pixels
      // by ImageIO itself; the extension never holds it whole.
      guard let full = scaled(source, to: min(longest, side)), let original = jpeg(full, quality: 0.8), original.count <= maxOriginalBytes else { return nil }
      // The two small pictures are made from that 2048-pixel JPEG, not from what was shared again:
      // reading a large photo three times is three times the memory, in a process that is given little.
      guard let smaller = CGImageSourceCreateWithData(original as CFData, nil) else { return nil }
      let made = max(full.width, full.height)
      guard let small = scaled(smaller, to: min(thumbEdge, made)), let middle = scaled(smaller, to: min(triageEdge, made)) else { return nil }
      // Nearly always well under the server's limits. A picture that is all fine detail is squeezed harder.
      guard let thumb = fitting(small, quality: 0.7, limit: maxThumbBytes), let triage = fitting(middle, quality: 0.6, limit: maxTriageBytes) else { return nil }
      do {
        try original.write(to: target, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      } catch {
        return nil
      }
      return PreparedPicture(name: name, screenshot: screenshot, bytes: original.count, width: full.width, height: full.height, thumb: thumb, triage: triage)
    }
  }

  /// The longer side of the picture as stored, in pixels.
  private static func longestSide(_ source: CGImageSource) -> Int? {
    guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] else { return nil }
    let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue ?? 0
    let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue ?? 0
    let side = max(width, height)
    return side > 0 ? side : nil
  }

  /// The picture no longer than `edge` on its longer side, turned the way it is meant to be seen.
  private static func scaled(_ source: CGImageSource, to edge: Int) -> CGImage? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: edge,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }

  private static func jpeg(_ image: CGImage, quality: CGFloat) -> Data? {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    let options: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
    CGImageDestinationAddImage(destination, image, options as CFDictionary)
    return CGImageDestinationFinalize(destination) ? data as Data : nil
  }

  /// A JPEG of the picture that is no larger than `limit`, trying lower qualities when it has to.
  private static func fitting(_ image: CGImage, quality: CGFloat, limit: Int) -> Data? {
    for step in [quality, 0.4, 0.2] {
      if let data = jpeg(image, quality: step), data.count <= limit { return data }
    }
    return nil
  }

  /// "IMG_0412.HEIC" becomes "IMG_0412.jpg"; a picture with no name is a photo or a screenshot.
  private static func jpegName(_ suggested: String?, screenshot: Bool) -> String {
    var base = (suggested ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    if let slash = base.lastIndex(where: { $0 == "/" || $0 == "\\" }) { base = String(base[base.index(after: slash)...]) }
    if let dot = base.lastIndex(of: "."), dot != base.startIndex, base.distance(from: dot, to: base.endIndex) <= 6 { base = String(base[..<dot]) }
    if base.isEmpty { base = screenshot ? "Screenshot" : "Photo" }
    return String(base.prefix(240)) + ".jpg"
  }
}
