import SwiftUI

struct ReaderView: View {
  let start: Reading.ID
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase
  @AppStorage("fontSize") private var fontSize = FontSize.normal
  @AppStorage("spread") private var spread = true
  @State private var volume: Volume?
  @State private var part: Part?
  @State private var pages: Pages?
  @State private var current: UInt32 = 0
  @State private var page = 0
  @State private var area = CGSize.zero
  @State private var hidesControls = false
  @State private var saved = false
  @State private var fontReady = BookFont.isReady
  @State private var next: Book?
  @State private var finished = false
  @State private var reports = false
  @State private var failure: String?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var leaf: Leaf?
  @State private var sideView = false
  private var angled: Bool { sideView && leaf?.cover != nil && !reduceMotion }
  private struct Leaf: Identifiable {
    let id = UUID()
    let pages: Pages
    let first: Int
    let step: Int
    var cover: Book?
  }

  private let gap: CGFloat = 56
  private var columns: Int { spread && area.width >= 820 ? 2 : 1 }
  private var pageSize: CGSize {
    let width = (area.width - gap * CGFloat(columns - 1)) / CGFloat(columns)
    return CGSize(width: max(1, floor(width)), height: max(1, floor(area.height)))
  }

  var body: some View {
    VStack(spacing: 0) {
      topBar.controls(hidden: hidesControls)
      text
      bottomBar.controls(hidden: hidesControls)
    }
    .frame(maxWidth: 1280)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color.paper)
    .background { keys }
    .tint(.brand)
    #if os(iOS)
      .statusBarHidden(hidesControls)
    #else
      .navigationTitle(volume?.title ?? "글타래")
    #endif
    .task { await open(start.book, at: start.place) }
    .task {
      await BookFont.load()
      fontReady = BookFont.isReady
    }
    .task(id: Settling(book: volume?.id, active: phase == .active)) { await settle() }
    .onChange(of: fontSize) { relayout() }
    .onChange(of: spread) { relayout() }
    .onChange(of: fontReady) { relayout() }
    .sheet(isPresented: $finished) { ending }
    .sheet(isPresented: $reports) {
      if let volume { ReportView(book: volume.id, title: volume.title) }
    }
    .alert("책을 열지 못했어요", isPresented: .constant(failure != nil)) {
      Button("닫기") {
        failure = nil
        if part == nil { close() }
      }
    } message: {
      Text(failure ?? "")
    }
  }

  // MARK: Page

  private var text: some View {
    GeometryReader { proxy in
      HStack(spacing: gap) {
        if let pages, let volume {
          ForEach(page..<page + columns, id: \.self) { n in
            PageView(book: volume.id, pages: pages, page: n)
              .frame(width: pages.size.width, height: pages.size.height)
          }
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .overlay(alignment: .topLeading) {
        if let leaf, let volume, !reduceMotion {
          PaperTurn(book: volume.id, old: leaf.pages, first: leaf.first, step: leaf.step,
                    cover: leaf.cover, columns: columns, gap: gap)
            .id(leaf.id)
            .allowsHitTesting(false).accessibilityHidden(true)
            .task {
              if leaf.cover != nil {
                withAnimation(.easeInOut(duration: 0.45).delay(0.25)) { sideView = false }
              }
              try? await Task.sleep(for: .milliseconds(leaf.cover == nil ? 480 : 700))
              if !Task.isCancelled && self.leaf?.id == leaf.id { self.leaf = nil }
            }
        }
      }
      .scaleEffect(angled ? 0.76 : 1)
      .rotation3DEffect(.degrees(angled ? 30 : 0), axis: (x: 0.6, y: -1, z: -0.14),
                        perspective: 0.22)
      .contentShape(.rect)
      .onTapGesture { point in
        switch point.x / proxy.size.width {
        case ..<0.25: turn(-1)
        case 0.75...: turn(1)
        default: withAnimation(.easeOut(duration: 0.15)) { hidesControls.toggle() }
        }
      }
      .gesture(
        DragGesture(minimumDistance: 30).onEnded { drag in
          guard abs(drag.translation.width) > max(50, abs(drag.translation.height)) else { return }
          turn(drag.translation.width < 0 ? 1 : -1)
        }
      )
      .onChange(of: proxy.size, initial: true) {
        area = proxy.size
        relayout()
      }
    }
    .padding(.horizontal, 26)
    .padding(.vertical, 8)
    .overlay { if part == nil { ProgressView() } }
  }

  // MARK: Controls

  private var topBar: some View {
    HStack(spacing: 14) {
      #if os(iOS)
        Button("닫기", systemImage: "chevron.left", action: close)
          .accessibilityIdentifier("close")
      #endif
      Menu {
        ForEach(volume?.chapters ?? [], id: \.part) { chapter in
          Button(chapter.title) { Task { await load(chapter.part, 0) } }
        }
      } label: {
        Label("목차", systemImage: "list.bullet")
      }
      .fixedSize()
      Text(volume?.title ?? "").font(.subheadline.weight(.semibold)).lineLimit(1)
      Spacer(minLength: 0)
      Button("글자 줄이기", systemImage: "textformat.size.smaller") {
        fontSize = max(FontSize.range.lowerBound, fontSize - FontSize.step)
      }
      Button("글자 키우기", systemImage: "textformat.size.larger") {
        fontSize = min(FontSize.range.upperBound, fontSize + FontSize.step)
      }
      if area.width >= 820 {
        Button(spread ? "한 쪽 보기" : "두 쪽 보기", systemImage: spread ? "rectangle" : "book") {
          spread.toggle()
        }
      }
      Button(saved ? "저장 취소" : "나중에 읽기", systemImage: saved ? "bookmark.fill" : "bookmark") {
        guard let volume else { return }
        saved.toggle()
        model.engine.setSaved(id: volume.id, saved: saved)
        model.changed()
      }
      Menu {
        if let volume {
          ShareLink("공유", item: model.link(volume.id))
          if volume.canReport { Button("신고", systemImage: "flag") { reports = true } }
        }
      } label: {
        Label("더 보기", systemImage: "ellipsis.circle")
      }
      .fixedSize()
    }
    .labelStyle(.iconOnly)
    .buttonStyle(.borderless)
    .menuStyle(.borderlessButton)
    .font(.title3)
    .padding(.horizontal, 20)
    .frame(height: 52)
  }

  private var bottomBar: some View {
    VStack(spacing: 8) {
      ProgressView(value: progress)
      HStack {
        Button("이전") { turn(-1) }.disabled(page == 0 && (part == nil || current == 0))
        Spacer()
        Text(status).monospacedDigit().foregroundStyle(Color.faint)
          .accessibilityIdentifier("status")
        Spacer()
        Button(isLast ? "완독" : "다음") { turn(1) }.accessibilityIdentifier("next")
      }
      .buttonStyle(.borderless)
      .font(.subheadline)
    }
    .padding(.horizontal, 26)
    .padding(.bottom, 10)
    .frame(height: 52)
  }

  /// Always present, so that keys work while the controls are hidden.
  private var keys: some View {
    ZStack {
      Button("다음 쪽") { turn(1) }.keyboardShortcut(.rightArrow, modifiers: [])
      Button("다음 쪽") { turn(1) }.keyboardShortcut(.space, modifiers: [])
      Button("이전 쪽") { turn(-1) }.keyboardShortcut(.leftArrow, modifiers: [])
    }
    .opacity(0)
    .accessibilityHidden(true)
  }

  private var ending: some View {
    VStack(spacing: 16) {
      Text("다 읽었어요").font(.title2.bold())
      if let next {
        Text("다음 글").font(.footnote).foregroundStyle(Color.faint)
        Text(next.title).font(.headline)
        Text("\(next.author) · \(next.genre)").foregroundStyle(Color.faint)
        Text(next.intro).lineLimit(4)
        Button("다음 글 읽기") {
          finished = false
          Task { await open(next.id) }
        }
        .buttonStyle(.borderedProminent)
        .foregroundStyle(Color.onBrand)
      }
      Button("목록으로") {
        finished = false
        close()
      }
    }
    .padding(28)
    .frame(minWidth: 320)
    .tint(.brand)
    .presentationDetents([.medium])
    .interactiveDismissDisabled()
  }

  // MARK: Reading

  private var isLast: Bool {
    guard let volume, let pages else { return false }
    return current + 1 == volume.count && page + columns >= pages.ranges.count
  }
  private var progress: Double {
    guard let volume, let pages else { return 0 }
    let end = Double(min(page + columns, pages.ranges.count)) / Double(pages.ranges.count)
    return (Double(current) + end) / Double(volume.count)
  }
  private var status: String {
    guard let pages else { return "" }
    let (total, end) = (pages.ranges.count, min(page + columns, pages.ranges.count))
    let range = end == page + 1 ? "\(end)" : "\(page + 1)–\(end)"
    return "\(range) / \(total) · \(Int((progress * 100).rounded(.up)))%"
  }

  private func open(_ book: String, at place: Reading.Place? = nil) async {
    do {
      let volume = try await model.work { try $0.open(id: book) }
      part = nil
      self.volume = volume
      saved = model.engine.isSaved(id: book)
      leaf = nil
      if let place {
        await load(place.part, 0, paragraph: Int(place.paragraph))
      } else {
        await load(volume.part, volume.offset)
        if !reduceMotion, let pages, let cover = model.engine.book(id: book) {
          sideView = true
          leaf = Leaf(pages: pages, first: page, step: 1, cover: cover)
        }
      }
    } catch {
      failure = error.text
    }
  }

  /// Shows the page at `offset`, from 0 to 1, of a part, or the page of a paragraph.
  private func load(_ n: UInt32, _ offset: Double, paragraph: Int? = nil) async {
    guard let id = volume?.id else { return }
    do {
      let loaded = try await model.work { try $0.part(id: id, part: n) }
      guard volume?.id == id else { return }
      if let previous = self.pages, !reduceMotion, n != current, self.part != nil {
        leaf = Leaf(pages: previous, first: page, step: n > current ? 1 : -1)
      }
      (part, current) = (loaded, n)
      let pages = layout(loaded)
      self.pages = pages
      if let paragraph, pages.starts.indices.contains(paragraph) {
        show(pages.page(at: pages.starts[paragraph]))
        return
      }
      let count = pages.ranges.count
      show(min(count - 1, Int((offset * Double(count) + 1e-8).rounded(.down))))
    } catch {
      failure = error.text
    }
  }

  private func layout(_ part: Part) -> Pages {
    Pages(part, size: pageSize, fontSize: fontSize, fontName: BookFont.name)
  }

  /// Keeps the first visible character in view when the page changes shape.
  private func relayout() {
    leaf = nil
    guard let part, let pages, area.width > 1, area.height > 1 else { return }
    let first = pages.ranges[page].location
    let changed = layout(part)
    self.pages = changed
    show(changed.page(at: first))
  }

  private func show(_ target: Int) {
    guard let volume, let pages else { return }
    page = target - target % columns
    model.engine.turn(
      id: volume.id, part: current, offset: Double(target) / Double(pages.ranges.count))
  }

  private func turn(_ step: Int) {
    guard let volume, let pages, !finished else { return }
    let target = page + step * columns
    if target >= 0, target < pages.ranges.count {
      if !reduceMotion { leaf = Leaf(pages: pages, first: page, step: step) }
      show(target)
    } else if step < 0 {
      if current > 0 { Task { await load(current - 1, 1) } }
    } else if current + 1 < volume.count {
      Task { await load(current + 1, 0) }
    } else {
      model.engine.finish(id: volume.id)
      next = model.engine.next(id: volume.id, list: start.list)
      model.changed()
      finished = true
    }
  }

  private struct Settling: Equatable {
    var book: String?
    var active: Bool
  }
  private func settle() async {
    guard let id = volume?.id, phase == .active else { return }
    try? await Task.sleep(for: .seconds(10))
    if !Task.isCancelled { model.engine.settle(id: id) }
  }

  private func close() {
    model.changed()
    dismiss()
  }
}

extension View {
  fileprivate func controls(hidden: Bool) -> some View {
    opacity(hidden ? 0 : 1).allowsHitTesting(!hidden).accessibilityHidden(hidden)
  }
}

private struct PageView: View {
  let book: String
  let pages: Pages
  let page: Int

  var body: some View {
    if page < pages.ranges.count {
      Canvas { context, _ in
        let ink = Color.ink.resolve(in: context.environment).cgColor
        context.withCGContext { pages.draw(page, in: $0, color: ink) }
      }
      .accessibilityElement()
      .accessibilityLabel(pages.string(page))
      .accessibilityIdentifier("page")
      .overlay(alignment: .topLeading) {
        ForEach(pages.pictures[page]) { picture in
          PictureView(book: book, picture: picture)
            .frame(width: picture.place.width, height: picture.place.height)
            .offset(x: picture.place.minX, y: picture.place.minY)
        }
      }
    } else {
      Color.clear
    }
  }
}

/// A picture in the text. Its place is kept until it arrives.
private struct PictureView: View {
  let book: String
  let picture: Pages.Picture
  @Environment(Model.self) private var model
  @State private var image: CGImage?

  private struct Request: Equatable {
    var book: String
    var picture: UInt32
  }

  var body: some View {
    ZStack {
      Color.chip
      if let image {
        Image(image, scale: 1, label: Text(picture.description.isEmpty ? "그림" : picture.description))
          .resizable()
          .accessibilityIdentifier("picture-\(picture.number)")
      }
    }
    .clipShape(.rect(cornerRadius: 4))
    .allowsHitTesting(false)
    .task(id: Request(book: book, picture: picture.number)) {
      let (book, number) = (book, picture.number)
      image = try? await model.work { Artwork.decode(try $0.picture(id: book, number: number)) }
    }
  }
}

struct ReportView: View {
  let book: String
  let title: String
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var reason = ""

  var body: some View {
    NavigationStack {
      Form {
        if model.account.name == nil {
          Text("신고하려면 목록 화면에서 먼저 로그인해 주세요.")
        } else {
          Section("저작권 침해나 유해한 내용을 알려 주세요. 개인정보는 적지 마세요. 처리 결과는 계정 화면에 표시돼요.") {
            TextField("신고 사유 · 500자 이내", text: $reason, axis: .vertical).lineLimit(4...8)
              .limit($reason, to: 500)
          }
          SubmitButton("신고 제출", disabled: reason.isEmpty) {
            try await model.work { [book, reason] in try $0.report(id: book, reason: reason) }
            dismiss()
          }
        }
        Link("신고 처리 절차 보기", destination: URL(string: model.engine.copyrightLink())!)
          .foregroundStyle(Color.brand)
      }
      .formStyle(.grouped)
      .navigationTitle("《\(title)》 신고")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } } }
    }
    .frame(minWidth: 320, minHeight: 320)
  }
}

