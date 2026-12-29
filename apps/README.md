# 글타래 앱

iOS, Mac, Android 앱입니다. 세 앱은 Rust 엔진 하나를 공유하고 화면만 각 플랫폼의 방식으로 그립니다.

| 폴더 | 내용 |
| --- | --- |
| `engine` | 도서 목록과 검색, 추천, 쇼츠 대목 고르기, 로그인, 읽던 위치 동기화, 오프라인 보관, 원고 올리기와 출판물 관리, 운영 |
| `apple` | iOS와 Mac이 함께 쓰는 SwiftUI 화면 |
| `android` | Jetpack Compose 화면 |

새 기능은 엔진의 `src/lib.rs`에 먼저 넣습니다. `#[uniffi::export]`가 붙은 함수는 빌드할 때 Swift와 Kotlin 함수로 만들어집니다. 화면 코드에는 표시 방식만 둡니다.

앱은 웹의 모든 기능을 지원합니다. 웹의 버튼과 입력란이 앱의 어디에 있는지는 `features.json`에 적고 `node tests/parity.mjs`가 확인합니다.

## 엔진이 지키는 것

- 기본 도서 9권은 `public/books`에서 가져와 앱에 넣으므로 인터넷 없이 읽을 수 있습니다. 목록은 `originals.json`에 있습니다. `public/originals.js`나 작가 소개를 바꾸면 `node apps/engine/originals.mjs > apps/engine/originals.json`을 실행하세요.
- 추천은 `public/recommend.js`와 같은 결과를 냅니다. 쇼츠에 나올 수 있는 대목도 `public/passages.js`와 같습니다. 한쪽만 바꾸면 `tests/parity.rs`가 실패합니다.
- 책을 열면 남은 부분도 내려받습니다. 서버에서 공개 중지되거나 삭제된 책은 다음에 온라인으로 열 때 기기에서도 지웁니다.
- 오프라인에서 넘긴 위치는 기기에 두었다가 다시 연결되면 보냅니다. 그 사이 다른 기기에서 더 읽었다면 그 위치를 따릅니다.

## 실행

Rust와 아래 도구가 필요합니다. 저장소 루트에서 실행하세요.

**iOS와 Mac** (Xcode 26, [XcodeGen](https://github.com/yonaskolb/XcodeGen))

```sh
apps/apple/build-engine.sh            # Mac만 만들 때는 뒤에 macos
xcodegen generate --spec apps/apple/project.yml
open apps/apple/Yeobaek.xcodeproj
```

**Android** (Android SDK 37.1, NDK 29.0.14206865, JDK 17)

```sh
cd apps/android && ./gradlew installDebug
```

**엔진 테스트** (Node.js, sqlite3)

```sh
cargo build --release --locked        # 실제 서버를 띄워 시험합니다
cd apps && cargo test
```

**화면 테스트**는 글을 올리고 고치고 지워 볼 서버가 필요합니다. `apps/test-server.sh`가 시험용 계정과 책을 넣은 서버를 `127.0.0.1:4173`에 띄웁니다. 그다음 Xcode에서 테스트하거나 `apps/android/test-in-emulator.sh`를 실행하세요.

## 아직 없는 것

- 웹 링크를 누르면 앱이 아니라 브라우저가 열립니다.
- 스토어 배포에는 Apple Developer 계정과 Google Play 서명 키가 필요합니다. 앱 식별자는 예전 이름을 딴 `cloud.samlee.yeobaek`이며 스토어에 올린 뒤에는 바꿀 수 없습니다.
