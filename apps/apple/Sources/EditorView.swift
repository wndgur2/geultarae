import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Publishes a manuscript, or changes a book that was published before.
struct EditorView: View {
  private let book: OwnBook?
  private let finished: () -> Void
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var draft: Draft?
  @State private var details: Details
  @State private var cover: Data?
  @State private var photo: PhotosPickerItem?
  @State private var hasRights = false
  @State private var licenses = false
  @State private var reads = false
  @State private var choosesFile = false
  @State private var choosesCover = false
  @State private var confirmsRemoval = false
  @State private var failure: String?
  @State private var coverFailure: String?

  init(_ book: OwnBook? = nil, finished: @escaping () -> Void = {}) {
    self.book = book
    self.finished = finished
    let new = Details(title: "", author: "", genre: "소설", description: "")
    _details = State(initialValue: book?.details ?? new)
  }

  var body: some View {
    Form {
      if let book {
        OwnBookStatus(book: book)
      } else {
        manuscript
      }
      if book != nil || draft != nil {
        fields
        submit
      }
      if let book { removal(of: book) }
    }
    .formStyle(.grouped)
    .navigationTitle(book == nil ? "글 올리기" : "글 정보 수정")
    #if os(macOS)
      .dropDestination(for: URL.self) { files, _ in
        guard book == nil, !reads, let file = files.first else { return false }
        Task { await read(file) }
        return true
      }
    #endif
  }

  // MARK: Manuscript

  private static let formats = ["pdf", "docx", "md", "txt"].compactMap {
    UTType(filenameExtension: $0)
  }

  private var manuscript: some View {
    Section {
      Button(draft == nil ? "원고 고르기" : "원고 교체", systemImage: "doc.badge.plus") {
        if let text = model.testManuscript {
          Task { await send("원고.md", Data(text.utf8)) }
        } else {
          choosesFile = true
        }
      }
      .disabled(reads)
      .accessibilityIdentifier("manuscript")
      .fileImporter(isPresented: $choosesFile, allowedContentTypes: Self.formats) { result in
        guard case .success(let file) = result else { return }
        Task { await read(file) }
      }
      if reads {
        HStack(spacing: 10) {
          ProgressView().controlSize(.small)
          Text("원고를 편집하는 중이에요…")
        }
      }
      if let failure { Text(failure).foregroundStyle(.red) }
      if let draft {
        if let notice = draft.notice { Text(notice).accessibilityIdentifier("notice") }
        DisclosureGroup("자동 목차와 본문 미리보기") {
          Text(draft.chapters.joined(separator: "\n"))
          Text(draft.preview).foregroundStyle(Color.faint)
        }
      }
    } footer: {
      Text("PDF · DOCX · Markdown · TXT / 최대 25 MB")
    }
  }

  private func read(_ file: URL) async {
    do {
      let data = try await Task.detached { try file.contents() }.value
      await send(file.lastPathComponent, data)
    } catch {
      failure = "파일을 읽지 못했어요."
    }
  }

  private func send(_ name: String, _ data: Data) async {
    reads = true
    (draft, failure) = (nil, nil)
    do {
      let draft = try await model.work { try $0.importManuscript(fileName: name, data: data) }
      details.title = draft.title
      self.draft = draft
    } catch {
      failure = error.text
    }
    reads = false
  }

  // MARK: Book

  @ViewBuilder private var fields: some View {
    Section("책 정보") {
      TextField("제목", text: $details.title)
        .limit($details.title, to: 100)
        .accessibilityIdentifier("title")
      TextField("작가명", text: $details.author)
        .limit($details.author, to: 50)
        .accessibilityIdentifier("author")
      Picker("분야", selection: $details.genre) {
        ForEach(model.engine.genres(), id: \.self) { Text($0) }
      }
      TextField("글 소개 · 800자 이내", text: $details.description, axis: .vertical)
        .lineLimit(3...8)
        .limit($details.description, to: 800)
    }
    Section {
      if let cover, let image = Artwork.decode(cover) {
        Image(decorative: image, scale: 1).resizable()
          .aspectRatio(20 / 29, contentMode: .fit)
          .frame(height: 145)
          .clipShape(.rect(cornerRadius: 4))
      }
      #if os(iOS)
        PhotosPicker(selection: $photo, matching: .images) {
          Label(coverTitle, systemImage: "photo")
        }
        .onChange(of: photo) { _, chosen in
          guard let chosen else { return }
          Task { use(try? await chosen.loadTransferable(type: Data.self)) }
        }
      #else
        Button(coverTitle, systemImage: "photo") { choosesCover = true }
          .fileImporter(isPresented: $choosesCover, allowedContentTypes: [.image]) { result in
            if case .success(let file) = result { use(try? file.contents()) }
          }
      #endif
      if let coverFailure { Text(coverFailure).foregroundStyle(.red) }
    } header: {
      Text("표지")
    } footer: {
      Text("600 × 870 크기에 맞게 가운데를 잘라 써요. 표지가 없으면 제목으로 만들어요.")
    }
  }

