import SwiftUI

/// Passages loaded so far, a few ahead of the reader.
@MainActor @Observable
private final class Passages {
  private(set) var all: [Passage] = []
  private(set) var ended = false
  private(set) var failure: String?
  private var stream: Shorts?
  private var loading = false
  private var wanted = 0

  func fill(to count: Int, with model: Model) async {
    wanted = count
    guard !loading, !ended, failure == nil else { return }
    loading = true
    defer { loading = false }
    do {
      let stream: Shorts
      if let started = self.stream {
        stream = started
      } else {
        stream = try await model.work { $0.shorts() }
        self.stream = stream
      }
      while all.count < wanted {
        guard let passage = try await model.work({ _ in try stream.next() }) else {
          ended = true
          return
        }
        all.append(passage)
      }
    } catch {
      failure = error.text
    }
  }

  func retry() { failure = nil }

  func restart() {
    (stream, all, ended) = (nil, [], false)
  }
}

struct ShortsView: View {
  /// On phones a passage takes the whole screen, so it needs its own way out.
  let fillsScreen: Bool
  let leave: () -> Void
  @Environment(Model.self) private var model
  @Environment(\.accessibilityReduceMotion) private var reducesMotion
  @State private var passages = Passages()
  @State private var position: Int? = 0

  private struct Request: Equatable {
    var position: Int
    var stopped: Bool
  }

  private var current: Int { position ?? 0 }
  private var passage: Passage? {
    passages.all.indices.contains(current) ? passages.all[current] : nil
  }
  private var hasMessage: Bool { passages.ended || passages.failure != nil }

  var body: some View {
    GeometryReader { proxy in
      let insets = fillsScreen ? proxy.safeAreaInsets : EdgeInsets()
      let height = proxy.size.height + (fillsScreen ? insets.top + insets.bottom : -32)
      let hasRoomBeside = !fillsScreen && proxy.size.width >= 660
      slides(height: max(1, height), insets: insets)
        .frame(maxWidth: fillsScreen ? .infinity : 480)
        .frame(height: max(1, height))
        .clipShape(.rect(cornerRadius: fillsScreen ? 0 : 24))
        .overlay(alignment: .trailing) {
          if hasRoomBeside { sideControls.offset(x: 72) }
        }
        .overlay(alignment: .top) {
          if !hasRoomBeside { topControls.padding(.top, insets.top) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .ignoresSafeArea(edges: fillsScreen ? .all : [])
    }
    .background(Color.paper)
    .background { keys }
    .overlay { if passages.all.isEmpty && !hasMessage { ProgressView() } }
    .navigationTitle("쇼츠")
    #if os(iOS)
      .toolbar(fillsScreen ? .hidden : .automatic, for: .navigationBar, .tabBar)
    #endif
    .task(id: Request(position: current, stopped: hasMessage)) {
      await passages.fill(to: current + 4, with: model)
    }
  }

  private func slides(height: CGFloat, insets: EdgeInsets) -> some View {
    ScrollView {
      LazyVStack(spacing: 0) {
        ForEach(0..<passages.all.count + (hasMessage ? 1 : 0), id: \.self) { n in
          Group {
            if n < passages.all.count {
              PassageView(
                passage: passages.all[n], number: n, topRoom: fillsScreen ? 60 : 56)
            } else {
              message
            }
          }
          .padding(insets)
          .frame(maxWidth: .infinity)
          .frame(height: height)
          .background { PassageBackground(hue: hue(n)) }
        }
      }
      .scrollTargetLayout()
    }
    .scrollTargetBehavior(.paging)
    .scrollPosition(id: $position)
    // `hidden` still shows them to someone with a mouse.
    .scrollIndicators(.never)
  }

  private func hue(_ n: Int) -> UInt32? {
    passages.all.indices.contains(n) ? passages.all[n].hue : nil
  }

  private var message: some View {
    VStack(spacing: 16) {
      if let failure = passages.failure {
        Text("다음 대목을 불러오지 못했어요.\n\(failure)").multilineTextAlignment(.center)
        Button("다시 시도") { passages.retry() }.buttonStyle(.bordered)
      } else if passages.all.isEmpty {
        Text("아직 보여 줄 대목이 없어요.")
      } else {
        Text("준비한 대목을 모두 봤어요.")
        Button("처음부터 다시 보기") {
          passages.restart()
          position = 0
        }
        .buttonStyle(.bordered)
      }
    }
    .padding(24)
  }

  // MARK: Controls

  private var isSaved: Bool {
    // Reading the version makes this follow changes.
    guard let passage, model.version >= 0 else { return false }
    return model.engine.isSaved(id: passage.book.id)
  }

  @ViewBuilder private var actions: some View {
    if let passage {
      Button(isSaved ? "저장 취소" : "저장하기", systemImage: isSaved ? "bookmark.fill" : "bookmark") {
        model.toggleSaved(passage.book)
      }
      ShareLink("공유", item: model.link(passage))
    }
  }

  private var topControls: some View {
    HStack {
      if fillsScreen {
        Button("쇼츠 나가기", systemImage: "chevron.left", action: leave)
          .frame(width: 44, height: 44)
          .contentShape(.rect)
          .accessibilityIdentifier("leave")
      }
      Spacer()
      Menu {
        actions
      } label: {
        Label("대목 메뉴", systemImage: "ellipsis")
          .rotationEffect(.degrees(90))
          .frame(width: 44, height: 44)
          .contentShape(.rect)
      }
      .menuIndicator(.hidden)
      .fixedSize()
      .disabled(passage == nil)
    }
    .labelStyle(.iconOnly)
    .buttonStyle(.plain)
    .font(.title3)
    .foregroundStyle(Color.ink)
    .padding(.horizontal, 10)
    .padding(.top, 6)
  }

  private var sideControls: some View {
    VStack(spacing: 12) {
      Group {
        Button("이전 대목", systemImage: "chevron.up") { go(-1) }
          .disabled(current == 0)
        Button("다음 대목", systemImage: "chevron.down") { go(1) }
          .accessibilityIdentifier("next-passage")
        Divider().frame(width: 20)
        actions
      }
      .buttonStyle(RoundButton())
    }
    .labelStyle(.iconOnly)
  }

  private var keys: some View {
    ZStack {
      Button("다음 대목") { go(1) }.keyboardShortcut(.downArrow, modifiers: [])
      Button("이전 대목") { go(-1) }.keyboardShortcut(.upArrow, modifiers: [])
    }
    .opacity(0)
    .accessibilityHidden(true)
  }

  private func go(_ step: Int) {
    let last = passages.all.count - (hasMessage ? 0 : 1)
    withAnimation(reducesMotion ? nil : .smooth(duration: 0.35)) {
      position = max(0, min(last, current + step))
    }
  }
}

private struct RoundButton: ButtonStyle {
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.title3)
      .foregroundStyle(Color.ink)
      .frame(width: 48, height: 48)
      .background(Color.chip, in: .circle)
      .contentShape(.circle)
      .opacity(!isEnabled ? 0.35 : configuration.isPressed ? 0.6 : 1)
  }
}

