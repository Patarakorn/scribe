import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// What the card does (PRD 6.14). The link is kept on the phone first and sent at once. The card
// shows two Areas, the first chosen when Scribe is sure, and a field for context. A bar runs for
// two seconds; when it is out the choices are settled, a pill says where the save went, and the
// card closes. The bar stops while the field has focus.
//
// A picture goes the same way (M15), with three differences. It is made small first and kept as a
// JPEG beside its JSON. Sending it is three calls, not one: the save, the file to the address the
// server signed, and "the file is there". And several pictures can be shared at once: each is a
// save of its own, the chips are Scribe's guess for the first, and what is chosen or typed on the
// card goes to all of them.

struct Chip: Identifiable, Equatable {
  let id: String
  let label: String
  let name: String
  var on: Bool
}

@MainActor
final class ShareModel: ObservableObject {
  enum Phase: Equatable {
    case loading
    case card
    /// The pill: where the save went.
    case saved(String)
    /// Nothing could be saved, and why.
    case message(String)
  }

  @Published private(set) var phase: Phase = .loading
  @Published private(set) var from = "Link"
  @Published private(set) var chips: [Chip] = []
  @Published var note = ""
  /// The two-second bar is running. Each new run has a new number, so the bar starts again.
  @Published private(set) var barRun: Int? = nil
  /// No bar: VoiceOver and Switch Control get a Done button instead of a deadline.
  let untimed = UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning

  var onClose: () -> Void = {}
  /// Where the card is drawn, in the window. Not published: nothing is redrawn when it moves.
  var cardFrame: CGRect = .zero

  static let seconds: TimeInterval = {
    #if DEBUG
    // Development builds only: a longer bar, so the card can be walked through by hand.
    if let folder = ShareStore.folder,
      let text = try? String(contentsOf: folder.appendingPathComponent("debug-seconds.txt"), encoding: .utf8),
      let wanted = TimeInterval(text.trimmingCharacters(in: .whitespacesAndNewlines)), wanted >= 1, wanted <= 60 {
      return wanted
    }
    #endif
    return 2
  }()
  private static let pillSeconds: TimeInterval = 1.6
  /// The first line of the Capture limit board's toast (packages/shared/src/usage.ts). The pill has one line.
  private static let limitLine = "That’s today’s limit for captures."
  /// The limit line is longer than "Saved to Scribe" and is news: it stays a little longer.
  private static let limitSeconds: TimeInterval = 2.6
  private static let noteLimit = 500

  private var api: ShareAPI?
  private var kept: KeptLink?

  /// How far a shared picture has got.
  private enum PictureState {
    /// Kept on the phone; nothing is known from the server yet.
    case waiting
    /// Saved, uploaded and queued to be read, and where Scribe filed it by itself.
    case inScribe(filed: [String])
    /// Something on the way did not answer: Scribe sends it the next time it is opened.
    case later
    case refused
    case limit
  }
  /// The pictures being saved, in the order they were shared. Empty when a link was shared.
  private var pictures: [KeptPicture] = []
  private var pictureStates: [String: PictureState] = [:]
  /// Every picture that could be read is on the phone. Until then the card does not close.
  private var picturesKept = false
  /// The sending has ended, one way or the other, for every picture.
  private var picturesSent = false
  private var isPictures = false
  /// How many pictures were shared, readable or not: the card's words are singular for one.
  private var sharedPictures = 0
  /// How long the card waits for pictures still being sent once the two seconds are out.
  private static let pictureWait: TimeInterval = 8
  private var creating: Task<Sent<Created>, Never>?
  private var timer: Task<Void, Never>?
  private var runs = 0
  private var held = false
  private var touched = false
  private var finished = false
  /// The screen is up. Nothing is timed before it is: the two seconds and the pill are there to be seen,
  /// and iOS can take longer to bring the screen up than either lasts.
  private var onScreen = false
  /// Where the server filed the save by itself.
  private var filed: [String]? = nil