  private var coverTitle: String {
    cover != nil || book?.hasCover == true ? "표지 바꾸기" : "표지 고르기"
  }

  private func use(_ picture: Data?) {
    let cut = picture.flatMap(Artwork.cover)
    coverFailure = cut == nil ? "표지 이미지를 확인해 주세요." : nil
    if let cut { cover = cut }
  }

  private var isComplete: Bool {
    let filled = [details.title, details.author].allSatisfy {
      !$0.trimmingCharacters(in: .whitespaces).isEmpty
    }
    return filled && !reads && (book != nil || hasRights && licenses)
  }

  private var submit: some View {
    Section {
      if book == nil {
        Toggle("이 원고와 표지를 무료로 공개할 권리가 있습니다.", isOn: $hasRights)
          .accessibilityIdentifier("rights")
        Toggle(isOn: $licenses) {
          Text(
            AttributedString.linked(
              "글타래가 이 글을 서비스 안에서 보여 주고, 일부를 쇼츠와 추천에 발췌하고, 독자가 연결한 Claude 같은 AI 서비스에 전달하는 데 동의합니다. 저작권은 저에게 남습니다. [이용약관](\(model.engine.termsLink())#license)"
            ))
        }
        .accessibilityIdentifier("license")
      }
      SubmitButton(book == nil ? "무료로 출판하기" : "변경 사항 저장", disabled: !isComplete) {
        let (book, draft, details, cover) = (book, draft, details, cover)
        let (hasRights, licenses) = (hasRights, licenses)
        try await model.work { engine in
          if let book {
            try engine.editBook(id: book.id, details: details, cover: cover)
          } else if let draft {
            try engine.publish(
              draft: draft.id, details: details, cover: cover, rights: hasRights,
              license: licenses)
          }
        }
        if cover != nil { model.coverEdits += 1 }
        model.changed()
        finished()
        dismiss()
      }
    }
  }

  private func removal(of book: OwnBook) -> some View {
    Section {
      Button("책 삭제", role: .destructive) { confirmsRemoval = true }
        .accessibilityIdentifier("remove")
      if confirmsRemoval {
        Text(
          "《\(book.details.title)》 원고와 표지를 영구 삭제합니다. 모든 독자의 저장함에서 사라지며 복구할 수 없어요.")
        SubmitButton("영구 삭제", role: .destructive, id: "confirm-removal") {
          try await model.work { try $0.removeBook(id: book.id) }
          model.changed()
          dismiss()
        }
        Button("취소") { confirmsRemoval = false }
      }
    }
  }
}

/// The editor on its own, from the button above the feeds.
struct PublishSheet: View {
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      EditorView { model.notice = "글을 올렸어요. 저장함에서도 볼 수 있어요." }
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } }
        }
    }
    .tint(.brand)
    .frame(minWidth: 380, minHeight: 560)
    // A swipe must not throw away what was filled in.
    .interactiveDismissDisabled()
  }
}

extension URL {
  /// Reads a file that the reader chose. Stops above what the server takes, so
  /// that a mistaken choice can't fill the memory.
  fileprivate func contents() throws -> Data {
    let opened = startAccessingSecurityScopedResource()
    defer { if opened { stopAccessingSecurityScopedResource() } }
    let file = try FileHandle(forReadingFrom: self)
    defer { try? file.close() }
    return try file.read(upToCount: 25_000_001) ?? Data()
  }
}
