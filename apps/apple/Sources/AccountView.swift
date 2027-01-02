import SwiftUI

struct AccountView: View {
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var mode = Mode.logIn
  @State private var name = ""
  @State private var password = ""
  @State private var code = ""
  @State private var tried = false
  @State private var taken: String?
  @State private var isOldEnough = false
  @State private var agreed = false
  @State private var deletes = false
  @State private var recovery: String?
  @State private var reading: Reading?

  private enum Mode: String, CaseIterable {
    case logIn = "로그인"
    case signUp = "회원가입"
    case recover = "비밀번호 재설정"
  }

  private var consents: Bool { isOldEnough && agreed }

  var body: some View {
    NavigationStack {
      Form {
        if let recovery {
          saveCode(recovery)
        } else if let name = model.account.name {
          signedIn(name)
        } else {
          signedOut
        }
        Section { LegalLinks() }
      }
      .formStyle(.grouped)
      .navigationTitle(recovery == nil ? model.account.name ?? mode.rawValue : "복구 코드")
      .navigationDestination(for: AuthorLink.self) { AuthorView(id: $0.id) }
      #if os(macOS)
        // A swipe closes the sheet on iOS. On a Mac only a button does, and Escape needs it.
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            // The code is shown only once, so leaving needs its own button.
            if recovery == nil { Button("닫기") { dismiss() } }
          }
        }
      #endif
    }
    .tint(.brand)
    .frame(minWidth: 380, minHeight: 560)
    #if os(iOS)
      // A sheet hides the screen that opens books otherwise.
      .environment(\.openBook, OpenBook { reading = Reading(id: $0) })
      .fullScreenCover(item: $reading, onDismiss: model.changed) { ReaderView(start: $0.id) }
    #endif
    .interactiveDismissDisabled(recovery != nil)
  }

  @ViewBuilder private var signedOut: some View {
    Section {
      Picker("", selection: $mode) {
        ForEach(Mode.allCases, id: \.self) { Text($0.rawValue) }
      }
      .pickerStyle(.segmented)
      .labelsHidden()
    } footer: {
      Text("다른 기기에서도 읽던 곳부터 이어 읽을 수 있어요.")
    }
    Section {
      let wrongName = tried && model.engine.wrongName(name: name)
      let wrongPassword = tried && model.engine.wrongPassword(password: password)
      let isTaken = mode == .signUp && taken == name
      FieldRow(rule: wrongName ? "영문, 숫자, 밑줄 3~32자" : isTaken ? "이미 사용 중이에요" : nil) {
        TextField("아이디", text: $name)
          .textContentType(.username)
          .autocorrectionDisabled()
          #if os(iOS)
            .textInputAutocapitalization(.never)
          #endif
          .accessibilityIdentifier("name")
      }
      if mode == .recover {
        TextField("복구 코드", text: $code).autocorrectionDisabled()
      }
      FieldRow(rule: wrongPassword ? "6자 이상" : nil) {
        SecureField(mode == .recover ? "새 비밀번호" : "비밀번호", text: $password)
          .textContentType(mode == .logIn ? .password : .newPassword)
          .accessibilityIdentifier("password")
      }
      if mode == .signUp {
        Toggle("만 14세 이상이에요.", isOn: $isOldEnough)
          .accessibilityIdentifier("old-enough")
        Toggle(isOn: $agreed) {
          Text(AttributedString.linked("[이용약관](\(model.engine.termsLink()))에 동의해요."))
        }
        .accessibilityIdentifier("agreed")
        Text(
          AttributedString.linked(
            "가입하면 계정과 독서 기록을 일본에 있는 서버에 저장해요. [개인정보 처리방침](\(model.engine.privacyLink()))에서 자세히 볼 수 있어요."
          )
        )
        .font(.footnote)
        .foregroundStyle(Color.faint)
      }
      SubmitButton(
        mode.rawValue, disabled: name.isEmpty || password.isEmpty || (mode == .signUp && !consents)
      ) {
        tried = true
        if model.engine.wrongName(name: name) || model.engine.wrongPassword(password: password) {
          return
        }
        let (mode, name, password, code) = (mode, name, password, code)
        let consents = self.consents
        let recovery: String?
        do {
          recovery = try await model.work {
            switch mode {
            case .logIn:
              try $0.logIn(name: name, password: password)
              return nil
            case .signUp: return try $0.signUp(name: name, password: password, agreed: consents)
            case .recover: return try $0.recover(name: name, code: code, password: password)
            }
          }
        } catch let error where model.engine.nameTaken(failure: error.text) {
          taken = name
          return
        }
        self.recovery = recovery
        await model.refresh()
        if recovery == nil { dismiss() }
      }
    }
  }

  @ViewBuilder private func saveCode(_ code: String) -> some View {
    Section {
      Text(code).font(.body.monospaced()).textSelection(.enabled)
      ShareLink("코드 보관하기", item: code)
      Button("보관했어요") { dismiss() }
    } footer: {
      Text("비밀번호를 잊었을 때 필요한 일회용 코드입니다. 이 창을 닫으면 다시 표시되지 않아요.")
    }
  }

  @ViewBuilder private func signedIn(_ name: String) -> some View {
    DeskSections()
    Section {
      SubmitButton("로그아웃", id: "log-out") {
        try await model.work { try $0.logOut() }
        model.changed()
        dismiss()
      }
    }
    Section {
      if deletes {
        Text("\(name) 계정과 모든 출판물, 저장한 글 목록, 활동 기록을 삭제합니다. 되돌릴 수 없어요.")
        SecureField("비밀번호", text: $password)
        SubmitButton("영구 삭제", role: .destructive, disabled: password.isEmpty) {
          let password = password
          try await model.work { try $0.deleteAccount(password: password) }
          model.changed()
          dismiss()
        }
      } else {
        Button("회원 탈퇴", role: .destructive) {
          password = ""
          deletes = true
        }
      }
    }
  }
}

