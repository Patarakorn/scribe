import SwiftUI
import UIKit

// The card and the pill, drawn as the design's "Share · card" and "Share · result" boards: dark
// glass at the bottom of the screen, over the app the link was shared from.

private enum Ink {
  static let t1 = Color(red: 0xf2 / 255, green: 0xf0 / 255, blue: 0xec / 255)
  static let t2 = Color(red: 0xc4 / 255, green: 0xc0 / 255, blue: 0xbb / 255)
  static let t3 = Color(red: 0xa1 / 255, green: 0x9e / 255, blue: 0x99 / 255)
  static let accent = Color(red: 0x9d / 255, green: 0xa8 / 255, blue: 0xf5 / 255)
  static let onAccent = Color(red: 0x11 / 255, green: 0x14 / 255, blue: 0x28 / 255)
  static let soft = Color(red: 0x3b / 255, green: 0x2a / 255, blue: 0x25 / 255)
  static let field = Color.white.opacity(0.1)
  static let glassTop = Color(red: 0x33 / 255, green: 0x30 / 255, blue: 0x2c / 255).opacity(0.9)
  static let glassBottom = Color(red: 0x1c / 255, green: 0x19 / 255, blue: 0x16 / 255).opacity(0.94)
  static let solid = Color(red: 0x24 / 255, green: 0x21 / 255, blue: 0x1e / 255)
}

/// A type size that grows with the person's text size, up to half as large again.
private func sized(_ points: CGFloat, _ weight: Font.Weight = .regular) -> Font {
  .system(size: min(UIFontMetrics.default.scaledValue(for: points), points * 1.5), weight: weight)
}

/// The app's dark glass: blur with the design's gradient, or a solid surface when the person asked for less transparency or more contrast.
private struct DarkGlass: ViewModifier {
  let radius: CGFloat
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.colorSchemeContrast) private var contrast

  func body(content: Content) -> some View {
    let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
    let plain = reduceTransparency || contrast == .increased
    content
      .background {
        if plain {
          Ink.solid
        } else {
          ZStack {
            Rectangle().fill(.ultraThinMaterial)
            LinearGradient(colors: [Ink.glassTop, Ink.glassBottom], startPoint: .top, endPoint: .bottom)
          }
        }
      }
      .clipShape(shape)
      .overlay {
        if contrast == .increased {
          shape.strokeBorder(Color.white.opacity(0.62), lineWidth: 1.5)
        } else {
          shape.strokeBorder(LinearGradient(colors: [Color.white.opacity(0.24), Color.white.opacity(0.1), Color.white.opacity(0.1)], startPoint: .top, endPoint: .bottom), lineWidth: 0.5)
        }
      }
      .shadow(color: .black.opacity(0.32), radius: 14, x: 0, y: 10)
  }
}

/// The two seconds, running out from right to left.
private struct Bar: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var left: CGFloat = 1

  var body: some View {
    Rectangle()
      .fill(Color.white.opacity(0.5))
      .frame(height: 3)
      .scaleEffect(x: left, y: 1, anchor: .leading)
      // With Reduce Motion the bar stays as it is; the card still saves when the two seconds are up.
      .onAppear {
        guard !reduceMotion else { return }
        withAnimation(.linear(duration: ShareModel.seconds)) { left = 0 }
      }
      .accessibilityHidden(true)
  }
}

private struct ChipButton: View {
  let chip: Chip
  let press: () -> Void

  var body: some View {
    Button(action: press) {
      Text(chip.label)
        .font(sized(14, .medium))
        .lineLimit(1)
        .foregroundStyle(chip.on ? Ink.accent : Ink.t2)
        .padding(.horizontal, 13)
        .frame(minHeight: 36)
        .background(chip.on ? Ink.soft : Ink.field, in: Capsule())
        // The chip is 36 pt tall; the touch area is 44.
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }
    .buttonStyle(PressStyle())
    .padding(.vertical, -4)
    .accessibilityLabel(chip.name)
    .accessibilityAddTraits(chip.on ? [.isSelected] : [])
  }
}

private struct PressStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    Pressed(configuration: configuration)
  }

  /// With Reduce Motion nothing shrinks: the button only brightens under the finger, at once.
  private struct Pressed: View {
    let configuration: Configuration
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
      configuration.label
        .scaleEffect(configuration.isPressed && !reduceMotion ? 0.955 : 1)
        .brightness(configuration.isPressed ? 0.08 : 0)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.12), value: configuration.isPressed)
    }
  }
}

