import SwiftUI

struct FeedView: View {
  let feed: Feed
  /// Set where history and library share one tab.
  var shelf: Binding<Feed>?
  @Environment(Model.self) private var model
  @State private var books: [Book]?
  @State private var genre: String?
  @State private var query = ""
  @State private var showsAccount = false
  @State private var showsSettings = false
  @State private var showsEditor = false
  /// Signing in was only a step on the way to publishing.
  @State private var wantsToPublish = false

  private struct Request: Equatable {
    var version: Int
    var feed: Feed
    var genre: String?
    var query: String
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        if model.offline {
          Label("오프라인이에요. 열어 본 책은 계속 읽을 수 있어요.", systemImage: "wifi.slash")
            .font(.footnote)
            .foregroundStyle(Color.faint)
            .padding(.horizontal)
        }
        if let shelf {
          Picker("서재", selection: shelf) {
            Text(Feed.history.title).tag(Feed.history)
            Text(Feed.library.title).tag(Feed.library)
          }
          .pickerStyle(.segmented)
          .labelsHidden()
          .padding(.horizontal)
        }
        GenreBar(genre: $genre)
        if feed == .following { followed }
        if let books {
          if books.isEmpty {
            ContentUnavailableView(
              query.isEmpty && genre == nil ? feed.emptyText : "이 조건에 맞는 글이 없어요.",
              systemImage: feed.symbol)
          } else {
            BookGrid(books: books, removesReading: feed == .history)
          }
        }
      }
      .padding(.vertical, 8)
    }
    .background(Color.paper)
    .navigationTitle(shelf != nil ? "서재" : feed == .home ? "글타래" : feed.title)
    #if os(iOS)
      .navigationBarTitleDisplayMode(feed == .home ? .inline : .automatic)
    #endif
    .searchable(text: $query, prompt: "제목, 작가, 첫 문장 검색")
    .refreshable { await model.refresh() }
    .toolbar {
      #if os(iOS)
        if feed == .home {
          ToolbarItem(placement: .principal) {
            Image("Logo").foregroundStyle(Color.ink).accessibilityLabel("글타래")
          }
        }
      #endif
      ToolbarItem(placement: .primaryAction) {
        Button("글 올리기", systemImage: "plus") {
          if model.account.name == nil {
            wantsToPublish = true
            showsAccount = true
          } else {
            showsEditor = true
          }
        }
        .accessibilityIdentifier("publish")
      }
      ToolbarItem(placement: .primaryAction) {
        Button(model.account.name ?? "로그인", systemImage: "person.crop.circle") {
          showsAccount = true
        }
        .accessibilityIdentifier("account")
      }
      ToolbarItem(placement: .primaryAction) {
        #if os(macOS)
          SettingsLink { Label("설정", systemImage: "gearshape") }
            .accessibilityIdentifier("settings")
        #else
          Button("설정", systemImage: "gearshape") { showsSettings = true }
            .accessibilityIdentifier("settings")
        #endif
      }
    }
    .sheet(isPresented: $showsAccount) {
      if wantsToPublish && model.account.name != nil { showsEditor = true }
      wantsToPublish = false
    } content: {
      AccountView()
    }
    .sheet(isPresented: $showsEditor) { PublishSheet() }
    #if os(iOS)
      .sheet(isPresented: $showsSettings) { SettingsSheet() }
    #endif
    .task(id: Request(version: model.version, feed: feed, genre: genre, query: query)) {
      let (feed, genre, query) = (feed, genre, query)
      let found = try? await model.work { $0.feed(feed: feed, genre: genre, query: query) }
      if !Task.isCancelled { books = found }
    }
  }

  @ViewBuilder private var followed: some View {
    // Reading the version makes this follow changes.
    let authors = model.version >= 0 ? model.engine.followed() : []
    if !authors.isEmpty {
      ScrollView(.horizontal) {
        HStack(spacing: 16) {
          ForEach(authors, id: \.id) { author in
            NavigationLink(author.name, value: AuthorLink(id: author.id))
          }
        }
        .padding(.horizontal)
      }
      .scrollIndicators(.hidden)
    }
  }
}

struct GenreBar: View {
  @Binding var genre: String?
  @Environment(Model.self) private var model

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        chip("전체", nil)
        ForEach(model.engine.genres(), id: \.self) { chip($0, $0) }
      }
      .padding(.horizontal)
    }
    .scrollIndicators(.hidden)
  }

  private func chip(_ title: String, _ value: String?) -> some View {
    Button(title) { genre = value }
      .buttonStyle(.plain)
      .font(.subheadline.weight(.medium))
      .foregroundStyle(genre == value ? Color.onBrand : Color.ink)
      .padding(.horizontal, 14)
      .frame(minHeight: 36)
      .background(genre == value ? Color.brand : Color.chip, in: .capsule)
      .accessibilityAddTraits(genre == value ? .isSelected : [])
  }
}

struct BookGrid: View {
  let books: [Book]
  var removesReading = false
  @Environment(Model.self) private var model
  @Environment(\.openBook) private var openBook