  // ------------------------------------------------------------------ start

  func start(items: [NSExtensionItem]) async {
    guard let config = ShareStore.config() else { return end(with: "Sign in to Scribe first") }
    guard let shared = await Self.firstLink(in: items) else {
      // No link: pictures, then (M15).
      let providers = SharePicture.providers(in: items)
      if providers.isEmpty { return end(with: "Scribe saves links and photos from here") }
      return await start(pictures: providers, config: config)
    }

    let api = ShareAPI(config: config)
    self.api = api
    let link = KeptLink(
      id: UUID().uuidString.lowercased(), user_id: config.user_id, url: shared.absoluteString,
      captured_at: Self.stamp(Date()), timezone: TimeZone.current.identifier, area_ids: [], note: nil)
    kept = link
    // On the phone before anything is sent, so the link survives whatever happens next.
    guard ShareStore.keep(link) else { return end(with: "Couldn’t save this link") }

    from = "Link from \(Self.site(link.url))"
    chips = config.areas.prefix(2).map { Chip(id: $0.id, label: $0.label, name: $0.name, on: false) }
    phase = .card
    arm()

    let sending = Task { await api.create(id: link.id, url: link.url, capturedAt: link.captured_at, timezone: link.timezone) }
    creating = sending
    let sent = await sending.value
    guard !finished else { return }
    switch sent {
    case .ok(let created):
      filed = created.area_ids
      guard !touched else { return }
      // Scribe's own suggestions take the place of the first guesses, and the two seconds start again.
      let wanted = created.area_ids + ((created.triage?.areas ?? []).map { $0.area_id })
      var seen = Set<String>()
      let suggested = wanted.filter { seen.insert($0).inserted }.compactMap { id in config.areas.first { $0.id == id } }.prefix(2)
      if !suggested.isEmpty {
        chips = suggested.map { Chip(id: $0.id, label: $0.label, name: $0.name, on: created.area_ids.contains($0.id)) }
      }
      if !held { arm() }
    case .refused:
      ShareStore.drop(id: link.id)
      end(with: "Couldn’t save this link")
    case .limit:
      // Capture limit: the pill says so, and nothing is kept to try again.
      ShareStore.drop(id: link.id)
      end(with: Self.limitLine)
    case .later:
      break
    }
  }

  // ------------------------------------------------------------------ pictures (M15)

