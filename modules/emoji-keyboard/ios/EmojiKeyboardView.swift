import ExpoModulesCore
import UIKit

/// A text field that asks for the emoji keyboard instead of the letters.
final class EmojiField: UITextField {
  /// The emoji keyboard, when the person has it turned on (it is by default). Without it the usual keyboard shows.
  override var textInputMode: UITextInputMode? {
    UITextInputMode.activeInputModes.first { $0.primaryLanguage == "emoji" } ?? super.textInputMode
  }

  /// With no identifier iOS brings back the keyboard that was last used and never asks for the mode above.
  override var textInputContextIdentifier: String? { "" }

  // The field is never seen, so it has no caret and no Paste menu.
  override func caretRect(for position: UITextPosition) -> CGRect { .zero }
  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }
}

/// Brings up the system emoji keyboard and reports the one emoji that is picked. It draws nothing.
class EmojiKeyboardView: ExpoView, UITextFieldDelegate {
  let onEmoji = EventDispatcher()
  let onClose = EventDispatcher()
  private let field = EmojiField()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    field.delegate = self
    field.autocorrectionType = .no
    field.spellCheckingType = .no
    field.keyboardAppearance = .dark
    field.textColor = .clear
    field.tintColor = .clear
    field.isAccessibilityElement = false
    field.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(field)
  }

  func open() {
    field.text = ""
    field.becomeFirstResponder()
  }

  func close() {
    field.resignFirstResponder()
  }

  /// Each key is a choice, not text: one emoji is reported and the keyboard leaves; anything else is dropped.
  func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange, replacementString string: String) -> Bool {
    if string.count == 1, let character = string.first, character.isEmojiPicture {
      onEmoji(["emoji": string])
      textField.resignFirstResponder()
    }
    return false
  }

  func textFieldShouldReturn(_ textField: UITextField) -> Bool {
    textField.resignFirstResponder()
    return false
  }

  func textFieldDidEndEditing(_ textField: UITextField) {
    onClose()
  }
}

private extension Character {
  /// One emoji as people see it. Digits, # and * carry the emoji property too, but they are text
  /// until a selector or a keycap follows them, so a lone scalar must be drawn as a picture by default.
  var isEmojiPicture: Bool {
    guard let first = unicodeScalars.first else { return false }
    return first.properties.isEmojiPresentation || (first.properties.isEmoji && unicodeScalars.count > 1)
  }
}
