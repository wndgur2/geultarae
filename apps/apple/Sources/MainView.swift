import SwiftUI

extension Feed: CaseIterable {
  public static let allCases: [Feed] = [.home, .latest, .following, .history, .library]
  var title: String {
    switch self {
    case .home: "홈"
    case .latest: "최신"
    case .following: "구독"
    case .history: "읽은 기록"
    case .library: "저장함"
    }
  }
  var symbol: String {
    switch self {
    case .home: "house"
    case .latest: "sparkles"
    case .following: "person.2"
    case .history: "clock.arrow.circlepath"
    case .library: "bookmark"
    }
  }
  var emptyText: String {
    switch self {
    case .following: "작가 이름을 누르고 구독하면 새 책을 여기서 볼 수 있어요."
    case .history: "읽은 글이 여기에 표시돼요."
    case .library: "다음에 읽고 싶은 글의 저장 아이콘을 눌러 보세요."
    case .home, .latest: "이 조건에 맞는 글이 없어요."
    }
  }
}

struct MainView: View {
  private enum Screen: Hashable {
    case feed(Feed)
    case shorts
    /// History and library together, because an iPhone has room for five tabs.
    case shelf
  }

  @Environment(Model.self) private var model
  @Environment(\.scenePhase) private var phase
  @AppStorage("theme") private var theme = Theme.automatic
  @State private var screen = Screen.feed(.home)
  @State private var beforeShorts = Screen.feed(.home)
  @State private var shelf = Feed.history
  @State private var reading: Reading?
  #if os(macOS)
    @Environment(\.openWindow) private var openWindow
    private let isPhone = false
  #else
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.verticalSizeClass) private var height
    private var isPhone: Bool { width == .compact || height == .compact }
  #endif

  var body: some View {
    @Bindable var model = model
    TabView(selection: $screen) {
      tab(.home)
      Tab("쇼츠", systemImage: "square.stack", value: Screen.shorts) {
        stack { ShortsView(fillsScreen: isPhone) { screen = beforeShorts } }
      }
      tab(.latest)
      tab(.following)
      if isPhone {
        Tab("서재", systemImage: "books.vertical", value: Screen.shelf) {
          stack { FeedView(feed: shelf, shelf: $shelf) }
        }
      } else {
        tab(.history)
        tab(.library)
      }
    }
    .onChange(of: screen) { old, new in
      if new == .shorts { beforeShorts = old }
    }
    .onChange(of: isPhone) { screen = moved(screen) }
    .tabViewStyle(.sidebarAdaptable)
    .tint(.brand)
    .environment(\.openBook, OpenBook(action: open))
    #if os(iOS)
      .fullScreenCover(item: $reading, onDismiss: model.changed) { ReaderView(start: $0.id) }
    #else
      // Books have their own windows, and closing one leaves new progress to show.
      .onReceive(NotificationCenter.default.publisher(for: NSWindow.willCloseNotification)) { _ in
        model.changed()
      }
    #endif
    .alert("알림", isPresented: .constant(model.notice != nil), presenting: model.notice) { _ in
      Button("확인") { model.notice = nil }
    } message: {
      Text($0)
    }
    .task {
      guard !BookFont.isReady else { return }
      await BookFont.load()
      if BookFont.isReady { model.changed() }
    }
    .onChange(of: phase, initial: true) {
      theme.apply()
      if phase == .active { Task { await model.refresh() } }
    }
    .onChange(of: theme) { theme.apply() }
  }

  private func tab(_ feed: Feed) -> some TabContent<Screen> {
    Tab(feed.title, systemImage: feed.symbol, value: Screen.feed(feed)) {
      stack { FeedView(feed: feed) }
    }
  }

  private func stack<Content: View>(_ content: () -> Content) -> some View {
    NavigationStack {
      content().navigationDestination(for: AuthorLink.self) { AuthorView(id: $0.id) }
    }
  }

  /// The same screen after the tabs changed with the size of the window.
  private func moved(_ screen: Screen) -> Screen {
    switch screen {
    case .feed(.history) where isPhone, .feed(.library) where isPhone:
      if case .feed(let feed) = screen { shelf = feed }
      return .shelf
    case .shelf where !isPhone: return .feed(shelf)
    default: return screen
    }
  }

  private func open(_ id: Reading.ID) {
    let reading = Reading(id: id)
    #if os(macOS)
      openWindow(id: "reader", value: reading.id)
    #else
      self.reading = reading
    #endif
  }
}

struct OpenBook {
  var action: (Reading.ID) -> Void = { _ in }

  /// Opens a book, given the list it was chosen from.
  func callAsFunction(_ book: String, from list: [Book]) {
    action(.init(book: book, list: list.map(\.id)))
  }

  /// Opens a book at a passage, but never loses the place of one being read.
  func callAsFunction(_ passage: Passage, isBeingRead: Bool) {
    let place = Reading.Place(part: passage.part, paragraph: passage.paragraph)
    action(.init(book: passage.book.id, list: [], place: isBeingRead ? nil : place))
  }
}
extension EnvironmentValues {
  @Entry var openBook = OpenBook()
}
struct AuthorLink: Hashable {
  let id: String
}
