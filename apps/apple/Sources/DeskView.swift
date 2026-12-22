import SwiftUI

/// What the signed-in reader wrote, reported and connected.
struct DeskSections: View {
  @Environment(Model.self) private var model
  @State private var desk: Desk?
  @State private var failure: String?

  var body: some View {
    Section {
      NavigationLink("새 글 올리기") { EditorView() }
        .accessibilityIdentifier("new-book")
        // Reading the version makes this follow changes.
        .task(id: model.version) { await load() }
      ForEach(desk?.books ?? [], id: \.id) { book in
        NavigationLink {
          EditorView(book)
        } label: {
          VStack(alignment: .leading, spacing: 3) {
            Text(book.details.title).fontWeight(.semibold)
            Text(book.visible ? "공개 중" : book.appealedAt == nil ? "공개 중지" : "공개 중지 · 검토 중")
              .font(.footnote)
              .foregroundStyle(book.visible ? Color.faint : .red)
          }
        }
        .accessibilityIdentifier("own-\(book.details.title)")
      }
      if let failure { Text(failure).foregroundStyle(.red) }
    } header: {
      Text(desk.map { "출판한 책 \($0.books.count)권" } ?? "출판한 책")
    }
    if let reports = desk?.reports, !reports.isEmpty {
      Section("내가 신고한 글") {
        ForEach(reports.indices, id: \.self) { n in
          Text("《\(reports[n].title)》 · \(reports[n].created.day) 신고 · \(reports[n].outcome)")
        }
      }
    }
    if let apps = desk?.connections, !apps.isEmpty {
      Section("글을 올릴 수 있는 AI 앱") {
        ForEach(apps, id: \.id) { app in
          VStack(alignment: .leading, spacing: 3) {
            Text(app.name).fontWeight(.semibold)
            Text("\(app.host) · \(app.created.day)에 연결").font(.footnote)
          }
          SubmitButton("연결 끊기", id: "disconnect") {
            try await model.work { try $0.disconnect(id: app.id) }
            await load()
          }
        }
      }
    }
    if model.account.admin {
      Section {
        NavigationLink("운영 현황과 신고 관리") { AdminView() }.accessibilityIdentifier("admin")
      }
    }
  }

  private func load() async {
    do {
      desk = try await model.work { try $0.desk() }
      failure = nil
    } catch {
      failure = error.text
    }
  }
}

/// Whether a book is public, why not, and how to object.
struct OwnBookStatus: View {
  let book: OwnBook
  @Environment(Model.self) private var model
  @State private var reason = ""
  @State private var appealed = false

  var body: some View {
    Section {
      if book.visible {
        Text("공개 중")
        NavigationLink(
          "\(book.details.author) 프로필", value: AuthorLink(id: book.authorId))
      } else if let since = book.hiddenAt, let why = book.hiddenReason {
        Text("\(since.day)부터 공개 중지 · 사유: \(why)")
      } else {
        Text("공개 중지")
      }
      if let day = book.appealedAt?.day {
        Text("\(day)에 다시 공개를 요청했어요. 검토 중이에요.")
      } else if appealed {
        Text("요청을 접수했어요.")
      }
    }
    if !book.visible, book.appealedAt == nil, !appealed {
      Section {
        TextField("이 글을 공개할 권리가 있는 이유 · 500자 이내", text: $reason, axis: .vertical)
          .lineLimit(3...8)
          .limit($reason, to: 500)
        SubmitButton(
          "다시 공개 요청",
          disabled: reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, id: "appeal"
        ) {
          let (id, reason) = (book.id, reason)
          try await model.work { try $0.appeal(id: id, reason: reason) }
          appealed = true
          model.changed()
        }
        Link(
          "권리 침해 신고와 이의 제기 안내",
          destination: URL(string: model.engine.copyrightLink() + "#appeal")!)
      } footer: {
        Text("등록증이나 계약서 같은 자료는 문의처로 보내 주세요. 처리 순서와 기한은 안내에서 볼 수 있어요.")
      }
    }
  }
}

/// Numbers and reports, only for the operator.
struct AdminView: View {
  @Environment(Model.self) private var model
  @Environment(\.openBook) private var openBook
  @State private var overview: Overview?
  @State private var failure: String?
  @State private var hiding: Case?
  @State private var busy = false

  var body: some View {
    Form {
      if let failure { Text(failure).foregroundStyle(.red) }
      if let overview {
        Section {
          LabeledContent("4주 연속 활동", value: "\(overview.retained) / 100명")
          LabeledContent("이번 주 활동", value: "\(overview.active)명")
          LabeledContent("회원", value: "\(overview.users)명")
          LabeledContent("공개 도서", value: "\(overview.books)권")
        }
        Section("신고 및 공개 중지 목록") {
          if overview.cases.isEmpty { Text("처리할 신고가 없어요.").foregroundStyle(Color.faint) }
          ForEach(overview.cases.indices, id: \.self) { row(overview.cases[$0]) }
        }
      } else if failure == nil {
        ProgressView()
      }
    }
    .formStyle(.grouped)
    .navigationTitle("운영 현황")
    .task { await load() }
    .confirmationDialog(
      "《\(hiding?.title ?? "")》 공개 중지",
      isPresented: Binding { hiding != nil } set: { if !$0 { hiding = nil } },
      titleVisibility: .visible, presenting: hiding
    ) { item in
      Button("저작권 침해", role: .destructive) { decide(item, .hideForCopyright) }
      Button("명예훼손·사생활 침해", role: .destructive) { decide(item, .hideForPrivacy) }
      Button("금지된 내용", role: .destructive) { decide(item, .hideForContent) }
      Button("취소", role: .cancel) {}
    } message: { _ in
      Text("사유를 고르면 작가의 계정 화면에 표시돼요.")
    }
  }

  private func row(_ item: Case) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(item.title).fontWeight(.semibold)
      Text((item.created.map { "\($0.day) 신고 · " } ?? "") + item.reason)
      if let appeal = item.appeal {
        Text((item.appealedAt.map { "\($0.day) " } ?? "") + "다시 공개 요청 · \(appeal)")
      }
      HStack(spacing: 18) {
        if item.visible {
          Button("본문 확인") { openBook(item.book, from: []) }
          Button("공개 중지", role: .destructive) { hiding = item }
          Button("신고 종결") { decide(item, .dismiss) }
        } else {
          Button("다시 공개") { decide(item, .restore) }
        }
      }
      // Otherwise the whole row would press every button in it.
      .buttonStyle(.borderless)
      .disabled(busy)
    }
  }

  private func decide(_ item: Case, _ decision: Decision) {
    busy = true
    Task {
      do {
        try await model.work { try $0.moderate(book: item.book, decision: decision) }
        model.changed()
        await load()
      } catch {
        failure = error.text
      }
      busy = false
    }
  }

  private func load() async {
    do {
      overview = try await model.work { try $0.overview() }
      failure = nil
    } catch {
      failure = error.text
    }
  }
}
