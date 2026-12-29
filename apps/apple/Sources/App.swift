import SwiftUI

@main
struct YeobaekApp: App {
  @State private var model = Model()

  var body: some Scene {
    WindowGroup {
      MainView().environment(model)
    }
    #if os(macOS)
      .defaultSize(width: 1180, height: 820)
    #endif
    #if os(macOS)
      WindowGroup("책", id: "reader", for: Reading.ID.self) { $reading in
        if let reading {
          ReaderView(start: reading).environment(model)
        }
      }
      .defaultSize(width: 1100, height: 820)
      .restorationBehavior(.disabled)
      Settings {
        NavigationStack { SettingsView() }
          .environment(model)
          .frame(width: 460, height: 560)
      }
    #endif
  }
}