  private func start(pictures providers: [NSItemProvider], config: ShareConfig) async {
    let api = ShareAPI(config: config)
    self.api = api
    isPictures = true
    sharedPictures = providers.count
    from = Self.count(providers.count)
    chips = config.areas.prefix(2).map { Chip(id: $0.id, label: $0.label, name: $0.name, on: false) }
    phase = .card
    arm()

    // Each picture is made small and kept on the phone before anything is sent, so none is lost
    // whatever happens next. This is the phone's own work and takes a moment a picture.
    let batch = providers.count > 1 ? UUID().uuidString.lowercased() : nil
    var made: [String: PreparedPicture] = [:]
    if let folder = ShareStore.outboxFolder() {
      for provider in providers {
        let id = UUID().uuidString.lowercased()
        guard let prepared = await SharePicture.prepare(provider, id: id, into: folder) else { continue }
        let picture = KeptPicture(
          id: id, user_id: config.user_id, file: "\(id).jpg", name: prepared.name, type: prepared.screenshot ? "screenshot" : "photo",
          captured_at: Self.stamp(Date()), timezone: TimeZone.current.identifier, area_ids: [], note: nil, batch_id: batch)
        guard ShareStore.keep(picture) else {
          ShareStore.dropPicture(id: id)
          continue
        }
        pictures.append(picture)
        pictureStates[id] = .waiting
        made[id] = prepared
      }
    }
    picturesKept = true
    guard !pictures.isEmpty else {
      picturesSent = true
      // The card may already be waiting in `settlePictures`, which then says the same.
      if !finished { end(with: Self.unread(sharedPictures)) }
      return
    }
    if pictures.count != providers.count { from = Self.count(pictures.count) }

    // Then one at a time. Whatever is decided about keeping or dropping a file is decided when
    // the card closes (`settlePictures`, `leave`), never here: this only notes how far each got.
    var limited = false
    for (index, picture) in pictures.enumerated() {
      guard let prepared = made[picture.id] else { continue }
      if limited {
        // The day's limit refused the one before: the rest would be refused the same way.
        pictureStates[picture.id] = .limit
        continue
      }
      let sent = await api.createPicture(id: picture.id, picture: prepared, type: picture.type, capturedAt: picture.captured_at, timezone: picture.timezone, batchId: picture.batch_id)
      switch sent {
      case .ok(let created):
        if index == 0, !finished, !touched {
          // Scribe's own suggestions for the first picture take the place of the first guesses.
          let wanted = created.area_ids + ((created.triage?.areas ?? []).map { $0.area_id })
          var seen = Set<String>()
          let suggested = wanted.filter { seen.insert($0).inserted }.compactMap { id in config.areas.first { $0.id == id } }.prefix(2)
          if !suggested.isEmpty {
            chips = suggested.map { Chip(id: $0.id, label: $0.label, name: $0.name, on: created.area_ids.contains($0.id)) }
          }
          if !held { arm() }
        }
        var there = created.uploaded == true
        if !there, let path = created.upload_path, let file = ShareStore.pictureFile(id: picture.id) {
          there = await api.upload(path: path, file: file)
        }
        if there, await api.uploaded(id: picture.id) {
          pictureStates[picture.id] = .inScribe(filed: created.area_ids)
        } else {
          pictureStates[picture.id] = .later
        }
      case .later:
        pictureStates[picture.id] = .later
      case .refused:
        pictureStates[picture.id] = .refused
      case .limit:
        pictureStates[picture.id] = .limit
        limited = true
      }
    }
    picturesSent = true
  }

  /// Waits until `done` says so, looking ten times a second, for at most `seconds`.
  private func wait(upTo seconds: TimeInterval, until done: () -> Bool) async {
    let deadline = Date().addingTimeInterval(seconds)
    while !done(), Date() < deadline {
      try? await Task.sleep(nanoseconds: 100_000_000)
    }
  }

  /// The card's end for pictures: what `settle` is for a link.
  private func settlePictures() async {
    guard let api else { return close() }
    // The phone's own work always ends; the sending gets a few seconds more than the bar gave it.
    await wait(upTo: 30) { self.picturesKept }
    await wait(upTo: Self.pictureWait) { self.picturesSent }
    guard !pictures.isEmpty else { return show(.message(Self.unread(sharedPictures))) }

    var saved = 0
    var waiting = 0
    var limited = 0
    var firstFiled: [String]? = nil
    for var picture in pictures {
      switch pictureStates[picture.id] ?? .waiting {
      case .inScribe(let filed):
        saved += 1
        if firstFiled == nil { firstFiled = filed }
        if needsSettling(filed: filed) {
          // Untouched chips leave the filing to Scribe; only the note is added then.
          let areas = touched ? chosen : filed
          if await api.settle(id: picture.id, areaIds: areas, note: typed) {
            ShareStore.dropPicture(id: picture.id)
          } else {
            picture.area_ids = areas
            picture.note = typed
            ShareStore.keep(picture)
          }
        } else {
          ShareStore.dropPicture(id: picture.id)
        }
      case .waiting, .later:
        waiting += 1
        picture.area_ids = touched ? chosen : []
        picture.note = typed
        ShareStore.keep(picture)
      case .refused:
        ShareStore.dropPicture(id: picture.id)
      case .limit:
        limited += 1
        ShareStore.dropPicture(id: picture.id)
      }
    }

    if limited > 0 {
      show(.message(Self.limitLine))
    } else if waiting > 0 {
      show(.saved("Saved on this iPhone"))
    } else if saved > 0 {
      // One picture says where it went, as a link does. Several may have gone to different Areas.
      var names = chips.filter(\.on).map(\.name)
      if !touched {
        names = pictures.count == 1 ? (firstFiled ?? []).compactMap { id in chips.first { $0.id == id }?.name } : []
      }
      show(.saved(Self.where(names)))
    } else {
      show(.message(pictures.count == 1 ? "Couldn’t save this photo" : "Couldn’t save these photos"))
    }
  }

