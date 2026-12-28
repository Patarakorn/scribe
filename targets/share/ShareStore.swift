import Foundation

// What the card shares with Scribe: one folder in the App Group. Scribe writes `config.json`
// (where to send, the capture token, the Areas); the card writes one file per link into `outbox`
// and removes it once Scribe's server has the save. The same names are in src/lib/share-logic.ts.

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
}
