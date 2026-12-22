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
  @Environment(Model.self) private var model
  @Environment(\.scenePhase) private var phase
  @State private var feed = Feed.home
  @State private var reading: Reading?
  #if os(macOS)
    @Environment(\.openWindow) private var openWindow
  #endif

  var body: some View {
    @Bindable var model = model
    TabView(selection: $feed) {
      ForEach(Feed.allCases, id: \.self) { feed in
        Tab(feed.title, systemImage: feed.symbol, value: feed) {
          NavigationStack {
            FeedView(feed: feed)
              .navigationDestination(for: AuthorLink.self) { AuthorView(id: $0.id) }
          }
        }
      }
    }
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
      if phase == .active { Task { await model.refresh() } }
    }
  }

  private func open(_ book: String, _ list: [String]) {
    let reading = Reading(id: .init(book: book, list: list))
    #if os(macOS)
      openWindow(id: "reader", value: reading.id)
    #else
      self.reading = reading
    #endif
  }
}

/// Opens a book, given the list it was chosen from.
struct OpenBook {
  var action: (String, [String]) -> Void = { _, _ in }
  func callAsFunction(_ book: String, from list: [Book]) { action(book, list.map(\.id)) }
}
extension EnvironmentValues {
  @Entry var openBook = OpenBook()
}
struct AuthorLink: Hashable {
  let id: String
}
