import ExpoModulesCore

public class EmojiKeyboardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("EmojiKeyboard")

    View(EmojiKeyboardView.self) {
      Events("onEmoji", "onClose")

      AsyncFunction("open") { (view: EmojiKeyboardView) in
        view.open()
      }.runOnQueue(.main)

      AsyncFunction("close") { (view: EmojiKeyboardView) in
        view.close()
      }.runOnQueue(.main)
    }
  }
}
