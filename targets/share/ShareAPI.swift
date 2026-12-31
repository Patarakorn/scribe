import Foundation

// The calls the capture token allows: save a link or a picture, say that a picture's file is in
// storage, settle the save's Areas and note, and take back what the card just saved (M17). The
// token travels in a header and is never written anywhere else.

struct Created: Decodable {
  struct Match: Decodable { let area_id: String }
  /// The Area Scribe would make for the save, when none it has fits.
  struct Proposal: Decodable, Equatable {
    let name: String
    let emoji: String
  }
  struct Triage: Decodable {
    let areas: [Match]
    let new_area: Proposal?
  }
  let id: String
  let area_ids: [String]
  let triage: Triage?
  /// Every Area the person has now (M17): the list in `config.json` is only as new as the app's last visit.
  let areas: [ShareArea]?
  /// For a picture (M15): where to put its file, as a path under the project's address.
  let upload_path: String?
  /// For a picture sent again: the file is in storage already.
  let uploaded: Bool?
}

private struct Refusal: Decodable { let error: String }
/// How Storage says no. Its "that file is there" is a 400 with "409" inside.
private struct StorageRefusal: Decodable {
  let statusCode: String?
  let error: String?
}

enum Sent<Value> {
  case ok(Value)
  /// The server could not be reached, or it is having trouble: the link waits on the phone.
  case later
  /// The server will not take this link.
  case refused
  /// The day's limit for captures is reached: nothing is saved and nothing waits.
  case limit
}

struct ShareAPI {
  let config: ShareConfig

  func create(id: String, url: String, capturedAt: String, timezone: String) async -> Sent<Created> {
    // The server decides what kind of link it is from the address.
    let body: [String: Any] = ["action": "create", "id": id, "captured_at": capturedAt, "timezone": timezone, "type": "article", "url": url]
    return await send(body, timeout: 8)
  }

  /// A picture (M15): the JPEG's details, its thumbnail and the small copy triage looks at. The
  /// file itself is not in this request: the answer says where to put it (`upload`).
  func createPicture(id: String, picture: PreparedPicture, type: String, capturedAt: String, timezone: String, batchId: String?) async -> Sent<Created> {
    var body: [String: Any] = [
      "action": "create", "id": id, "captured_at": capturedAt, "timezone": timezone, "type": type,
      "original": ["name": picture.name, "mime": "image/jpeg", "bytes": picture.bytes, "width": picture.width, "height": picture.height] as [String: Any],
      "triage_image": picture.triage.base64EncodedString(),
      "thumb": picture.thumb.base64EncodedString(),
    ]
    if let batchId { body["batch_id"] = batchId }
    return await send(body, timeout: 12)
  }

  /// Puts the picture at the address the server signed for it. The signature in the address is
  /// what lets it in: the project's public key goes along as it does on every request, the
  /// capture token does not.
  func upload(path: String, file: URL) async -> Bool {
    guard path.hasPrefix("/storage/v1/object/upload/sign/"), let address = URL(string: config.url + path) else { return false }
    var request = URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
    request.httpMethod = "PUT"
    request.setValue("image/jpeg", forHTTPHeaderField: "Content-Type")
    request.setValue(config.key, forHTTPHeaderField: "apikey")
    request.setValue("Bearer \(config.key)", forHTTPHeaderField: "Authorization")
    guard let (answer, response) = try? await URLSession.shared.upload(for: request, fromFile: file), let status = (response as? HTTPURLResponse)?.statusCode else { return false }
    if (200..<300).contains(status) { return true }
    // Sent once already and the answer was lost: the file is there, which is what was wanted.
    if status == 409 { return true }
    if let refusal = try? JSONDecoder().decode(StorageRefusal.self, from: answer), refusal.statusCode == "409" || refusal.error == "Duplicate" { return true }
    return false
  }

  /// The picture's file is in storage: Scribe can start reading it.
  func uploaded(id: String) async -> Bool {
    struct Queued: Decodable { let id: String }
    let sent: Sent<Queued> = await send(["action": "uploaded", "id": id], timeout: 6)
    if case .ok = sent { return true }
    return false
  }

  /// Send: the Areas chosen, the note, and a new Area named on the card, which the save goes into too.
  func settle(id: String, areaIds: [String], note: String?, newArea: NewArea?) async -> Bool {
    struct Settled: Decodable { let id: String }
    var body: [String: Any] = ["action": "share_settle", "id": id, "area_ids": areaIds, "note": note ?? NSNull()]
    if let newArea {
      body["new_area_name"] = newArea.name
      body["new_area_emoji"] = newArea.emoji
    }
    let sent: Sent<Settled> = await send(body, timeout: 6)
    if case .ok = sent { return true }
    return false
  }

  /// Cancel (M17): the save the card made a moment ago is taken back. True when there is nothing
  /// more to do: it is gone, or Scribe never had it. False when Scribe could not be reached.
  func cancel(id: String) async -> Bool {
    struct Cancelled: Decodable { let id: String }
    let sent: Sent<Cancelled> = await send(["action": "share_cancel", "id": id], timeout: 6)
    switch sent {
    case .ok, .refused: return true
    case .later, .limit: return false
    }
  }

  private func send<Value: Decodable>(_ body: [String: Any], timeout: TimeInterval) async -> Sent<Value> {
    guard let address = URL(string: config.url + "/functions/v1/capture"), let data = try? JSONSerialization.data(withJSONObject: body) else { return .refused }
    var request = URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
    request.httpMethod = "POST"
    request.httpBody = data
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue(config.key, forHTTPHeaderField: "apikey")
    request.setValue("Bearer \(config.key)", forHTTPHeaderField: "Authorization")
    request.setValue(config.token, forHTTPHeaderField: "x-capture-token")
    if let region = config.region, !region.isEmpty { request.setValue(region, forHTTPHeaderField: "x-region") }

    guard let (answer, response) = try? await URLSession.shared.data(for: request), let status = (response as? HTTPURLResponse)?.statusCode else { return .later }
    if (200..<300).contains(status) {
      guard let value = try? JSONDecoder().decode(Value.self, from: answer) else { return .later }
      return .ok(value)
    }
    // The day's limit names itself; any other 429 is the server asking for a moment.
    if status == 429, let refusal = try? JSONDecoder().decode(Refusal.self, from: answer), refusal.error == "limit" { return .limit }
    // Signed out elsewhere, too many at once, or the server's own trouble: Scribe sends it later.
    if status == 401 || status == 403 || status == 408 || status == 429 || status >= 500 { return .later }
    return .refused
  }
}
