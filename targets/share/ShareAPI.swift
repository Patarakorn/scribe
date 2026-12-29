import Foundation

// The two calls the capture token allows: save a link, and settle that save's Areas and note.
// The token travels in a header and is never written anywhere else.

struct Created: Decodable {
  struct Match: Decodable { let area_id: String }
  struct Triage: Decodable { let areas: [Match] }
  let id: String
  let area_ids: [String]
  let triage: Triage?
}

private struct Refusal: Decodable { let error: String }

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

  func settle(id: String, areaIds: [String], note: String?) async -> Bool {
    struct Settled: Decodable { let id: String }
    let body: [String: Any] = ["action": "share_settle", "id": id, "area_ids": areaIds, "note": note ?? NSNull()]
    let sent: Sent<Settled> = await send(body, timeout: 6)
    if case .ok = sent { return true }
    return false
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