  /// The card was pulled away with pictures on it: what was chosen is not lost.
  private func leavePictures() {
    for var picture in pictures {
      if case .inScribe(let filed) = pictureStates[picture.id] ?? .waiting, !needsSettling(filed: filed) {
        ShareStore.dropPicture(id: picture.id)
      } else if case .refused = pictureStates[picture.id] ?? .waiting {
        ShareStore.dropPicture(id: picture.id)
      } else if case .limit = pictureStates[picture.id] ?? .waiting {
        ShareStore.dropPicture(id: picture.id)
      } else {
        // Scribe sends the rest the next time it is opened.
        picture.area_ids = touched ? chosen : []
        picture.note = typed
        ShareStore.keep(picture)
      }
    }
  }

  private static func count(_ pictures: Int) -> String {
    pictures == 1 ? "Photo" : "\(pictures) photos"
  }

  private static func unread(_ pictures: Int) -> String {
    pictures == 1 ? "Couldn’t read this photo" : "Couldn’t read these photos"
  }

  /// The screen has come up: whatever was waiting to be seen starts now.
  func appeared() {
    guard !onScreen else { return }
    onScreen = true
    switch phase {
    case .card: if !held { arm() }
    case .saved, .message: linger()
    case .loading: break
    }
  }

  // ------------------------------------------------------------------ the person's moves

  func toggle(_ id: String) {
    guard phase == .card, let at = chips.firstIndex(where: { $0.id == id }) else { return }
    touched = true
    chips[at].on.toggle()
    // A chip toggled: a light tap (PRD section 9).
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
    if !held { arm() }
  }

  /// The field has focus: the bar stops until it is left.
  func hold() {
    held = true
    timer?.cancel()
    barRun = nil
  }

  /// The field was left without Return: that is the person's "done" as well.
  func release() {
    guard held else { return }
    held = false
    finish()
  }

  /// Done, Return, a tap outside the card, or the bar running out.
  func finish() {
    guard phase == .card, !finished else { return }
    finished = true
    timer?.cancel()
    barRun = nil
    Task { await settle() }
  }

  /// The card was pulled away before it finished: what was chosen is not lost.
  func leave() {
    if isPictures {
      guard !finished else { return }
      finished = true
      timer?.cancel()
      return leavePictures()
    }
    guard !finished, var link = kept else { return }
    finished = true
    timer?.cancel()
    link.area_ids = touched ? chosen : []
    link.note = typed
    if let filed, !needsSettling(filed: filed) {
      ShareStore.drop(id: link.id)
    } else {
      // Scribe sends the rest the next time it is opened.
      ShareStore.keep(link)
    }
  }

  // ------------------------------------------------------------------ the end

