import SwiftUI

enum Theme: String, CaseIterable {
  case automatic = ""
  case light
  case dark

  var title: String {
    switch self {
    case .automatic: "자동"
    case .light: "밝게"
    case .dark: "어둡게"
    }
  }

  /// Covers every window with its sheets and menus, unlike `preferredColorScheme`.
  @MainActor func apply() {
    #if os(macOS)
      NSApp.appearance =
        switch self {
        case .automatic: nil
        case .light: NSAppearance(named: .aqua)
        case .dark: NSAppearance(named: .darkAqua)
        }
    #else
      let style: UIUserInterfaceStyle =
        switch self {
        case .automatic: .unspecified
        case .light: .light
        case .dark: .dark
        }
      for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
        for window in scene.windows { window.overrideUserInterfaceStyle = style }
      }
    #endif
  }
}

enum FontSize {
  static let normal = 19.0
  static let range = 15.0...31.0
  static let step = 2.0
}

struct SettingsView: View {
  @Environment(Model.self) private var model
  @AppStorage("theme") private var theme = Theme.automatic
  @AppStorage("fontSize") private var fontSize = FontSize.normal
  @AppStorage("spread") private var spread = true

  private var hasWideScreen: Bool {
    #if os(macOS)
      true
    #else
      UIDevice.current.userInterfaceIdiom == .pad
    #endif
  }

  var body: some View {
    Form {
      Section("화면") {
        Picker("화면", selection: $theme) {
          ForEach(Theme.allCases, id: \.self) { Text($0.title) }
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .accessibilityIdentifier("theme")
      }
      Section("읽기") {
        Stepper(value: $fontSize, in: FontSize.range, step: FontSize.step) {
          LabeledContent("글자 크기", value: "\(Int(fontSize))")
        }
        Text("소리가 사라진 숲에서도 이야기는 계속된다.")
          .font(.custom(BookFont.name, fixedSize: fontSize))
          .lineSpacing(fontSize * 0.6)
          .frame(maxWidth: .infinity, minHeight: 90, alignment: .leading)
        if hasWideScreen { Toggle("넓은 화면에서 두 쪽 보기", isOn: $spread) }
      }
      Section {
        Link("AI에서 읽고 쓰기", destination: URL(string: model.engine.connectLink())!)
          .foregroundStyle(Color.brand)
        LegalLinks()
        Link("웹에서 글타래 열기", destination: model.site).foregroundStyle(Color.brand)
        LabeledContent("버전", value: version)
      } header: {
        Text("정보")
      } footer: {
        Text("열어 본 책은 인터넷 없이 읽을 수 있도록 이 기기에 보관해요.")
      }
    }
    .formStyle(.grouped)
    .navigationTitle("설정")
    .tint(.brand)
    // Here because the main window can be closed on a Mac.
    .onChange(of: theme) { theme.apply() }
  }

  private var version: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
  }
}

#if os(iOS)
  struct SettingsSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
      NavigationStack {
        SettingsView()
          .navigationBarTitleDisplayMode(.inline)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("닫기") { dismiss() } }
          }
      }
    }
  }
#endif
