import Foundation
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// What the card does (PRD 6.14). The link is kept on the phone first and sent at once. The card
// shows two Areas, the first chosen when Scribe is sure, and a field for context. A bar runs for
// two seconds; when it is out the choices are settled, a pill says where the save went, and the
// card closes. The bar stops while the field has focus.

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
    guard let shared = await Self.firstLink(in: items) else { return end(with: "Scribe saves links from here") }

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