extension AttributedString {
  /// `Text` doesn't fill in addresses inside Markdown links.
  static func linked(_ markdown: String) -> AttributedString {
    (try? AttributedString(markdown: markdown)) ?? AttributedString(markdown)
  }
}

/// Says at the end of the row what is wrong with the field, so that nothing moves.
private struct FieldRow<Field: View>: View {
  let rule: String?
  @ViewBuilder let field: Field

  var body: some View {
    HStack {
      field
      if let rule {
        Text(rule).font(.footnote).foregroundStyle(.red).lineLimit(1).fixedSize()
      }
    }
  }
}

/// Runs a request once at a time and shows why it failed.
struct SubmitButton: View {
  private let title: String
  private let role: ButtonRole?
  private let disabled: Bool
  private let id: String
  private let action: @MainActor () async throws -> Void
  @State private var busy = false
  @State private var failure: String?

  init(
    _ title: String, role: ButtonRole? = nil, disabled: Bool = false, id: String = "submit",
    action: @escaping @MainActor () async throws -> Void
  ) {
    (self.title, self.role, self.disabled) = (title, role, disabled)
    (self.id, self.action) = (id, action)
  }

  var body: some View {
    if let failure { Text(failure).foregroundStyle(.red) }
    Button(role: role) {
      busy = true
      failure = nil
      Task {
        do { try await action() } catch { failure = error.text }
        busy = false
      }
    } label: {
      if busy { ProgressView() } else { Text(title) }
    }
    .disabled(busy || disabled)
    .accessibilityIdentifier(id)
  }
}

/// The same documents as on the web, so that they can't differ.
struct LegalLinks: View {
  @Environment(Model.self) private var model

  var body: some View {
    Group {
      Link("이용약관", destination: URL(string: model.engine.termsLink())!)
      Link("개인정보 처리방침", destination: URL(string: model.engine.privacyLink())!)
      Link("권리 침해 신고", destination: URL(string: model.engine.copyrightLink())!)
    }
    .foregroundStyle(Color.brand)
  }
}
