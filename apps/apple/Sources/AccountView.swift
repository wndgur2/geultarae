import SwiftUI

struct AccountView: View {
  @Environment(Model.self) private var model
  @Environment(\.dismiss) private var dismiss
  @State private var mode = Mode.logIn
  @State private var name = ""
  @State private var password = ""
  @State private var code = ""
  @State private var agreed = false
  @State private var deletes = false
  @State private var recovery: String?

  private enum Mode: String, CaseIterable {
    case logIn = "로그인"
    case signUp = "회원가입"
    case recover = "비밀번호 재설정"
  }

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
        Section {
          NavigationLink("이용 안내 및 개인정보") { PolicyView() }
        }
      }
      .formStyle(.grouped)
      .navigationTitle(recovery == nil ? model.account.name ?? mode.rawValue : "복구 코드")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          // The code is shown only once, so leaving needs its own button.
          if recovery == nil { Button("닫기") { dismiss() } }
        }
      }
    }
    .tint(.brand)
    .frame(minWidth: 340, minHeight: 480)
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
      TextField("아이디 · 영문, 숫자, 밑줄 3~32자", text: $name)
        .textContentType(.username)
        .autocorrectionDisabled()
        #if os(iOS)
          .textInputAutocapitalization(.never)
        #endif
        .accessibilityIdentifier("name")
      if mode == .recover {
        TextField("복구 코드", text: $code).autocorrectionDisabled()
      }
      SecureField(mode == .logIn ? "비밀번호" : "새 비밀번호 · 12자 이상", text: $password)
        .textContentType(mode == .logIn ? .password : .newPassword)
        .accessibilityIdentifier("password")
      if mode == .signUp {
        Toggle("이용 안내와 개인정보 처리 내용을 확인했어요.", isOn: $agreed)
      }
      SubmitButton(
        mode.rawValue, disabled: name.isEmpty || password.isEmpty || (mode == .signUp && !agreed)
      ) {
        let (mode, name, password, code) = (mode, name, password, code)
        let recovery: String? = try await model.work {
          switch mode {
          case .logIn:
            try $0.logIn(name: name, password: password)
            return nil
          case .signUp: return try $0.signUp(name: name, password: password)
          case .recover: return try $0.recover(name: name, code: code, password: password)
          }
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
    Section {
      SubmitButton("로그아웃") {
        try await model.work { try $0.logOut() }
        model.changed()
        dismiss()
      }
    } footer: {
      Text("원고 올리기와 출판물 관리는 아직 웹에서 할 수 있어요.")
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

/// Runs a request once at a time and shows why it failed.
struct SubmitButton: View {
  private let title: String
  private let role: ButtonRole?
  private let disabled: Bool
  private let action: @MainActor () async throws -> Void
  @State private var busy = false
  @State private var failure: String?

  init(
    _ title: String, role: ButtonRole? = nil, disabled: Bool = false,
    action: @escaping @MainActor () async throws -> Void
  ) {
    (self.title, self.role, self.disabled, self.action) = (title, role, disabled, action)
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
    .accessibilityIdentifier("submit")
  }
}

private struct PolicyView: View {
  @Environment(Model.self) private var model

  var body: some View {
    Form {
      if !model.account.contact.isEmpty {
        Text("운영 및 권리 침해 문의 · \(model.account.contact)")
      }
      Section("무료로 읽기") {
        Text(
          "저작권은 창작자에게 있습니다. 기본 수록작 9편은 글타래를 위해 만든 AI 창작물이며 작가명은 가상 필명입니다. 권리 침해나 유해 콘텐츠는 독서 화면에서 신고하세요. 검토 후 공개가 중지될 수 있습니다."
        )
      }
      Section("저장하는 정보") {
        Text(
          "로그인 없이 읽으면 저장함, 구독, 열람과 완독 기록은 이 기기에만 저장됩니다. 가입하면 아이디, 비밀번호와 복구 코드의 해시, 저장함, 구독, 열람과 완독 기록, 출판물과 신고 내용을 서버에 보관합니다. 추천에는 이 기기 또는 로그인한 계정의 독서 기록, 저장함과 구독 정보를 사용합니다. 로그인은 30일간 유지됩니다. 최근 4주 동안의 주별 활동 여부로 재방문을 집계합니다."
        )
        Text(
          "열어 본 책은 인터넷 없이 읽을 수 있도록 이 기기에 보관합니다. 탈퇴하면 계정과 관련 데이터를 운영 저장소에서 삭제합니다. 운영 백업은 7일이 지난 후 다음 정기 백업 때 정리합니다."
        )
      }
    }
    .formStyle(.grouped)
    .navigationTitle("이용 안내 및 개인정보")
  }
}
