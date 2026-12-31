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

/// A chip that does something rather than choose an Area: More… and New Area….
private struct ActionChip: View {
  let label: String
  let symbol: String
  let open: Bool
  let press: () -> Void

  var body: some View {
    Button(action: press) {
      HStack(spacing: 5) {
        Image(systemName: symbol).font(.system(size: 12, weight: .semibold)).accessibilityHidden(true)
        Text(label).font(sized(14, .medium)).lineLimit(1)
      }
      .foregroundStyle(open ? Ink.accent : Ink.t2)
      .padding(.horizontal, 12)
      .frame(minHeight: 36)
      .overlay(Capsule().strokeBorder(Color.white.opacity(0.22), lineWidth: 1))
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(PressStyle())
    .padding(.vertical, -4)
    .accessibilityLabel(label)
    .accessibilityAddTraits(open ? [.isSelected] : [])
  }
}

/// More…: every Area, ticked when it is chosen, in a short list that scrolls.
private struct AreaList: View {
  @ObservedObject var model: ShareModel

  var body: some View {
    ScrollView {
      VStack(spacing: 0) {
        ForEach(Array(model.allAreas.enumerated()), id: \.element.id) { index, area in
          Button { model.pick(area) } label: {
            HStack(spacing: 10) {
              Text(area.emoji).font(sized(17))
              Text(area.name).font(sized(15.5)).foregroundStyle(Ink.t1).lineLimit(1)
              Spacer(minLength: 0)
              if model.isChosen(area.id) {
                Image(systemName: "checkmark").font(.system(size: 13, weight: .bold)).foregroundStyle(Ink.accent).accessibilityHidden(true)
              }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
          }
          .buttonStyle(PressStyle())
          .overlay(alignment: .top) {
            if index > 0 { Rectangle().fill(Color.white.opacity(0.08)).frame(height: 0.5).padding(.leading, 14) }
          }
          .accessibilityLabel(area.name)
          .accessibilityAddTraits(model.isChosen(area.id) ? [.isSelected] : [])
        }
      }
    }
    .frame(maxHeight: 196)
    .background(Ink.field, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
    .padding(.top, 10)
    .accessibilityElement(children: .contain)
    .accessibilityLabel("Every Area")
  }
}

private struct Card: View {
  @ObservedObject var model: ShareModel
  @FocusState private var focus: Field?

  private enum Field { case note, area }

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
      }

      // Scribe's suggestions, then More… and New Area…; the row scrolls when they do not fit.
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(model.chips) { chip in
            ChipButton(chip: chip) { model.toggle(chip.id) }
          }
          if !model.allAreas.isEmpty {
            ActionChip(label: "More…", symbol: "chevron.down", open: model.showingMore) {
              focus = nil
              model.showingMore.toggle()
            }
          }
          if !model.naming {
            ActionChip(label: "New Area…", symbol: "plus", open: false) {
              model.startNewArea()
              focus = .area
            }
          }
        }
        .padding(.vertical, 4)
      }
      .padding(.top, 10)
      .accessibilityElement(children: .contain)
      .accessibilityLabel("Areas")

      if model.showingMore { AreaList(model: model) }

      if model.naming {
        HStack(spacing: 8) {
          Image(systemName: "plus.circle.fill").foregroundStyle(Ink.accent).accessibilityHidden(true)
          TextField("", text: $model.newAreaName, prompt: Text("New Area name").foregroundColor(Ink.t3))
            .font(sized(15.5))
            .foregroundStyle(Ink.t1)
            .tint(Ink.accent)
            .focused($focus, equals: .area)
            .submitLabel(.done)
            .onSubmit { focus = nil }
            .textInputAutocapitalization(.words)
            .onChange(of: model.newAreaName) { text in
              if text.count > ShareModel.areaNameMax { model.newAreaName = String(text.prefix(ShareModel.areaNameMax)) }
            }
            .accessibilityLabel("New Area name")
          Button {
            focus = nil
            model.dropNewArea()
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(Ink.t3).frame(width: 44, height: 44)
          }
          .accessibilityLabel("No new Area")
        }
        .padding(.leading, 12)
        .frame(minHeight: 46)
        .background(Ink.field, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .padding(.top, 10)
      }

      TextField("", text: $model.note, prompt: Text("Add context (optional)").foregroundColor(Ink.t3))
        .font(sized(15.5))
        .foregroundStyle(Ink.t1)
        .tint(Ink.accent)
        .focused($focus, equals: .note)
        .submitLabel(.send)
        .onSubmit { model.send() }
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
        .background(Ink.field, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .padding(.top, 10)
        .accessibilityLabel("Add context")

      // The card waits for one of these (M17). Cancel takes the save back; Send keeps it as chosen.
      HStack(spacing: 10) {
        Button(action: model.cancel) {
          Text("Cancel")
            .font(sized(16, .semibold))
            .foregroundStyle(Ink.t1)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Ink.field, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityHint("Takes the save back")
        Button(action: model.send) {
          Text("Send")
            .font(sized(16, .semibold))
            .foregroundStyle(Ink.onAccent)
            .frame(maxWidth: .infinity, minHeight: 46)
            .background(Ink.accent, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        }
        .buttonStyle(PressStyle())
        .accessibilityHint("Keeps the save in the Areas chosen")
      }
      .padding(.top, 12)
    }
    .padding(EdgeInsets(top: 16, leading: 16, bottom: 14, trailing: 16))
    .modifier(DarkGlass(radius: 30))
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
