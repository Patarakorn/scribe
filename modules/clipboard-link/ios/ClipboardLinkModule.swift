import ExpoModulesCore
import UIKit

public class ClipboardLinkModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ClipboardLink")

    /// True when the clipboard holds a web link: copied as a link (Safari's Copy), or as words
    /// that read like one (most apps' "Copy link"). Only the kind of thing is asked for, never
    /// what it says, so iOS shows neither "Allow Paste?" nor its "pasted from" notice.
    AsyncFunction("hasLink") { (promise: Promise) in
      let board = UIPasteboard.general
      if board.hasURLs {
        promise.resolve(true)
        return
      }
      guard board.hasStrings else {
        promise.resolve(false)
        return
      }
      let wanted: Set<UIPasteboard.DetectionPattern> = [.probableWebURL]
      board.detectPatterns(for: wanted) { result in
        switch result {
        case .success(let found):
          promise.resolve(found.contains(.probableWebURL))
        case .failure:
          promise.resolve(false)
        }
      }
    }
    .runOnQueue(.main)
  }
}