private struct Card: View {
  @ObservedObject var model: ShareModel
  @FocusState private var typing: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 12) {
        Image("ScribeMark")
          .resizable()
          .frame(width: 42, height: 42)
          .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 1) {
          Text("Saved to Scribe").font(sized(17, .semibold)).foregroundStyle(Ink.t1)
          Text(model.from).font(sized(13)).foregroundStyle(Ink.t2).lineLimit(1).truncationMode(.middle)
        }
        .accessibilityElement(children: .combine)
        Spacer(minLength: 0)
        Image(systemName: "checkmark")
          .font(.system(size: 11, weight: .bold))
          .foregroundStyle(Ink.onAccent)
          .frame(width: 24, height: 24)
          .background(Ink.accent, in: Circle())
          .accessibilityHidden(true)
      }

      if !model.chips.isEmpty {
        HStack(spacing: 8) {
          ForEach(model.chips) { chip in
            ChipButton(chip: chip) { model.toggle(chip.id) }
          }
        }
        .padding(.top, 14)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Areas")
      }

      TextField("", text: $model.note, prompt: Text("Add context (optional)").foregroundColor(Ink.t3))
        .font(sized(15.5))
        .foregroundStyle(Ink.t1)
        .tint(Ink.accent)
        .focused($typing)
        .submitLabel(.done)
        .onSubmit { model.finish() }
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
        .background(Ink.field, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .padding(.top, 12)
        .accessibilityLabel("Add context")

      if model.untimed {
        Button(action: model.finish) {
          Text("Done")
            .font(sized(16, .semibold))
            .foregroundStyle(Ink.onAccent)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Ink.accent, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .padding(.top, 10)
      }
    }
    .padding(EdgeInsets(top: 16, leading: 16, bottom: 14, trailing: 16))
    .overlay(alignment: .bottom) {
      if let run = model.barRun { Bar().id(run) }
    }
    .modifier(DarkGlass(radius: 30))
    .onChange(of: typing) { now in
      if now { model.hold() } else { model.release() }
    }
  }
}

private struct Pill: View {
  let text: String
  let tick: Bool

  var body: some View {
    HStack(spacing: 8) {
      if tick {
        Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).accessibilityHidden(true)
      }
      Text(text).font(sized(14.5, .semibold)).lineLimit(1)
    }
    .foregroundStyle(Ink.t1)
    .padding(.leading, tick ? 14 : 18)
    .padding(.trailing, 18)
    .frame(minHeight: 44)
    .modifier(DarkGlass(radius: 22))
  }
}

/// The card's place on the screen.
private struct CardFrame: PreferenceKey {
  static var defaultValue: CGRect = .zero
  static func reduce(value: inout CGRect, nextValue: () -> CGRect) {
    let next = nextValue()
    if next != .zero { value = next }
  }
}

struct ShareScreen: View {
  @ObservedObject var model: ShareModel
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  /// The keyboard is up: the card sits close above it and not 40 pt clear of it.
  @State private var keyboard = false

  var body: some View {
    ZStack(alignment: .bottom) {
      Color.clear.accessibilityHidden(true)

      switch model.phase {
      case .loading:
        EmptyView()
      case .card:
        Card(model: model)
          // Where the card is, so that a tap beside it can be told from a tap on it (ShareViewController).
          .background(GeometryReader { box in Color.clear.preference(key: CardFrame.self, value: box.frame(in: .global)) })
          .padding(.horizontal, 12)
          .padding(.bottom, keyboard ? 12 : 40)
          .transition(rise)
      case .saved(let text):
        Pill(text: text, tick: true)
          .padding(.horizontal, 16)
          .padding(.bottom, 48)
          .transition(.opacity)
      case .message(let text):
        Pill(text: text, tick: false)
          .padding(.horizontal, 16)
          .padding(.bottom, 48)
          .transition(.opacity)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .animation(reduceMotion ? nil : .easeOut(duration: 0.26), value: model.phase)
    .onPreferenceChange(CardFrame.self) { model.cardFrame = $0 }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in keyboard = true }
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in keyboard = false }
    .preferredColorScheme(.dark)
  }

  private var rise: AnyTransition {
    reduceMotion ? .identity : .opacity.combined(with: .offset(y: 10))
  }
}