/// Only the departing paper is transient. Its live destination remains interactive.
private struct PaperTurn: View {
  let book: String
  let old: Pages
  let first: Int
  let step: Int
  let cover: Book?
  let columns: Int
  let gap: CGFloat
  @State private var lifted = false

  var body: some View {
    let right = step > 0 && columns == 2
    let width = old.size.width
    let duration = cover == nil ? 0.48 : 0.70
    ZStack(alignment: .topLeading) {
      if let cover {
        CoverView(book: cover)
          .frame(width: width, height: old.size.height)
      } else {
        PageView(book: book, pages: old, page: first + (right ? 1 : 0))
          .frame(width: width, height: old.size.height)
          .background(Color.paper)
          .overlay {
            LinearGradient(colors: [.black.opacity(lifted ? 0.18 : 0), .clear],
              startPoint: step > 0 ? .leading : .trailing, endPoint: .center)
          }
      }
    }
    .compositingGroup()
    .shadow(color: .black.opacity(lifted ? 0.2 : 0.06), radius: lifted ? 18 : 2, y: 4)
    .rotation3DEffect(.degrees(lifted ? -90 * Double(step) : 0), axis: (x: 0, y: 1, z: 0),
                      anchor: step > 0 ? .leading : .trailing, perspective: 0.27)
    .offset(x: right ? width + gap : 0)
    .onAppear {
      withAnimation(.timingCurve(0.4, 0, 0.4, 1, duration: duration)) { lifted = true }
    }
  }
}
