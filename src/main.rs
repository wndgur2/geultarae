use rusqlite::{params, Connection as Db, OptionalExtension};
use serde_json::{json, Value as V};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Read,
    sync::Arc,
    time::{Duration, SystemTime},
};
use tiny_http::{Header, Request, Response, Server};
mod account;
mod convert;
mod limits;
mod mcp;
mod oauth;
mod pdf;
mod pictures;
mod press;
#[derive(Debug)]
struct Failure(u16, String);
type Result<T> = std::result::Result<T, Failure>;
impl From<&str> for Failure {
    fn from(s: &str) -> Self {
        Self(400, s.into())
    }
}
impl From<rusqlite::Error> for Failure {
    fn from(e: rusqlite::Error) -> Self {
        eprintln!("database: {e}");
        Self(500, "저장소 오류입니다. 다시 시도해 주세요.".into())
    }
}
/// Effective date of public/terms.html. Change both together.
const TERMS: &str = "2026-12-22";
fn now() -> i64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}
fn week() -> i64 {
    (now() / 86400 + 3) / 7
}
fn random() -> String {
    format!("{:032x}", rand::random::<u128>())
}
fn digest(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}
fn db() -> rusqlite::Result<Db> {
    let c = Db::open("yeobaek.sqlite3")?;
    c.busy_timeout(Duration::from_secs(5))?;
    c.execute_batch("PRAGMA foreign_keys=ON;PRAGMA secure_delete=ON;")?;
    Ok(c)
}
fn header<'a>(r: &'a Request, name: &'static str) -> &'a str {
    r.headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map_or("", |x| x.value.as_str())
}
fn body(r: &mut Request, n: u64) -> Result<Vec<u8>> {
    if r.body_length().unwrap_or_default() as u64 > n {
        return Err("허용 용량을 초과했습니다.".into());
    }
    let mut v = vec![];
    r.as_reader()
        .take(n + 1)
        .read_to_end(&mut v)
        .map_err(|_| "읽기 실패")?;
    if v.len() as u64 > n {
        return Err("허용 용량을 초과했습니다.".into());
    }
    Ok(v)
}
fn field<'a>(v: &'a V, k: &str, max: usize) -> Result<&'a str> {
    let s = v[k].as_str().unwrap_or("").trim();
    if s.is_empty() || s.chars().count() > max || s.contains('\0') {
        return Err("입력 내용을 확인해 주세요.".into());
    }
    Ok(s)
}
fn list(c: &Db, sql: &str, args: impl rusqlite::Params) -> Result<V> {
    let mut stmt = c.prepare(sql)?;
    let rows = stmt.query_map(args, |r| r.get::<_, String>(0))?;
    let mut out = vec![];
    for row in rows {
        out.push(serde_json::from_str::<V>(&row?).map_err(|_| "데이터 오류")?)
    }
    Ok(V::Array(out))
}
fn stats(c: &Db) -> Result<V> {
    let retained:i64=c.query_row("SELECT COUNT(*) FROM (SELECT user FROM activity WHERE week BETWEEN ?-3 AND ? GROUP BY user HAVING COUNT(*)=4)",[week(),week()],|r|r.get(0))?;
    let (users,books,active):(i64,i64,i64)=c.query_row("SELECT (SELECT COUNT(*) FROM users),(SELECT COUNT(*) FROM books WHERE visible),(SELECT COUNT(*) FROM activity WHERE week=?)",[week()],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
    Ok(json!({"retained":retained,"active":active,"users":users,"books":books}))
}
/// Counts a reader who opened a public book, once a day.
fn view(c: &Db, r: &Request, v: &V, user: &str) -> Result<V> {
    let id = field(v, "id", 32)?;
    let public = matches!(id.as_bytes(), [b's', b'0'..=b'8'])
        || c.query_row(
            "SELECT EXISTS(SELECT 1 FROM books WHERE id=? AND visible)",
            [id],
            |r| r.get(0),
        )?;
    if !public {
        return Err(Failure(404, "공개된 책을 찾을 수 없어요.".into()));
    }
    if limits::first_view(r, user, id) {
        c.execute(
            "INSERT INTO views VALUES(?,1) ON CONFLICT(book) DO UPDATE SET n=n+1",
            [id],
        )?;
    }
    let views: i64 = c
        .query_row("SELECT n FROM views WHERE book=?", [id], |r| r.get(0))
        .optional()?
        .unwrap_or(0);
    Ok(json!({ "views": views }))
}
fn cleanup(c: &Db) -> rusqlite::Result<()> {
    c.execute_batch("DELETE FROM drafts WHERE created<unixepoch()-86400; DELETE FROM sessions WHERE expires<unixepoch(); DELETE FROM codes WHERE expires<unixepoch(); DELETE FROM activity WHERE week<(unixepoch()/86400+3)/7-3;")?;
    c.execute(
        "DELETE FROM grants WHERE expires<unixepoch()-?",
        [oauth::IDLE],
    )?;
    Ok(())
}
/// Without the TLS proxy, only this machine may call the server.
fn local_only(r: &Request) -> Result<()> {
    let host = header(r, "Host").split(':').next().unwrap_or("");
    if env::var_os("YB_SECURE").is_none() && !matches!(host, "127.0.0.1" | "localhost") {
        return Err(Failure(403, "서비스 주소를 확인하세요.".into()));
    }
    Ok(())
}
/// The address the visitor used, without a trailing slash.
fn site(r: &Request) -> String {
    let scheme = if env::var_os("YB_SECURE").is_some() {
        "https"
    } else {
        "http"
    };
    format!("{scheme}://{}", header(r, "Host"))
}
fn api(r: &mut Request, key: &str, cookie: &mut Option<String>) -> Result<V> {
    let method = r.method().as_str().to_owned();
    local_only(r)?;
    let mut c = db()?;
    if key == "health" {
        c.query_row("SELECT COUNT(*) FROM users", [], |r| r.get::<_, i64>(0))?;
        return Ok(json!({"ok":true}));
    }
    let sid = header(r, "Cookie")
        .split(';')
        .find_map(|s| s.trim().strip_prefix("yb="))
        .map(digest)
        .unwrap_or_default();
    let (user,admin):(String,bool)=c.query_row("SELECT name,admin FROM sessions JOIN users ON user=name WHERE token=? AND expires>unixepoch()",[&sid],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.unwrap_or_default();
    if method == "GET" {
        return match key {
            "me" => {
                let shelf = list(
                    &c,
                    "SELECT json_object('id',book,'saved',saved,'pos',position,'time',modified)
                    FROM shelf WHERE user=?",
                    [&user],
                )?;
                let following = list(
                    &c,
                    "SELECT json_quote(author) FROM subscriptions WHERE user=?",
                    [&user],
                )?;
                Ok(json!({"name":user,"admin":admin,"contact":contact(),"shelf":shelf,"following":following}))
            }
            "books" => list(
                &c,
                "SELECT json_set(json_remove(meta,'$.toc','$.description'),
                    '$.authorId',a.id,
                    '$.excerpt',coalesce(json_extract(meta,'$.excerpt'),
                      (SELECT substr(body,1,170) FROM parts WHERE book=books.id AND n=0)),
                    '$.chars',coalesce(json_extract(meta,'$.chars'),
                      (SELECT sum(length(body)) FROM parts WHERE book=books.id)))
                FROM books JOIN authors a ON a.user=books.user AND a.pen=json_extract(meta,'$.author')
                WHERE visible ORDER BY created DESC,books.rowid DESC",
                [],
            ),
            // Apart from the books, since the bundled ones are not in that list.
            "views" => {
                let views: String = c.query_row(
                    "SELECT json_group_object(book,n) FROM views WHERE book GLOB 's[0-8]'
                     OR book IN (SELECT id FROM books WHERE visible)",
                    [],
                    |r| r.get(0),
                )?;
                Ok(serde_json::from_str(&views).map_err(|_| "데이터 오류")?)
            }
            "mine" if !user.is_empty() => list(
                &c,
                "SELECT json_set(meta,'$.visible',visible,'$.authorId',a.id,
                    '$.hidden',n.reason,'$.hiddenAt',n.created,'$.appealed',n.appealed)
                FROM books JOIN authors a ON a.user=books.user AND a.pen=json_extract(meta,'$.author')
                LEFT JOIN notices n ON n.book=books.id AND NOT visible
                WHERE books.user=? ORDER BY books.created DESC",
                [&user],
            ),
            "reports" if !user.is_empty() => list(
                &c,
                "SELECT json_object('title',json_extract(meta,'$.title'),'created',r.created,
                    'closed',closed,'visible',visible)
                FROM reports r JOIN books b ON b.id=book WHERE r.user=? ORDER BY r.created DESC",
                [&user],
            ),
            "connections" if !user.is_empty() => oauth::connections(&c, &user),
            _ if key.starts_with("authors/") => {
                let id = &key["authors/".len()..];
                c.query_row(
                    "SELECT a.bio, a.user=? FROM authors a WHERE a.id=? AND EXISTS (
                     SELECT 1 FROM books b WHERE b.user=a.user AND b.visible
                     AND json_extract(b.meta,'$.author')=a.pen)",
                    params![user, id],
                    |r| Ok(json!({"bio":r.get::<_,String>(0)?, "owner":r.get::<_,bool>(1)?})),
                ).optional()?.ok_or_else(|| Failure(404, "공개된 작가 프로필이 없어요.".into()))
            }
            "admin" if admin => {
                let reports = list(
                    &c,
                    "SELECT json_object('id',r.id,'book',b.id,'title',json_extract(meta,'$.title'),
                    'reason',r.reason,'created',r.created,'visible',visible,
                    'appeal',n.appeal,'appealed',n.appealed)
                    FROM reports r JOIN books b ON b.id=r.book LEFT JOIN notices n ON n.book=b.id
                    WHERE NOT closed OR NOT visible
                    UNION ALL SELECT json_object('book',b.id,'title',json_extract(b.meta,'$.title'),
                    'reason','신고자 탈퇴','visible',0,'appeal',n.appeal,'appealed',n.appealed)
                    FROM books b LEFT JOIN notices n ON n.book=b.id WHERE NOT b.visible
                    AND NOT EXISTS(SELECT 1 FROM reports r WHERE r.book=b.id)",
                    [],
                )?;
                Ok(json!({"stats":stats(&c)?,"reports":reports}))
            }
            _ => Err(Failure(404, "요청을 찾지 못했어요.".into())),
        };
    }
    if method != "POST"
        || header(r, "X-Yeobaek") != "1"
        || matches!(header(r, "Sec-Fetch-Site"), "cross-site" | "same-site")
    {
        return Err(Failure(403, "허용되지 않은 요청입니다.".into()));
    }
    limits::check(r, key)?;
    if !matches!(key, "login" | "signup" | "recover" | "authorize" | "view") && user.is_empty() {
        return Err(Failure(401, "로그인 후 다시 시도해 주세요.".into()));
    }
    if !header(r, "X-Account").is_empty() && header(r, "X-Account") != user {
        return Err(Failure(
            409,
            "계정이 변경됐어요. 페이지를 새로고침하세요.".into(),
        ));
    }
    if key == "import" {
        return press::import(&mut c, r, &user);
    }
    let v: V = serde_json::from_slice(&body(
        r,
        if matches!(key, "publish" | "edit") {
            3000000
        } else {
            8192
        },
    )?)
    .map_err(|_| "입력 오류")?;
    if matches!(
        key,
        "signup" | "login" | "recover" | "logout" | "delete-account"
    ) {
        return account::auth(&mut c, key, &v, &user, &sid, cookie);
    }
    if key == "view" {
        return view(&c, r, &v, &user);
    }
    if key == "authorize" {
        return oauth::authorize(&c, &v, &user, &site(r));
    }
    if user.is_empty() {
        return Err(Failure(401, "로그인 후 다시 시도해 주세요.".into()));
    }
    if key == "disconnect" {
        return oauth::disconnect(&c, &v, &user);
    }
    press::action(&mut c, key, &v, &user, admin)
}
/// Shown to everyone as the operator, privacy officer and rights contact.
fn contact() -> String {
    env::var("YB_CONTACT")
        .ok()
        .filter(|contact| !contact.trim().is_empty())
        .unwrap_or_else(|| "Lee Junghyeok · dkandjsl@gmail.com".into())
}
type Asset = (&'static str, Vec<u8>);
fn asset(url: &str, root: &std::path::Path) -> Result<Asset> {
    let missing = || Failure(404, "파일을 찾지 못했어요.".into());
    if let Some(rest) = url.strip_prefix("/data/") {
        let (id, file) = rest.split_once('/').ok_or_else(missing)?;
        let c = db()?;
        if file == "book.json" {
            let meta: String = c
                .query_row("SELECT meta FROM books WHERE visible AND id=?", [id], |r| {
                    r.get(0)
                })
                .optional()?
                .ok_or_else(missing)?;

            return Ok(("application/json", meta.into_bytes()));
        }
        if file == "cover.jpg" {
            return Ok((
                "image/jpeg",
                c.query_row(
                    "SELECT cover FROM books WHERE id=? AND visible AND cover IS NOT NULL",
                    [id],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(missing)?,
            ));
        }
        if let Some(n) = file
            .strip_suffix(".jpg")
            .and_then(|s| s.parse::<u32>().ok())
        {
            return Ok((
                "image/jpeg",
                c.query_row(
                    "SELECT data FROM pictures JOIN books ON id=book WHERE visible AND book=? AND n=?",
                    params![id, n],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(missing)?,
            ));
        }
        let n = file
            .strip_suffix(".txt")
            .and_then(|s| s.parse::<u32>().ok())
            .ok_or_else(missing)?;
        let s: String = c
            .query_row(
                "SELECT body FROM parts JOIN books ON id=book WHERE visible AND book=? AND n=?",
                params![id, n],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(missing)?;
        return Ok(("text/plain; charset=utf-8", s.into_bytes()));
    }
    let path = if url == "/" {
        "index.html"
    } else {
        url.trim_start_matches('/')
    };
    if path.contains("..") || path.contains('\\') || path.contains('%') {
        return Err(missing());
    }
    let mime = match path.rsplit('.').next().unwrap() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css",
        "js" => "text/javascript",
        "jpg" => "image/jpeg",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return Err(missing()),
    };
    let data = fs::read(root.join(path)).map_err(|_| missing())?;
    if path.ends_with(".html") {
        let page = String::from_utf8(data).map_err(|_| missing())?;
        let contact = contact()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        return Ok((mime, page.replace("{{contact}}", &contact).into_bytes()));
    }
    Ok((mime, data))
}
fn handle(mut r: Request, root: &std::path::Path) {
    let url = r.url().split('?').next().unwrap().to_owned();
    let site = site(&r);
    let mut cookie = None;
    let result = if let Some(key) = url.strip_prefix("/api/") {
        api(&mut r, key, &mut cookie).map(|v| (200, "application/json", v.to_string().into_bytes()))
    } else if url == "/mcp" {
        mcp::handle(&mut r, root, &site).map(|(code, data)| (code, "application/json", data))
    } else if url.starts_with("/oauth/") || url.starts_with("/.well-known/oauth-") {
        oauth::handle(&mut r, &url, &site).map(|(code, data)| (code, "application/json", data))
    } else {
        asset(&url, root).map(|(mime, data)| (200, mime, data))
    };
    let (code, mime, data) = match result {
        Ok(reply) => reply,
        Err(Failure(code, msg)) => (
            code,
            "application/json",
            json!({"error":msg}).to_string().into_bytes(),
        ),
    };
    let mut resp = Response::from_data(data).with_status_code(code);
    let mut add = |k: &str, v: &str| resp.add_header(Header::from_bytes(k, v).unwrap());
    add("Content-Type", mime);
    add("X-Content-Type-Options", "nosniff");
    add("Referrer-Policy", "same-origin");
    add("Content-Security-Policy","default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    add(
        "Cache-Control",
        if url.starts_with("/art/") {
            "public, max-age=86400"
        } else if url == "/mcp"
            || ["/api/", "/data/", "/oauth/"]
                .iter()
                .any(|path| url.starts_with(path))
        {
            "private, no-store"
        } else {
            "no-cache"
        },
    );
    if code == 405 {
        add("Allow", "POST");
    }
    if code == 401 && url == "/mcp" {
        add("WWW-Authenticate", &oauth::challenge(&site));
    }
    if let Some(token) = cookie {
        add(
            "Set-Cookie",
            &format!(
                "yb={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={}{}",
                if token.is_empty() { 0 } else { 2592000 },
                if env::var_os("YB_SECURE").is_some() {
                    "; Secure"
                } else {
                    ""
                }
            ),
        )
    }
    let _ = r.respond(resp);
}
fn main() {
    let root = Arc::new(fs::canonicalize("public").unwrap());
    let dir = env::var("YB_DATA").unwrap_or_else(|_| "data".into());
    fs::create_dir_all(&dir).unwrap();
    env::set_current_dir(dir).unwrap();
    let c = db().unwrap();
    c.execute_batch(include_str!("schema.sql")).unwrap();
    cleanup(&c).unwrap();
    let args: Vec<_> = env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--retention") => {
            println!("{}", stats(&c).ok().unwrap());
            return;
        }
        Some("--admin") => {
            assert_eq!(
                c.execute("UPDATE users SET admin=1 WHERE name=?", [&args[2]])
                    .unwrap(),
                1
            );
            return;
        }
        Some("--backup") => {
            let path = std::path::Path::new(&args[2]);
            assert!(path.is_absolute() && !path.exists());
            c.backup("main", path, None).unwrap();
            return;
        }
        None => {}
        _ => panic!("unknown command"),
    }
    drop(c);
    pdf::tidy();
    let bind = env::var("YB_BIND").unwrap_or_else(|_| "127.0.0.1:4173".into());
    assert!(
        bind.starts_with("127.0.0.1:") || env::var_os("YB_SECURE").is_some(),
        "Require TLS proxy and YB_SECURE"
    );
    let server = Arc::new(Server::http(&bind).unwrap());
    println!("Listening on {bind}");
    for _ in 0..8 {
        let (s, root) = (server.clone(), root.clone());
        std::thread::spawn(move || {
            for r in s.incoming_requests() {
                handle(r, &root)
            }
        });
    }
    loop {
        std::thread::sleep(Duration::from_secs(3600));
        if let Ok(c) = db() {
            let _ = cleanup(&c);
        }
    }
}

#[test]
fn four_consecutive_weeks_only() {
    let c = Db::open_in_memory().unwrap();
    c.execute_batch(include_str!("schema.sql")).unwrap();
    for (u, offsets) in [
        ("alice", [0, 1, 2, 3]),
        ("bob", [1, 2, 3, 4]),
        ("carol", [0, 1, 3, 4]),
    ] {
        c.execute("INSERT INTO users VALUES(?,'x','x',0)", [u])
            .unwrap();
        for d in offsets {
            c.execute("INSERT INTO activity VALUES(?,?)", params![u, week() - d])
                .unwrap();
        }
    }
    assert_eq!(
        stats(&c).unwrap(),
        json!({"retained":1,"users":3,"books":0,"active":2})
    );
}

#[test]
fn upgrade_links_existing_books_and_keeps_profile_on_restart() {
    let c = Db::open_in_memory().unwrap();
    c.execute_batch("PRAGMA foreign_keys=ON;
        CREATE TABLE users(name TEXT PRIMARY KEY, password TEXT, recovery TEXT, admin INTEGER);
        CREATE TABLE books(id TEXT PRIMARY KEY,user TEXT REFERENCES users(name) ON DELETE CASCADE,created INTEGER,meta TEXT,cover BLOB,visible INTEGER DEFAULT 1);
        INSERT INTO users VALUES ('writer','x','x',0);
        INSERT INTO books(id,user,meta) VALUES ('a','writer','{\"author\":\"봄\"}'),('b','writer','{\"author\":\"봄\"}');
        PRAGMA user_version=1;").unwrap();
    let schema = include_str!("schema.sql");
    c.execute_batch(schema).unwrap();
    let id: String = c
        .query_row("SELECT id FROM authors WHERE pen='봄'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(c.execute("UPDATE authors SET bio='소개'", []).unwrap(), 1);
    c.execute_batch(schema).unwrap();
    assert_eq!(
        c.query_row("SELECT bio FROM authors WHERE id=?", [id], |r| r
            .get::<_, String>(0))
            .unwrap(),
        "소개"
    );
    c.execute("DELETE FROM users", []).unwrap();
    assert_eq!(
        c.query_row("SELECT count(*) FROM authors", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        0
    );
}