  var body: some View {
    LazyVGrid(
      columns: [GridItem(.adaptive(minimum: 150, maximum: 230), spacing: 18, alignment: .top)],
      spacing: 26
    ) {
      ForEach(books, id: \.id) { book in
        VStack(alignment: .leading, spacing: 5) {
          Button {
            openBook(book.id, from: books)
          } label: {
            VStack(alignment: .leading, spacing: 10) {
              CoverView(book: book)
              Text(book.title).font(.headline).foregroundStyle(Color.ink)
                .multilineTextAlignment(.leading)
            }
            // Pictures are larger than their covers and would reach into neighbours.
            .contentShape([.interaction, .accessibility], .rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(
            "\(book.title), \(book.author), \(status(book))" + (book.views.map { ", 조회 \($0)" } ?? ""))
          .accessibilityIdentifier("book-\(book.id)")
          HStack(spacing: 6) {
            NavigationLink(book.author, value: AuthorLink(id: book.authorId))
              .buttonStyle(.plain)
              .foregroundStyle(Color.ink)
            Text(status(book))
            Spacer(minLength: 0)
            Button(
              book.saved ? "저장 취소" : "나중에 읽기",
              systemImage: book.saved ? "bookmark.fill" : "bookmark"
            ) {
              model.toggleSaved(book)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.plain)
            .foregroundStyle(Color.brand)
            .frame(minWidth: 32, minHeight: 32)
          }
          .font(.footnote)
          .foregroundStyle(Color.faint)
          .lineLimit(1)
          // Next to a long status, it would leave no room for the author.
          if let views = book.views {
            Text("조회 \(views)").font(.caption).foregroundStyle(Color.faint)
          }
          if let reason = book.reason {
            Text(reason).font(.caption).foregroundStyle(Color.brand)
          }
        }
        .contextMenu {
          ShareLink("공유", item: model.link(book.id))
          if removesReading {
            Button("기록 삭제", systemImage: "trash", role: .destructive) {
              model.engine.forgetReading(id: book.id)
              model.changed()
            }
          }
        }
      }
    }
    .padding(.horizontal)
  }

  private func status(_ book: Book) -> String {
    if book.finished { return "완독" }
    return book.progress == nil ? "\(book.minutes)분" : "이어 읽기"
  }
}

extension Model {
  func link(_ book: String) -> URL { URL(string: engine.bookLink(id: book))! }
  func link(_ passage: Passage) -> URL {
    let link = engine.passageLink(
      id: passage.book.id, part: passage.part, paragraph: passage.paragraph)
    return URL(string: link)!
  }
  var site: URL { URL(string: engine.siteLink())! }
}

struct AuthorView: View {
  let id: String
  @Environment(Model.self) private var model
  @State private var profile: Profile?
  @State private var isMissing = false
  @State private var genre: String?
  @State private var query = ""
  @State private var edits = false

  var body: some View {
    let author = model.version >= 0 ? model.engine.author(id: id) : nil
    ScrollView {
      if let author {
        VStack(alignment: .leading, spacing: 14) {
          about(author).padding(.horizontal)
          GenreBar(genre: $genre)
          let books = model.engine.works(author: id, genre: genre, query: query)
          if books.isEmpty {
            ContentUnavailableView("이 조건에 맞는 글이 없어요.", systemImage: "magnifyingglass")
          } else {
            BookGrid(books: books)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical)
      } else {
        ContentUnavailableView("공개된 작품이 없는 작가입니다.", systemImage: "person")
      }
    }
    .background(Color.paper)
    .navigationTitle(author?.name ?? "작가")
    .searchable(text: $query, prompt: "이 작가의 책 검색")
    .toolbar {
      ShareLink(item: URL(string: model.engine.authorLink(id: id))!)
    }
    .sheet(isPresented: $edits) {
      IntroductionEditor(author: id, introduction: profile?.introduction ?? "") {
        profile?.introduction = $0
      }
    }
    // Signing in can make this the reader's own profile.
    .task(id: model.account.name) { await load() }
  }

  private func load() async {
    let found = try? await model.work { [id] in try $0.profile(author: id) }
    if let found { profile = found }
    isMissing = profile == nil
  }

  private func about(_ author: Author) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(
        author.genres.joined(separator: " · ") + " / 출간작 \(author.books.count)권"
          + (author.fictional ? " / 글타래 가상 작가" : "")
      )
      .font(.subheadline)
      .foregroundStyle(Color.faint)
      Text(profile?.introduction ?? "")
      if isMissing { Button("소개 다시 불러오기") { Task { await load() } } }
      HStack {
        Button(author.following ? "구독 중" : "구독") {
          Task { await model.follow(author) }
        }
        if profile?.mine == true { Button("소개 수정") { edits = true } }
      }
      .buttonStyle(.bordered)
      .tint(.brand)
    }
  }
}

private struct IntroductionEditor: View {
  let author: String
  @State var introduction: String
  let saved: (String) -> Void
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      Form {
        TextField("공개 작가 소개 · 300자 이내", text: $introduction, axis: .vertical)
          .lineLimit(4...10)
          .limit($introduction, to: 300)
        SubmitButton("소개 저장") {
          let (author, text) = (author, introduction)
          try await model.work { try $0.setIntroduction(author: author, introduction: text) }
          saved(text.trimmingCharacters(in: .whitespacesAndNewlines))
          dismiss()
        }
      }
      .formStyle(.grouped)
      .navigationTitle("작가 소개 수정")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } }
      }
    }
    .tint(.brand)
    .frame(minWidth: 340, minHeight: 320)
  }
}