  private var chosen: [String] { chips.filter(\.on).map(\.id) }
  private var typed: String? {
    let text = String(note.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.noteLimit))
    return text.isEmpty ? nil : text
  }

  private func needsSettling(filed: [String]) -> Bool {
    typed != nil || (touched && Set(chosen) != Set(filed))
  }

  private func arm() {
    guard !untimed, !finished, onScreen else { return }
    timer?.cancel()
    runs += 1
    barRun = runs
    timer = Task { [weak self] in
      try? await Task.sleep(nanoseconds: UInt64(Self.seconds * 1_000_000_000))
      guard !Task.isCancelled else { return }
      self?.finish()
    }
  }

  private func settle() async {
    if isPictures { return await settlePictures() }
    guard var link = kept, let api else { return close() }
    let sent = await creating?.value ?? .later
    var names = chips.filter(\.on).map(\.name)

    switch sent {
    case .ok(let created):
      if needsSettling(filed: created.area_ids) {
        // Untouched chips leave the filing to Scribe; only the note is added then.
        let areas = touched ? chosen : created.area_ids
        if await api.settle(id: link.id, areaIds: areas, note: typed) {
          ShareStore.drop(id: link.id)
        } else {
          link.area_ids = areas
          link.note = typed
          ShareStore.keep(link)
        }
      } else {
        ShareStore.drop(id: link.id)
      }
      if !touched { names = created.area_ids.compactMap { id in chips.first { $0.id == id }?.name } }
      show(.saved(Self.where(names)))
    case .later:
      link.area_ids = chosen
      link.note = typed
      ShareStore.keep(link)
      show(.saved("Saved on this iPhone"))
    case .refused:
      ShareStore.drop(id: link.id)
      show(.message("Couldn’t save this link"))
    case .limit:
      ShareStore.drop(id: link.id)
      show(.message(Self.limitLine))
    }
  }

  private func end(with text: String) {
    finished = true
    timer?.cancel()
    barRun = nil
    show(.message(text))
  }

  private func show(_ next: Phase) {
    phase = next
    switch next {
    case .saved(let text):
      // Saved: a medium one, as in the app.
      UIImpactFeedbackGenerator(style: .medium).impactOccurred()
      UIAccessibility.post(notification: .announcement, argument: text)
    case .message(let text):
      UIAccessibility.post(notification: .announcement, argument: text)
    default:
      break
    }
    if onScreen { linger() }
  }

  /// The pill stays long enough to be read, then the card is gone.
  private func linger() {
    Task { [weak self] in
      let seconds = self?.phase == .message(Self.limitLine) ? Self.limitSeconds : Self.pillSeconds
      try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
      self?.close()
    }
  }

  private func close() {
    onClose()
  }

  // ------------------------------------------------------------------ words and links

  static func `where`(_ names: [String]) -> String {
    switch names.count {
    case 0: return "Saved to Scribe"
    case 1: return "In Scribe, under \(names[0])"
    default: return "In Scribe, under \(names.dropLast().joined(separator: ", ")) and \(names[names.count - 1])"
    }
  }

  /// The site a link is from, as the card names it: "Instagram", or the address of any other page.
  static func site(_ link: String) -> String {
    guard var host = URL(string: link)?.host?.lowercased() else { return "the web" }
    for prefix in ["www.", "m.", "mobile.", "vm.", "vt."] where host.hasPrefix(prefix) { host.removeFirst(prefix.count) }
    if host == "youtu.be" || host.hasSuffix("youtube.com") { return "YouTube" }
    if host.hasSuffix("instagram.com") { return "Instagram" }
    if host.hasSuffix("tiktok.com") { return "TikTok" }
    return host
  }

  private static func stamp(_ date: Date) -> String {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.string(from: date)
  }

  private static func web(_ url: URL?) -> URL? {
    guard let url, let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http", url.host != nil, url.absoluteString.count <= 2048 else { return nil }
    return url
  }

  private static func link(in text: String) -> URL? {
    guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
    let range = NSRange(text.startIndex..., in: text)
    for match in detector.matches(in: text, range: range) {
      if let found = web(match.url) { return found }
    }
    return nil
  }

  /// The first web link in what was shared: a link itself, or one inside shared text.
  private static func firstLink(in items: [NSExtensionItem]) async -> URL? {
    let providers = items.flatMap { $0.attachments ?? [] }
    for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      let item = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier)
      if let found = web(item as? URL) ?? (item as? String).flatMap({ web(URL(string: $0)) }) { return found }
    }
    for provider in providers where provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      let item = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier)
      if let text = item as? String, let found = link(in: text) { return found }
    }
    for item in items {
      if let text = item.attributedContentText?.string, let found = link(in: text) { return found }
    }
    return nil
  }
}
