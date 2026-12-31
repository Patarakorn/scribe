import Foundation

// What the card shares with Scribe: one folder in the App Group. Scribe writes `config.json`
// (where to send, the capture token, the Areas); the card writes one file per link into `outbox`
// and removes it once Scribe's server has the save. A picture (M15) is two files there: its JSON
// and, beside it, the JPEG the card made of it. The same names are in src/lib/share-logic.ts,
// which is the side that reads them back and is the one under test.

/// A new Area named on the card (M17).
struct NewArea: Equatable {
  let name: String
  let emoji: String
}

struct ShareArea: Decodable, Equatable {
  let id: String
  let name: String
  let emoji: String

  var label: String { emoji.isEmpty ? name : "\(emoji) \(name)" }
}

struct ShareConfig: Decodable {
  let v: Int
  let url: String
  let key: String
  let region: String?
  let token: String
  let user_id: String
  let areas: [ShareArea]
}

/// A link kept on the phone until Scribe has it.
struct KeptLink: Encodable {
  var v = 1
  let id: String
  let user_id: String
  let url: String
  let captured_at: String
  let timezone: String
  var area_ids: [String]
  var note: String?
  /// M17: Cancel was pressed and Scribe could not be told. The app takes the save back if Scribe has it.
  var cancelled: Bool? = nil
  /// M17: a new Area named on the card, which the app makes and files the save in.
  var new_area_name: String? = nil
  var new_area_emoji: String? = nil
}

/// A picture kept on the phone until Scribe has it. `file` is the JPEG beside this JSON, always `<id>.jpg`.
struct KeptPicture: Encodable {
  var v = 1
  var kind = "image"
  let id: String
  let user_id: String
  let file: String
  let name: String
  /// "photo", or "screenshot" when what was shared is a PNG, as the app's photo picker guesses.
  let type: String
  let captured_at: String
  let timezone: String
  var area_ids: [String]
  var note: String?
  /// Pictures shared in one go share a batch.
  let batch_id: String?
  /// As for a link (M17).
  var cancelled: Bool? = nil
  var new_area_name: String? = nil
  var new_area_emoji: String? = nil
}

enum ShareStore {
  static let group = "group.com.percemato.scribe"

  static var folder: URL? {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent("share", isDirectory: true)
  }

  private static var outbox: URL? { folder?.appendingPathComponent("outbox", isDirectory: true) }

  /// Nil when nobody is signed in to Scribe on this phone.
  static func config() -> ShareConfig? {
    guard let file = folder?.appendingPathComponent("config.json"), let data = try? Data(contentsOf: file) else { return nil }
    guard let config = try? JSONDecoder().decode(ShareConfig.self, from: data), config.v == 1 else { return nil }
    guard let address = URL(string: config.url), let scheme = address.scheme?.lowercased(), scheme == "https" || scheme == "http", !config.token.isEmpty else { return nil }
    return config
  }

  /// Writes the link's file, replacing what was there. False when the folder cannot be written.
  @discardableResult
  static func keep(_ link: KeptLink) -> Bool {
    guard let outbox else { return false }
    do {
      try FileManager.default.createDirectory(at: outbox, withIntermediateDirectories: true)
      let data = try JSONEncoder().encode(link)
      try data.write(to: outbox.appendingPathComponent("\(link.id).json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch {
      return false
    }
  }

  static func drop(id: String) {
    guard let outbox else { return }
    try? FileManager.default.removeItem(at: outbox.appendingPathComponent("\(id).json"))
  }

  // ------------------------------------------------------------------ pictures (M15)

  /// The outbox, made if it is not there. Nil when the folder cannot be written.
  static func outboxFolder() -> URL? {
    guard let outbox else { return nil }
    do {
      try FileManager.default.createDirectory(at: outbox, withIntermediateDirectories: true)
      return outbox
    } catch {
      return nil
    }
  }

  /// Where a kept picture's JPEG is. The file is written by `SharePicture`, before the JSON.
  static func pictureFile(id: String) -> URL? {
    outbox?.appendingPathComponent("\(id).jpg")
  }

  /// Writes the picture's JSON, replacing what was there. False when the folder cannot be written.
  @discardableResult
  static func keep(_ picture: KeptPicture) -> Bool {
    guard let outbox = outboxFolder() else { return false }
    do {
      let data = try JSONEncoder().encode(picture)
      try data.write(to: outbox.appendingPathComponent("\(picture.id).json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return true
    } catch {
      return false
    }
  }

  /// Scribe has the picture, or will never take it: the JSON goes first, then the JPEG.
  static func dropPicture(id: String) {
    guard let outbox else { return }
    try? FileManager.default.removeItem(at: outbox.appendingPathComponent("\(id).json"))
    try? FileManager.default.removeItem(at: outbox.appendingPathComponent("\(id).jpg"))
  }
}
