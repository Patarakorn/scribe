import SwiftUI
import UIKit

/// What iOS opens when Scribe is chosen in a share sheet: a clear screen with the card at its foot.
final class ShareViewController: UIViewController {
  private let model = ShareModel()

  override func viewDidLoad() {
    super.viewDidLoad()
    // Almost clear, not clear: iOS gives an extension no touches where its screen is fully see-through,
    // and a tap beside the card has to arrive (see `tapped`).
    view.backgroundColor = UIColor.black.withAlphaComponent(0.02)
    overrideUserInterfaceStyle = .dark

    let host = UIHostingController(rootView: ShareScreen(model: model))
    host.view.backgroundColor = .clear
    host.view.translatesAutoresizingMaskIntoConstraints = false
    addChild(host)
    view.addSubview(host.view)
    NSLayoutConstraint.activate([
      host.view.topAnchor.constraint(equalTo: view.topAnchor),
      host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
    ])
    host.didMove(toParent: self)

    // A tap beside the card is "that's fine": it settles at once.
    let beside = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
    beside.cancelsTouchesInView = false
    view.addGestureRecognizer(beside)

    model.onClose = { [weak self] in
      self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
    let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
    Task { await model.start(items: items) }
  }

  /// From iOS 26 the sheet iOS puts a share extension in has a filled backing, which would hide the app
  /// the link was shared from. The card is meant to float over that app, so every view between ours and
  /// the window is made clear (plain `superview` and `backgroundColor`, nothing private).
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    var above = view.superview
    while let next = above {
      if next.backgroundColor != .clear { next.backgroundColor = .clear }
      above = next.superview
    }
  }

  @objc private func tapped(_ tap: UITapGestureRecognizer) {
    let card = model.cardFrame
    guard card != .zero, !card.contains(tap.location(in: nil)) else { return }
    model.finish()
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    model.appeared()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    model.leave()
  }
}
