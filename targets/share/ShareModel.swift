import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// What the card does (PRD 6.14). The link is kept on the phone first and sent at once. The card
// shows up to three Areas, those Scribe is sure of chosen, a More… list of every Area, New Area…,
// and a field for context. Since M17 nothing is timed: the card waits for Send or Cancel. Send
// settles the choices and a pill says where the save went; Cancel takes the save back. A tap
// beside the card is Send, so nothing is lost by tapping away.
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
  /// Every Area the person has, for More…: the app's list at first, the server's once it answers.
  @Published private(set) var allAreas: [ShareArea] = []
  @Published var showingMore = false
  /// New Area… was tapped: the name field is open. Its text is what the new Area is called.
  @Published private(set) var naming = false
  @Published var newAreaName = ""

  var onClose: () -> Void = {}
  /// Where the card is drawn, in the window. Not published: nothing is redrawn when it moves.
  var cardFrame: CGRect = .zero

  /// The suggestions shown before More…
  static let suggestions = 3
  /// As many Areas as Scribe files one save in (MAX_SHARE_AREAS in packages/shared/src/capture.ts).
  static let maxAreas = 5
  /// AREA_NAME_MAX in packages/shared/src/areas.ts.
  static let areaNameMax = 60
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
  /// How long the card waits for pictures still being sent once Send or Cancel is pressed.
  private static let pictureWait: TimeInterval = 8
  private var creating: Task<Sent<Created>, Never>?
  /// Cancel was pressed while pictures were still going: the rest are not sent.
  private var stopSending = false
  private var touched = false
  private var finished = false
  /// What Scribe would name a new Area for this save, to fill New Area… with.
  private var proposal: Created.Proposal?
  /// The screen is up. The pill waits for it, since iOS can take longer to bring the screen up than the pill lasts.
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
    allAreas = config.areas
    chips = config.areas.prefix(Self.suggestions).map { Chip(id: $0.id, label: $0.label, name: $0.name, on: false) }
    phase = .card

    let sending = Task { await api.create(id: link.id, url: link.url, capturedAt: link.captured_at, timezone: link.timezone) }
    creating = sending
    let sent = await sending.value
    guard !finished else { return }
    switch sent {
    case .ok(let created):
      filed = created.area_ids
      heard(created)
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
    allAreas = config.areas
    chips = config.areas.prefix(Self.suggestions).map { Chip(id: $0.id, label: $0.label, name: $0.name, on: false) }
    phase = .card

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
      // Cancel: what has not gone yet stays here, and is thrown away.
      if stopSending { break }
      guard let prepared = made[picture.id] else { continue }
      if limited {
        // The day's limit refused the one before: the rest would be refused the same way.
        pictureStates[picture.id] = .limit
        continue
      }
      let sent = await api.createPicture(id: picture.id, picture: prepared, type: picture.type, capturedAt: picture.captured_at, timezone: picture.timezone, batchId: picture.batch_id)
      switch sent {
      case .ok(let created):
        // Scribe's own suggestions for the first picture take the place of the first guesses.
        if index == 0, !finished { heard(created) }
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
    // The phone's own work always ends; the sending gets a few seconds more after Send.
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
          if await api.settle(id: picture.id, areaIds: areas, note: typed, newArea: newArea) {
            ShareStore.dropPicture(id: picture.id)
          } else {
            picture.area_ids = areas
            picture.note = typed
            Self.wish(&picture, newArea)
            ShareStore.keep(picture)
          }
        } else {
          ShareStore.dropPicture(id: picture.id)
        }
      case .waiting, .later:
        waiting += 1
        picture.area_ids = touched ? chosen : []
        picture.note = typed
        Self.wish(&picture, newArea)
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
        names = pictures.count == 1 ? (firstFiled ?? []).compactMap { id in areaName(id) } : []
      }
      show(.saved(Self.where(names + [newArea?.name].compactMap { $0 })))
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
        Self.wish(&picture, newArea)
        ShareStore.keep(picture)
      }
    }
  }

  /// Cancel with pictures on the card: each that reached Scribe is taken back, and the rest are not sent.
  private func takeBackPictures() async {
    guard let api else { return close() }
    stopSending = true
    await wait(upTo: 30) { self.picturesKept }
    await wait(upTo: Self.pictureWait) { self.picturesSent }
    for var picture in pictures {
      switch pictureStates[picture.id] ?? .waiting {
      case .inScribe:
        if await api.cancel(id: picture.id) {
          ShareStore.dropPicture(id: picture.id)
        } else {
          picture.cancelled = true
          ShareStore.keep(picture)
        }
      case .waiting where picturesSent:
        // Never sent.
        ShareStore.dropPicture(id: picture.id)
      case .waiting, .later:
        // It may have reached Scribe without an answer: the app takes it back if it did.
        picture.cancelled = true
        ShareStore.keep(picture)
      case .refused, .limit:
        ShareStore.dropPicture(id: picture.id)
      }
    }
    show(.message("Not saved"))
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
    case .saved, .message: linger()
    case .card, .loading: break
    }
  }

  // ------------------------------------------------------------------ the person's moves

  func toggle(_ id: String) {
    guard phase == .card, let at = chips.firstIndex(where: { $0.id == id }) else { return }
    // Scribe files a save in at most five Areas, the new one included.
    if !chips[at].on, chosen.count + (newArea == nil ? 0 : 1) >= Self.maxAreas { return refuse() }
    touched = true
    chips[at].on.toggle()
    // A chip toggled: a light tap (PRD section 9).
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
  }

  /// From More…: an Area not among the chips joins them, chosen; one already there is toggled.
  func pick(_ area: ShareArea) {
    guard phase == .card else { return }
    if chips.contains(where: { $0.id == area.id }) { return toggle(area.id) }
    if chosen.count + (newArea == nil ? 0 : 1) >= Self.maxAreas { return refuse() }
    touched = true
    chips.append(Chip(id: area.id, label: area.label, name: area.name, on: true))
    UIImpactFeedbackGenerator(style: .light).impactOccurred()
  }

  func isChosen(_ id: String) -> Bool { chips.contains { $0.id == id && $0.on } }

  /// New Area…: the name field opens, with Scribe's own name for one when it has one.
  func startNewArea() {
    guard phase == .card else { return }
    showingMore = false
    naming = true
    if newAreaName.isEmpty, let proposal { newAreaName = proposal.name }
  }

  func dropNewArea() {
    naming = false
    newAreaName = ""
  }

  /// Send, Return in the note, or a tap beside the card.
  func send() {
    guard phase == .card, !finished else { return }
    finished = true
    Task { await settle() }
  }

  /// Cancel: the save is taken back, and the pill says so.
  func cancel() {
    guard phase == .card, !finished else { return }
    finished = true
    Task { await takeBack() }
  }

  private func refuse() {
    UINotificationFeedbackGenerator().notificationOccurred(.warning)
    UIAccessibility.post(notification: .announcement, argument: "Up to \(Self.maxAreas) Areas")
  }

  /// Scribe has answered for the save (the first picture, when there are several).
  private func heard(_ created: Created) {
    if let areas = created.areas { allAreas = areas }
    if let proposed = created.triage?.new_area {
      proposal = proposed
      if naming, newAreaName.isEmpty { newAreaName = proposed.name }
    }
    // Once the chips have been touched they are the person's, and stay as they are.
    guard !touched else { return }
    let wanted = created.area_ids + ((created.triage?.areas ?? []).map { $0.area_id })
    var seen = Set<String>()
    let suggested = wanted.filter { seen.insert($0).inserted }.compactMap { id in allAreas.first { $0.id == id } }.prefix(Self.suggestions)
    if !suggested.isEmpty {
      chips = suggested.map { Chip(id: $0.id, label: $0.label, name: $0.name, on: created.area_ids.contains($0.id)) }
    } else {
      chips = allAreas.prefix(Self.suggestions).map { Chip(id: $0.id, label: $0.label, name: $0.name, on: false) }
    }
  }

  /// The card was pulled away before it finished: what was chosen is not lost.
  func leave() {
    if isPictures {
      guard !finished else { return }
      finished = true
      return leavePictures()
    }
    guard !finished, var link = kept else { return }
    finished = true
    link.area_ids = touched ? chosen : []
    link.note = typed
    Self.wish(&link, newArea)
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

  /// The new Area named on the card, if one is. Its emoji is Scribe's for that name, or a folder.
  private var newArea: NewArea? {
    guard naming else { return nil }
    let name = String(newAreaName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.areaNameMax)).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else { return nil }
    let emoji = proposal.flatMap { $0.name.lowercased() == name.lowercased() ? $0.emoji : nil } ?? "📁"
    return NewArea(name: name, emoji: emoji)
  }

  private func needsSettling(filed: [String]) -> Bool {
    typed != nil || newArea != nil || (touched && Set(chosen) != Set(filed))
  }

  private func areaName(_ id: String) -> String? {
    chips.first { $0.id == id }?.name ?? allAreas.first { $0.id == id }?.name
  }

  private static func wish(_ link: inout KeptLink, _ newArea: NewArea?) {
    link.new_area_name = newArea?.name
    link.new_area_emoji = newArea?.emoji
  }

  private static func wish(_ picture: inout KeptPicture, _ newArea: NewArea?) {
    picture.new_area_name = newArea?.name
    picture.new_area_emoji = newArea?.emoji
  }

  private func settle() async {
    if isPictures { return await settlePictures() }
    guard var link = kept, let api else { return close() }
    let sent = await creating?.value ?? .later
    var names = chips.filter(\.on).map(\.name)
    let made = newArea

    switch sent {
    case .ok(let created):
      if needsSettling(filed: created.area_ids) {
        // Untouched chips leave the filing to Scribe; only the note and a new Area are added then.
        let areas = touched ? chosen : created.area_ids
        if await api.settle(id: link.id, areaIds: areas, note: typed, newArea: made) {
          ShareStore.drop(id: link.id)
        } else {
          link.area_ids = areas
          link.note = typed
          Self.wish(&link, made)
          ShareStore.keep(link)
        }
      } else {
        ShareStore.drop(id: link.id)
      }
      if !touched { names = created.area_ids.compactMap { id in areaName(id) } }
      show(.saved(Self.where(names + [made?.name].compactMap { $0 })))
    case .later:
      link.area_ids = chosen
      link.note = typed
      Self.wish(&link, made)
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

  /// Cancel with a link on the card. Kept on the phone and marked when Scribe cannot be told now.
  private func takeBack() async {
    if isPictures { return await takeBackPictures() }
    guard var link = kept, let api else { return close() }
    switch await creating?.value ?? .later {
    case .ok:
      if await api.cancel(id: link.id) {
        ShareStore.drop(id: link.id)
      } else {
        link.cancelled = true
        ShareStore.keep(link)
      }
    case .later:
      // It may have reached Scribe without an answer: the app takes it back if it did, and never sends it.
      link.cancelled = true
      ShareStore.keep(link)
    case .refused, .limit:
      ShareStore.drop(id: link.id)
    }
    show(.message("Not saved"))
  }

  private func end(with text: String) {
    finished = true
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
