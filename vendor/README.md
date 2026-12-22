# tiny_http 0.12.0

crates.io 배포본의 `src`에 `src/util/task_pool.rs` 한 줄만 고쳤습니다. 원본은 여러 연결이 동시에 들어오면 이미 깨운 작업 스레드를 대기 중으로 세어, 일부 연결이 유휴 keep-alive 연결 뒤에 묶여 응답을 받지 못합니다. `tests/burst.mjs`가 이 상황을 재현합니다. 상위 저장소에 수정판이 나오면 이 폴더와 Cargo.toml의 `[patch.crates-io]`를 지우세요.
