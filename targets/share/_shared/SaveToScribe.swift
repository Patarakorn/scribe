import AppIntents
import Foundation

// "Save to Scribe": an action in the Shortcuts app (M15). It takes a picture, usually the
// screenshot the Shortcut has just taken, leaves it where Scribe looks for it, and opens Scribe,
// which opens its compose sheet with the picture attached. Nothing is saved until the person
// says so there.
//
// This file sits in `_shared` so that it is compiled into the app itself as well as into the
// share extension: an action that opens the app has to be part of the app. It therefore uses
// nothing of either (no ShareStore, no UIApplication) and keeps to Foundation.
//
// What it writes is read by src/lib/quick-capture-logic.ts (`parseHandover`), which is the side
// under test. In the App Group's folder:
//
//   share/inbox/<id>.<ext>   the picture, as it was given
//   share/inbox/<id>.json    {"v":1,"id":…,"user_id":…,"file":"<id>.<ext>","mime":…,
//                             "created_at":…,"name":…,"context":…}
//
// The picture is written first, so a JSON file always has its picture.

struct SaveToScribe: AppIntent {
  static let title: LocalizedStringResource = "Save to Scribe"
  static let description = IntentDescription("Opens Scribe with a picture attached, so you can say what it is before it is saved.")
  static let openAppWhenRun: Bool = true

  // Takes the result of the action before it (the guide's "Take Screenshot") as soon as it is added,
  // so the Shortcut is built without picking the picture: tapping the parameter opens a file picker.
  @Parameter(title: "Picture", supportedTypeIdentifiers: ["public.image"], inputConnectionBehavior: .connectToPreviousIntentResult)
  var picture: IntentFile

  @Parameter(title: "Context", description: "Words to start the save’s context with, such as what the screenshots are for.")
  var context: String?

  static var parameterSummary: some ParameterSummary {
    Summary("Save \(\.$picture) to Scribe") {
      \.$context
    }
  }

  func perform() async throws -> some IntentResult {
    try ScribeHandover.leave(data: picture.data, name: picture.filename, context: context)
    return .result()
  }
}

enum ScribeHandover {
  /// The same name as in app.json and src/lib/share-logic.ts.
  private static let group = "group.com.percemato.scribe"
  /// Far more than any photo or screenshot; a guard against being handed a film.
  private static let maxBytes = 40 * 1024 * 1024
  /// The length of a context note (PRD 6.5).
  private static let maxContext = 4000

  enum Failure: Error, CustomLocalizedStringResourceConvertible {
    case signedOut
    case notAPicture
    case tooLarge
    case couldNotKeep

    var localizedStringResource: LocalizedStringResource {
      switch self {
      case .signedOut: return "Open Scribe and sign in first."
      case .notAPicture: return "Scribe can take a photo or a screenshot here."
      case .tooLarge: return "That picture is too large for Scribe."
      case .couldNotKeep: return "Scribe couldn’t keep that picture. Try again."
      }
    }
  }

  static func leave(data: Data, name: String?, context: String?) throws {
    guard let share = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent("share", isDirectory: true) else {
      throw Failure.couldNotKeep
    }
    // Whose picture this is: the person signed in to Scribe on this phone. Scribe removes the
    // file that says so when they sign out, and then there is nobody to hand a picture to.
    guard let config = try? Data(contentsOf: share.appendingPathComponent("config.json")),
      let stored = (try? JSONSerialization.jsonObject(with: config)) as? [String: Any],
      let user = stored["user_id"] as? String, !user.isEmpty
    else { throw Failure.signedOut }
    guard let kind = kind(of: data) else { throw Failure.notAPicture }
    guard data.count <= maxBytes else { throw Failure.tooLarge }

    let inbox = share.appendingPathComponent("inbox", isDirectory: true)
    let id = UUID().uuidString.lowercased()
    let file = "\(id).\(kind.ext)"
    let picture = inbox.appendingPathComponent(file)
    do {
      try FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
      try data.write(to: picture, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      var about: [String: Any] = ["v": 1, "id": id, "user_id": user, "file": file, "mime": kind.mime, "created_at": stamp(Date())]
      if let name = name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty { about["name"] = String(name.prefix(255)) }
      if let context = context?.trimmingCharacters(in: .whitespacesAndNewlines), !context.isEmpty { about["context"] = String(context.prefix(maxContext)) }
      let json = try JSONSerialization.data(withJSONObject: about)
      try json.write(to: inbox.appendingPathComponent("\(id).json"), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    } catch {
      try? FileManager.default.removeItem(at: picture)
      throw Failure.couldNotKeep
    }
  }

  /// What kind of picture the bytes are, from how they begin. Scribe turns all four into a JPEG.
  private static func kind(of data: Data) -> (ext: String, mime: String)? {
    let head = [UInt8](data.prefix(12))
    guard head.count == 12 else { return nil }
    if head[0] == 0xFF, head[1] == 0xD8, head[2] == 0xFF { return ("jpg", "image/jpeg") }
    if head[0] == 0x89, head[1] == 0x50, head[2] == 0x4E, head[3] == 0x47 { return ("png", "image/png") }
    let tag = { (from: Int) in String(bytes: head[from..<(from + 4)], encoding: .ascii) ?? "" }
    if tag(0) == "RIFF", tag(8) == "WEBP" { return ("webp", "image/webp") }
    if tag(4) == "ftyp", ["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].contains(tag(8)) { return ("heic", "image/heic") }
    return nil
  }

  private static func stamp(_ date: Date) -> String {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.string(from: date)
  }
}
