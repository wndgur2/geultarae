//! Runs the engine against the real server, which must be built first:
//! `cargo build --release` in the repository root.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use std::{
    fs,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::{
        atomic::{AtomicU16, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use yeobaek_engine::{
    pictures::Paragraph,
    press::{Decision, Details},
    Engine, EngineError, Feed, Part,
};

/// Accounts exist only on the server that each test starts.
fn password() -> String {
    format!("only-for-tests-{}", std::process::id())
}

fn wait(what: &str, mut done: impl FnMut() -> bool) {
    let start = Instant::now();
    while !done() {
        assert!(start.elapsed() < Duration::from_secs(10), "{what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// Changes the database by hand. A running server may be writing, so this waits as it does.
fn sqlite(server: &Server, sql: &str) -> String {
    let output = Command::new("sqlite3")
        .args(["-cmd", ".timeout 5000"])
        .arg(server.dir.join("server/yeobaek.sqlite3"))
        .arg(sql)
        .output()
        .unwrap();
    let error = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{error}");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

struct Server {
    dir: PathBuf,
    port: u16,
    child: Option<Child>,
}
impl Server {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("yeobaek-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // Ports that the system hands out could go to another test or its
        // connections before this server takes them, so count up below those.
        static NEXT: AtomicU16 = AtomicU16::new(21000);
        let port = loop {
            let port = NEXT.fetch_add(1, Ordering::Relaxed);
            if TcpListener::bind(("127.0.0.1", port)).is_ok() {
                break port;
            }
        };
        let mut server = Self {
            dir,
            port,
            child: None,
        };
        server.start();
        server
    }
    fn site(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
    fn start(&mut self) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        self.child = Some(
            Command::new(root.join("target/release/yeobaek"))
                .current_dir(&root)
                .env_remove("YB_SECURE")
                .env("YB_DATA", self.dir.join("server"))
                .env("YB_BIND", format!("127.0.0.1:{}", self.port))
                .spawn()
                .expect("build the server first"),
        );
        let child = self.child.as_mut().unwrap();
        wait("server start", || {
            assert!(child.try_wait().unwrap().is_none(), "The server stopped");
            std::net::TcpStream::connect(("127.0.0.1", self.port)).is_ok()
        });
    }
    fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            child.kill().unwrap();
            child.wait().unwrap();
        }
    }
    fn device(&self, name: &str) -> Arc<Engine> {
        let dir = self.dir.join(name).to_str().unwrap().to_owned();
        Engine::new(dir, Some(self.site())).unwrap()
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
        let _ = fs::remove_dir_all(&self.dir);
    }
}

type Position = Option<(u32, f64)>;

/// Publishes a book as the web client does, since the engine only reads.
fn publish(server: &Server, name: &str) -> String {
    let agent: ureq::Agent = ureq::Agent::config_builder().build().into();
    let post = |key: &str, cookie: &str, format: &str, body: String| {
        let mut reply = agent
            .post(format!("{}/api/{key}", server.site()))
            .header("X-Yeobaek", "1")
            .header("Cookie", cookie)
            .header("X-Format", format)
            .send(body)
            .unwrap();
        let cookie = reply.headers().get("set-cookie");
        let cookie = cookie.map(|c| c.to_str().unwrap().split(';').next().unwrap().to_owned());
        let value: Value =
            serde_json::from_str(&reply.body_mut().read_to_string().unwrap()).unwrap();
        (value, cookie.unwrap_or_default())
    };
    let user = json!({"name":name,"password":password(),"agreed":true});
    let (_, cookie) = post("signup", "", "", user.to_string());
    let text = format!("# 하나\n{}\n# 둘\n끝", "한글 문장입니다.\n".repeat(20000));
    let id = post("import", &cookie, "md", text).0["id"].clone();
    let meta = json!({"id":id,"title":"두 장","author":"글쓴이","description":"설명","genre":"소설","rights":true,"license":true});
    post("publish", &cookie, "", meta.to_string());
    id.as_str().unwrap().into()
}

/// The paragraphs of a part. Pictures are empty.
fn words(part: &Part) -> Vec<String> {
    let text = |paragraph: &Paragraph| match paragraph {
        Paragraph::Words { text, .. } => text.clone(),
        Paragraph::Picture { .. } => String::new(),
    };
    part.paragraphs.iter().map(text).collect()
}
fn position(engine: &Arc<Engine>, id: &str) -> Position {
    let volume = engine.clone().open(id.into()).unwrap();
    Some((volume.part, volume.offset))
}
fn ids(engine: &Engine, tab: Feed) -> Vec<String> {
    let books = engine.feed(tab, None, String::new());
    books.into_iter().map(|book| book.id).collect()
}
fn unsent(server: &Server, device: &str) -> bool {
    let file = server.dir.join(device).join("shelves/reader.json");
    let shelf: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    let mut items = shelf["items"].as_object().unwrap().values();
    items.any(|item| !item["unsent"].is_null())
}

#[test]
fn opened_book_stays_readable_offline_until_withdrawn() {
    let mut server = Server::new("books");
    let id = publish(&server, "author");
    let phone = server.device("phone");
    assert_eq!(ids(&phone, Feed::Latest).len(), 9);
    phone.refresh().unwrap();
    let book = &phone.feed(Feed::Latest, Some("소설".into()), "글쓴이".into())[0];
    assert_eq!((&book.id, book.title.as_str()), (&id, "두 장"));
    let author = phone.author(book.author_id.clone()).unwrap();
    assert_eq!((author.books.len(), author.fictional), (1, false));
    let volume = phone.clone().open(id.clone()).unwrap();
    assert!(volume.count > 2);
    assert_eq!(volume.chapters[1].part, volume.count - 1);
    let copy = server.dir.join(format!("phone/books/{id}"));
    let last = volume.count - 1;
    wait("parts kept", || copy.join(format!("{last}.txt")).exists());

    server.stop();
    let phone = server.device("phone");
    assert!(matches!(phone.refresh(), Err(EngineError::Offline)));
    assert!(ids(&phone, Feed::Home).contains(&id));
    phone.clone().open(id.clone()).unwrap();
    let part = phone.part(id.clone(), last).unwrap();
    assert_eq!(part.title.as_deref(), Some("둘"));
    assert_eq!(words(&part), ["끝"]);
    let first = phone.part(id.clone(), 0).unwrap();
    assert_eq!(first.introduction.as_deref(), Some("설명"));
    let new = server.device("new");
    assert!(matches!(new.open(id.clone()), Err(EngineError::Offline)));

    let hide = format!("UPDATE books SET visible=0 WHERE id='{id}'");
    sqlite(&server, &hide);
    server.start();
    let missing = phone.clone().open(id.clone());
    assert!(matches!(missing, Err(EngineError::Missing)));
    assert!(!copy.exists());
}

#[test]
fn opening_a_book_counts_one_view_a_day_and_shows_from_a_hundred() {
    let server = Server::new("views");
    let id = publish(&server, "author");
    let sql = |sql: String| sqlite(&server, &sql);
    let stored = |id: &str| sql(format!("SELECT n FROM views WHERE book='{id}'"));
    sql(format!("INSERT INTO views VALUES('{id}',98)"));
    let (phone, mac) = (server.device("phone"), server.device("mac"));
    let views = |device: &Engine| device.book(id.clone()).unwrap().views;
    phone.refresh().unwrap();
    phone.clone().open(id.clone()).unwrap();
    wait("view counted", || stored(&id) == "99");
    phone.clone().open("s0".into()).unwrap();
    wait("view counted", || stored("s0") == "1");
    phone.refresh().unwrap();
    assert_eq!(views(&phone), None);

    mac.sign_up("reader".into(), password(), true).unwrap();
    mac.refresh().unwrap();
    mac.clone().open(id.clone()).unwrap();
    wait("view shown", || views(&mac).as_deref() == Some("100"));
    phone.clone().open(id.clone()).unwrap();
    wait("view shown", || views(&phone).as_deref() == Some("100"));
    // Counts from the last visit stay visible without a connection.
    phone.refresh().unwrap();
    drop(phone);
    assert_eq!(views(&server.device("phone")).as_deref(), Some("100"));
}

#[test]
fn offline_positions_reach_other_devices_without_undoing_theirs() {
    let mut server = Server::new("positions");
    let (phone, mac) = (server.device("phone"), server.device("mac"));
    let code = phone.sign_up("reader".into(), password(), true).unwrap();
    assert_eq!(code.len(), 32);
    mac.log_in("Reader".into(), password()).unwrap();
    assert_eq!(mac.account().name.as_deref(), Some("reader"));
    phone.turn("s0".into(), 1, 0.5);
    phone.set_saved("s0".into(), true);
    phone.settle("s0".into());
    wait("sent by itself", || !unsent(&server, "phone"));
    mac.refresh().unwrap();
    assert_eq!(position(&mac, "s0"), Some((1, 0.5)));
    assert_eq!(ids(&mac, Feed::Library), ["s0"]);

    server.stop();
    phone.turn("s0".into(), 3, 0.5);
    phone.turn("s1".into(), 4, 0.25);
    phone.set_saved("s1".into(), true);
    assert!(matches!(phone.log_out(), Err(EngineError::Offline)));
    drop(phone);
    let phone = server.device("phone");
    assert_eq!(position(&phone, "s0"), Some((3, 0.5)));
    assert!(unsent(&server, "phone"));

    // The Mac reads s1 later than the phone did. Server times are in seconds.
    std::thread::sleep(Duration::from_millis(1100));
    server.start();
    mac.turn("s1".into(), 7, 0.5);
    wait("sent by itself", || !unsent(&server, "mac"));
    phone.refresh().unwrap();
    mac.refresh().unwrap();
    for device in [&phone, &mac] {
        assert_eq!(position(device, "s0"), Some((3, 0.5)));
        assert_eq!(position(device, "s1"), Some((7, 0.5)));
        assert!(device.is_saved("s1".into()));
    }
    assert!(!unsent(&server, "phone"));

    phone.finish("s0".into());
    phone.forget_reading("s1".into());
    phone.set_saved("s1".into(), false);
    wait("sent by itself", || !unsent(&server, "phone"));
    mac.refresh().unwrap();
    assert_eq!(ids(&mac, Feed::History), ["s0"]);
    assert_eq!(ids(&mac, Feed::Library), ["s0"]);
    assert!(mac.feed(Feed::History, None, String::new())[0].finished);
}

#[test]
fn accounts_keep_apart_and_leave_nothing_behind() {
    let server = Server::new("accounts");
    let phone = server.device("phone");
    phone.turn("s2".into(), 1, 0.0);
    phone.follow("s3".into(), true).unwrap();
    assert_eq!(ids(&phone, Feed::Following), ["s3"]);
    for (name, wrong) in [
        ("ab", true),
        ("a b", true),
        ("가나다", true),
        ("a_1", false),
    ] {
        assert_eq!(phone.wrong_name(name.into()), wrong, "{name}");
    }
    assert!(phone.wrong_password("가나다라마".into()));
    assert!(!phone.wrong_password("가나다라마바".into()));
    // The server draws the same lines.
    for (name, password) in [("ab", password()), ("a_1", "12345".into())] {
        assert!(phone.sign_up(name.into(), password, true).is_err());
    }
    let refused = phone.sign_up("reader".into(), password(), false);
    assert!(matches!(
        refused,
        Err(EngineError::Refused { status: 400, .. })
    ));
    let code = phone.sign_up("reader".into(), password(), true).unwrap();
    assert!(ids(&phone, Feed::History).is_empty());
    phone.follow("s4".into(), true).unwrap();
    phone.refresh().unwrap();
    assert_eq!(phone.followed()[0].name, "서이안");
    phone.log_out().unwrap();
    assert_eq!(phone.account().name, None);
    assert_eq!(ids(&phone, Feed::History), ["s2"]);
    assert!(!server.dir.join("phone/session").exists());
    assert!(!server.dir.join("phone/shelves/reader.json").exists());

    let taken = phone
        .sign_up("reader".into(), password(), true)
        .unwrap_err();
    assert!(phone.name_taken(taken.to_string()), "{taken}");
    let wrong = phone.log_in("reader".into(), "not-the-password".into());
    assert_eq!(
        wrong.unwrap_err().to_string(),
        "아이디와 인증 정보를 확인해 주세요."
    );
    let password = password() + "-new";
    phone
        .recover("reader".into(), code, password.clone())
        .unwrap();
    assert_eq!(ids(&phone, Feed::Following), ["s4"]);
    phone.delete_account(password.clone()).unwrap();
    assert_eq!(phone.account().name, None);
    assert!(phone.log_in("reader".into(), password).is_err());
}

#[test]
fn authors_publish_and_manage_their_books() {
    let server = Server::new("press");
    let phone = server.device("phone");
    let file = || {
        (
            "한글 원고.MD".to_owned(),
            "# 하나\n첫 문장.\n# 둘\n끝".as_bytes().to_vec(),
        )
    };
    let guest = phone.import_manuscript(file().0, file().1);
    assert!(matches!(
        guest,
        Err(EngineError::Refused { status: 401, .. })
    ));
    phone.sign_up("author".into(), password(), true).unwrap();
    assert!(!phone.account().admin);

    // macOS hands over the letters of a file name in pieces.
    let pieces = "\u{1112}\u{1161}\u{11ab}\u{1100}\u{1173}\u{11af} 원고.md";
    let draft = phone.import_manuscript(pieces.into(), file().1).unwrap();
    assert_eq!(draft.title, "한글 원고");
    let draft = phone.import_manuscript(file().0, file().1).unwrap();
    assert_eq!(
        (draft.title.as_str(), draft.chapters.len()),
        ("한글 원고", 2)
    );
    assert_eq!(draft.preview, "첫 문장.\n");
    let huge = phone.import_manuscript("a.txt".into(), vec![b'a'; 25_000_001]);
    assert_eq!(
        huge.unwrap_err().to_string(),
        "25 MB 이하의 파일을 선택하세요."
    );
    let unknown = phone.import_manuscript("a.hwp".into(), b"a".to_vec());
    assert_eq!(unknown.unwrap_err().to_string(), "지원하지 않는 형식입니다");

    let mut details = Details {
        title: "내 책".into(),
        author: "봄".into(),
        genre: "에세이".into(),
        description: "소개".into(),
    };
    let cover = include_bytes!("cover.jpg").to_vec();
    let refused = phone.publish(draft.id.clone(), details.clone(), None, true, false);
    assert!(matches!(
        refused,
        Err(EngineError::Refused { status: 400, .. })
    ));
    let id = draft.id;
    phone
        .publish(id.clone(), details.clone(), Some(cover.clone()), true, true)
        .unwrap();
    // It shows at once, without another refresh.
    assert_eq!(ids(&phone, Feed::Latest)[0], id);
    assert_eq!(ids(&phone, Feed::Library), std::slice::from_ref(&id));
    assert!(phone.cover(id.clone()).unwrap().starts_with(&[0xff, 0xd8]));

    details.title = "고친 책".into();
    phone.edit_book(id.clone(), details.clone(), None).unwrap();
    let book = phone.book(id.clone()).unwrap();
    assert_eq!((book.title.as_str(), book.has_cover), ("고친 책", true));
    let mine = phone.desk().unwrap().books;
    assert_eq!((mine.len(), &mine[0].details), (1, &details));
    assert!(mine[0].visible && mine[0].has_cover);

    let author = book.author_id;
    assert!(phone.profile(author.clone()).unwrap().mine);
    phone
        .set_introduction(author.clone(), "봄에 씁니다.".into())
        .unwrap();
    let reader = server.device("reader");
    let profile = reader.profile(author.clone()).unwrap();
    assert_eq!(
        (profile.introduction.as_str(), profile.mine),
        ("봄에 씁니다.", false)
    );
    assert!(!reader.profile("s0".into()).unwrap().introduction.is_empty());
    let found = |genre: Option<&str>, query: &str| {
        let genre = genre.map(String::from);
        phone.works(author.clone(), genre, query.into()).len()
    };
    assert_eq!((found(None, ""), found(Some("에세이"), " 고친 ")), (1, 1));
    assert_eq!((found(Some("소설"), ""), found(None, "없는 말")), (0, 0));

    phone.remove_book(id.clone()).unwrap();
    assert!(phone.book(id.clone()).is_none());
    assert!(phone.desk().unwrap().books.is_empty());
    assert!(!server.dir.join(format!("phone/covers/{id}")).exists());
}

#[test]
fn stanzas_stay_apart() {
    let server = Server::new("stanzas");
    let phone = server.device("phone");
    phone.sign_up("poet".into(), password(), true).unwrap();
    let text = "# 비고\n\n하나\n둘\n\n셋\n\u{3164}\n넷\n";
    let id = phone
        .import_manuscript("a.txt".into(), text.into())
        .unwrap()
        .id;
    let details = Details {
        title: "시".into(),
        author: "봄".into(),
        genre: "기타".into(),
        description: String::new(),
    };
    phone
        .publish(id.clone(), details, None, true, true)
        .unwrap();
    phone.clone().open(id.clone()).unwrap();
    let part = phone.part(id, 0).unwrap();
    let gaps: Vec<_> = part
        .paragraphs
        .iter()
        .map(|paragraph| matches!(paragraph, Paragraph::Words { gap: true, .. }))
        .collect();
    assert_eq!(words(&part), ["하나", "둘", "셋", "넷"]);
    assert_eq!(gaps, [false, true, true, false]);
}

#[test]
fn pictures_stay_in_the_text_and_open_offline() {
    let mut server = Server::new("pictures");
    let phone = server.device("phone");
    phone.sign_up("author".into(), password(), true).unwrap();
    let cover = STANDARD.encode(include_bytes!("cover.jpg"));
    let text = format!("앞\n![등대 하나](data:image/jpeg;base64,{cover})\n뒤\n![](없음.png)");
    let draft = phone
        .import_manuscript("a.md".into(), text.into_bytes())
        .unwrap();
    assert_eq!(draft.preview, "앞\n뒤\n");
    assert_eq!(
        draft.notice.as_deref(),
        Some("그림 1개를 넣었어요. 그림 1개는 넣지 못했어요.")
    );
    let details = Details {
        title: "그림책".into(),
        author: "봄".into(),
        genre: "에세이".into(),
        description: String::new(),
    };
    let id = draft.id;
    phone
        .publish(id.clone(), details, None, true, true)
        .unwrap();
    phone.clone().open(id.clone()).unwrap();
    let copy = server.dir.join(format!("phone/books/{id}/0.jpg"));
    wait("picture kept", || copy.exists());
    server.stop();
    let part = phone.part(id.clone(), 0).unwrap();
    assert_eq!(words(&part), ["앞", "", "뒤"]);
    let Paragraph::Picture {
        number,
        width,
        height,
        description,
    } = &part.paragraphs[1]
    else {
        panic!("{part:?}");
    };
    assert_eq!(
        (*width, *height, description.as_str()),
        (600, 870, "등대 하나")
    );
    let picture = phone.picture(id.clone(), *number).unwrap();
    assert!(picture.starts_with(&[0xff, 0xd8]));
    assert!(phone.picture(id, 9).is_err());
    assert!(phone.picture("../x".into(), 0).is_err());
}

#[test]
fn reports_are_moderated_and_appealed() {
    let server = Server::new("moderation");
    let id = publish(&server, "author");
    let author = server.device("author");
    author.log_in("author".into(), password()).unwrap();
    let reader = server.device("reader");
    reader.sign_up("reader".into(), password(), true).unwrap();
    let admin = server.device("admin");
    admin.sign_up("operator".into(), password(), true).unwrap();
    assert!(admin.overview().is_err());
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let status = Command::new(root.join("target/release/yeobaek"))
        .current_dir(&root)
        .args(["--admin", "operator"])
        .env("YB_DATA", server.dir.join("server"))
        .status();
    assert!(status.unwrap().success());
    admin.refresh().unwrap();
    assert!(admin.account().admin);

    let outcome = || reader.desk().unwrap().reports[0].outcome.clone();
    reader.report(id.clone(), "제 글이에요".into()).unwrap();
    assert_eq!(outcome(), "검토 중");
    let overview = admin.overview().unwrap();
    assert_eq!((overview.users, overview.books), (3, 1));
    let case = &overview.cases[0];
    assert_eq!((&case.book, case.reason.as_str()), (&id, "제 글이에요"));
    assert!(case.visible && case.created.is_some());
    admin.moderate(id.clone(), Decision::Dismiss).unwrap();
    assert_eq!(outcome(), "검토 후 공개 유지");
    assert!(admin.overview().unwrap().cases.is_empty());

    reader.report(id.clone(), "다시".into()).unwrap();
    admin
        .moderate(id.clone(), Decision::HideForCopyright)
        .unwrap();
    assert_eq!(outcome(), "공개 중지");
    assert!(admin.book(id.clone()).is_none());
    let mine = &author.desk().unwrap().books[0];
    assert_eq!(mine.hidden_reason.as_deref(), Some("저작권 침해 신고"));
    assert!(!mine.visible && mine.hidden_at.is_some() && mine.appealed_at.is_none());
    author.appeal(id.clone(), "직접 썼어요".into()).unwrap();
    assert!(author.desk().unwrap().books[0].appealed_at.is_some());
    let case = &admin.overview().unwrap().cases[0];
    assert_eq!(case.appeal.as_deref(), Some("직접 썼어요"));
    admin.moderate(id.clone(), Decision::Restore).unwrap();
    assert!(author.desk().unwrap().books[0].visible);

    // Connections are made in a browser, so this one is put there by hand.
    let grant = "INSERT INTO grants VALUES('c1','author','client','','claude.ai','t',1,'a','r',NULL,9999999999)";
    sqlite(&server, grant);
    let apps = author.desk().unwrap().connections;
    assert_eq!(
        (apps[0].name.as_str(), apps[0].host.as_str()),
        ("claude.ai", "claude.ai")
    );
    author.disconnect("c1".into()).unwrap();
    assert!(author.desk().unwrap().connections.is_empty());
}

#[test]
fn shorts_mix_books_without_repeating_or_keeping_them() {
    let mut server = Server::new("shorts");
    let id = publish(&server, "author");
    let phone = server.device("phone");
    phone.refresh().unwrap();
    let shorts = phone.clone().shorts();
    let round: Vec<_> = (0..10).map(|_| shorts.next().unwrap().unwrap()).collect();
    let mut books: Vec<_> = round.iter().map(|passage| &passage.book.id).collect();
    books.sort();
    books.dedup();
    assert_eq!(books.len(), 10);
    assert!(books.contains(&&id));
    assert!(!server.dir.join(format!("phone/books/{id}")).exists());
    for passage in &round {
        let book = &passage.book;
        phone.clone().open(book.id.clone()).unwrap();
        let part = phone.part(book.id.clone(), passage.part).unwrap();
        let first = passage.text.split('\n').next().unwrap();
        // A passage can join paragraphs, or stop inside a long one.
        let paragraph = words(&part)[passage.paragraph as usize].trim().to_owned();
        assert!(first.starts_with(&paragraph) || paragraph.starts_with(first));
    }

    // Built-in books carry on without a connection, and don't tell endings.
    server.stop();
    let offline = server.device("offline");
    let shorts = offline.shorts();
    let mut seen = std::collections::HashSet::new();
    while let Some(passage) = shorts.next().unwrap() {
        assert!(passage.part < 6);
        assert!(seen.insert((passage.book.id, passage.part, passage.paragraph)));
    }
    assert!(seen.len() > 100, "{}", seen.len());
}

#[test]
fn shorts_continue_after_a_lost_connection() {
    let mut server = Server::new("lost");
    let id = publish(&server, "author");
    let phone = server.device("phone");
    phone.refresh().unwrap();
    server.stop();
    let shorts = phone.shorts();
    let mut passages = 0;
    let lost = loop {
        match shorts.next() {
            Ok(Some(passage)) => {
                assert_ne!(passage.book.id, id);
                passages += 1;
            }
            result => break result,
        }
    };
    assert!(matches!(lost, Err(EngineError::Offline)));
    assert!(passages > 100);
    server.start();
    assert_eq!(shorts.next().unwrap().unwrap().book.id, id);
}

#[test]
fn built_in_books_need_no_connection() {
    let server = Server::new("originals");
    let dir = server.dir.join("alone").to_str().unwrap().to_owned();
    let engine = Engine::new(dir, Some("http://127.0.0.1:9".into())).unwrap();
    for book in engine.feed(Feed::Home, None, String::new()) {
        let volume = engine.clone().open(book.id.clone()).unwrap();
        assert_eq!((volume.count, volume.chapters.len()), (10, 10));
        let text: String = (0..10)
            .flat_map(|part| words(&engine.part(book.id.clone(), part).unwrap()))
            .collect();
        assert!(text.starts_with(&book.intro));
        assert_eq!((text.chars().count() as u32).div_ceil(500), book.minutes);
    }
    engine.turn("s6".into(), 99, f64::NAN);
    assert_eq!(engine.clone().open("s6".into()).unwrap().part, 9);
    let next = engine.next("s6".into(), vec!["s6".into(), "s1".into()]);
    assert_eq!(next.unwrap().id, "s1");
    for id in ["", "s9", "../shelves", "../../../../../../../../etc/x12"] {
        assert!(engine.clone().open(id.into()).is_err());
        assert!(engine.cover(id.into()).is_err());
    }
}