private struct PassageBackground: View {
  let hue: UInt32?
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    if let hue {
      scheme == .dark
        ? Color(hue: hue, saturation: 0.34, lightness: 0.14)
        : Color(hue: hue, saturation: 0.40, lightness: 0.94)
    } else {
      Color.chip
    }
  }
}

private struct PassageView: View {
  let passage: Passage
  let number: Int
  let topRoom: CGFloat
  @Environment(Model.self) private var model
  @Environment(\.openBook) private var openBook
  @Environment(\.colorScheme) private var scheme

  /// Short passages get larger type.
  private var size: CGFloat {
    switch passage.text.utf16.count {
    case ...90: 29
    case ...130: 26
    default: 23
    }
  }
  private var quiet: Color {
    scheme == .dark
      ? Color(hue: passage.hue, saturation: 0.18, lightness: 0.74)
      : Color(hue: passage.hue, saturation: 0.20, lightness: 0.34)
  }

  var body: some View {
    // Reading the version makes this follow changes.
    let book = (model.version >= 0 ? model.engine.book(id: passage.book.id) : nil) ?? passage.book
    VStack(spacing: 20) {
      Text(passage.text)
        .font(.custom(BookFont.name, size: size))
        .lineSpacing(size * 0.6)
        .minimumScaleFactor(0.5)
        .foregroundStyle(Color.ink)
        .frame(maxWidth: 560, maxHeight: .infinity, alignment: .leading)
        .accessibilityIdentifier("passage-\(number)")
      HStack(spacing: 12) {
        CoverView(book: book).frame(width: 44)
        VStack(alignment: .leading, spacing: 3) {
          Text(book.title).font(.subheadline.weight(.semibold)).lineLimit(2)
            .foregroundStyle(Color.ink)
          HStack(spacing: 6) {
            NavigationLink(book.author, value: AuthorLink(id: book.authorId))
              .buttonStyle(.plain)
            Text("\(book.genre) · \(book.minutes)분")
          }
          .font(.footnote)
          .foregroundStyle(quiet)
          .lineLimit(1)
        }
        Spacer(minLength: 0)
        Button(book.progress == nil ? "읽기" : "이어 읽기") {
          openBook(passage, isBeingRead: book.progress != nil)
        }
        .buttonStyle(.plain)
        .font(.subheadline.weight(.semibold))
        .foregroundStyle(Color.onBrand)
        .padding(.horizontal, 18)
        .frame(minHeight: 44)
        .background(Color.brand, in: .capsule)
        .contentShape(.capsule)
        .fixedSize()
        .accessibilityIdentifier("read-\(number)")
      }
      .frame(maxWidth: 560)
    }
    .padding(EdgeInsets(top: topRoom, leading: 26, bottom: 20, trailing: 26))
  }
}

extension Color {
  /// As in CSS. SwiftUI only takes brightness.
  fileprivate init(hue: UInt32, saturation: Double, lightness: Double) {
    let brightness = lightness + saturation * min(lightness, 1 - lightness)
    self.init(
      hue: Double(hue) / 360, saturation: 2 * (1 - lightness / brightness), brightness: brightness)
  }
}
