//! The part of 글타래 shared by the iOS, macOS and Android apps.
//!
//! It knows the catalog, recommends books, keeps the login, stores opened books
//! for offline reading and carries reading positions between devices. Each app
//! only draws what this returns.
//!
//! Functions that can fail may wait for the network. Call them off the main
//! thread. The others answer from memory.
mod catalog;
mod client;
pub mod pictures;
pub mod press;
pub mod recommend;
mod shelf;
pub mod shorts;
mod store;

pub use catalog::{Listing, ORIGINALS};
use client::Client;
use pictures::{paragraph, paragraphs, Paragraph};
use recommend::{Index, Past};
use serde_json::{json, Value};
use shelf::{Shelf, FINISHED};
use shorts::Shorts;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{mpsc, Arc, Mutex, MutexGuard, Weak},
    time::{Duration, SystemTime},
};
use store::Store;

uniffi::setup_scaffolding!();

const SITE: &str = "https://geultarae.leejunghyeok.com";
const GENRES: [&str; 6] = ["소설", "에세이", "인문", "자기계발", "여행", "기타"];

#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum EngineError {
    #[error("인터넷 연결을 확인해 주세요.")]
    Offline,
    #[error("{reason}")]
    Refused { status: u16, reason: String },
    #[error("책을 찾을 수 없어요.")]
    Missing,
    #[error("기기에 저장하지 못했어요.")]
    Storage,
}
type Result<T> = std::result::Result<T, EngineError>;

#[derive(Clone, Copy, Debug, PartialEq, uniffi::Enum)]
pub enum Feed {
    Home,
    Latest,
    Following,
    History,
    Library,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Book {
    pub id: String,
    pub title: String,
    pub author: String,
    pub author_id: String,
    pub genre: String,
    pub intro: String,
    /// Estimated reading time at 500 characters a minute.
    pub minutes: u32,
    /// Whether `cover` has a picture for it.
    pub has_cover: bool,
    /// Cell of the bundled 3 × 3 cover picture, for the built-in books.
    pub tile: Option<u8>,
    /// Hue in degrees of the generated cover.
    pub hue: u32,
    pub saved: bool,
    /// From 0 to 1. Absent before the first page is turned.
    pub progress: Option<f64>,
    pub finished: bool,
    /// How many readers opened it, such as 120 or 1.2만. Absent below 100.
    pub views: Option<String>,
    /// Why it is recommended.
    pub reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Author {
    pub id: String,
    pub name: String,
    pub genres: Vec<String>,
    pub following: bool,
    /// A pen name made up for the built-in books.
    pub fictional: bool,
    pub books: Vec<Book>,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Chapter {
    pub title: String,
    pub part: u32,
}

/// A book ready to read, at the reader's last position.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Volume {
    pub id: String,
    pub title: String,
    pub author: String,
    pub chapters: Vec<Chapter>,
    /// Number of parts. A long section spans several.
    pub count: u32,
    pub part: u32,
    pub offset: f64,
    pub can_report: bool,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Part {
    /// Set on the first part of a section.
    pub title: Option<String>,
    /// The author's introduction, before the first part.
    pub introduction: Option<String>,
    pub paragraphs: Vec<Paragraph>,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Account {
    /// Absent for a guest.
    pub name: Option<String>,
    /// Whether this is an operator, who handles reports.
    pub admin: bool,
}

struct State {
    shelf: Shelf,
    books: Vec<Listing>,
    views: HashMap<String, u64>,
    index: Option<Index>,
}

#[derive(uniffi::Object)]
pub struct Engine {
    client: Client,
    store: Store,
    state: Mutex<State>,
    /// Held during an exchange, so an older shelf can't arrive last.
    exchange: Mutex<()>,
    keeping: Mutex<HashSet<String>>,
    changed: mpsc::Sender<()>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Milliseconds, the unit of reading times on the server.
fn now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn is_book_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

#[uniffi::export]
impl Engine {
    /// `dir` is a private folder of the app. `site` overrides the service, for tests.
    #[uniffi::constructor]
    pub fn new(dir: String, site: Option<String>) -> Result<Arc<Self>> {
        let store = Store::open(Path::new(&dir)).map_err(|_| EngineError::Storage)?;
        let name: String = store.load("reader.json").unwrap_or_default();
        let shelf = store.load(&Shelf::file(&name)).unwrap_or(Shelf {
            name,
            ..Shelf::default()
        });
        let (changed, changes) = mpsc::channel();
        let engine = Arc::new(Self {
            client: Client::new(site.as_deref().unwrap_or(SITE), store.clone()),
            state: Mutex::new(State {
                shelf,
                books: store.load("books.json").unwrap_or_default(),
                views: store.load("views.json").unwrap_or_default(),
                index: None,
            }),
            store,
            exchange: Mutex::default(),
            keeping: Mutex::default(),
            changed,
        });
        let weak = Arc::downgrade(&engine);
        std::thread::spawn(move || send_changes(weak, changes));
        Ok(engine)
    }

    /// Exchanges the shelf and fetches the public list. Before this, and when it
    /// fails, everything shows what this device saw last.
    pub fn refresh(&self) -> Result<()> {
        self.meet()?;
        let list = self.client.json("/api/books")?;
        let books: Vec<Listing> = list
            .as_array()
            .ok_or(EngineError::Offline)?
            .iter()
            .filter_map(|book| serde_json::from_value(book.clone()).ok())
            .collect();
        self.store.save("books.json", &books);
        // The list works without the counts.
        let views = self.client.json("/api/views").ok();
        let views = views.and_then(|views| serde_json::from_value(views).ok());
        let mut state = lock(&self.state);
        if let Some(views) = views {
            self.store.save("views.json", &views);
            state.views = views;
        }
        state.books = books;
        state.index = None;
        Ok(())
    }

    pub fn genres(&self) -> Vec<String> {
        GENRES.map(String::from).to_vec()
    }

    pub fn feed(&self, feed: Feed, genre: Option<String>, query: String) -> Vec<Book> {
        let state = &mut *lock(&self.state);
        let query = query.trim();
        if feed == Feed::Home && genre.is_none() && query.is_empty() {
            let picks = state.picks();
            return recommend::home(&state.books, &ORIGINALS, &picks)
                .into_iter()
                .map(|book| Book {
                    reason: picks
                        .iter()
                        .find(|pick| pick.id == book.id)
                        .map(|pick| pick.reason.clone()),
                    ..state.show(book)
                })
                .collect();
        }
        let item = |book: &Listing| state.shelf.items.get(&book.id);
        let mut books: Vec<_> = state
            .all()
            .filter(|book| match feed {
                Feed::Home | Feed::Latest => true,
                Feed::Following => state.shelf.following.contains(&book.author_id),
                Feed::History => item(book).is_some_and(|item| item.pos.is_some()),
                Feed::Library => item(book).is_some_and(|item| item.saved),
            })
            .filter(|book| book.matches(genre.as_deref(), query))
            .collect();
        match feed {
            Feed::Latest | Feed::Following => {
                books.sort_by_key(|book| std::cmp::Reverse(book.created))
            }
            Feed::History => {
                books.sort_by_key(|book| std::cmp::Reverse(item(book).map(|item| item.time)))
            }
            _ => {}
        }
        books.into_iter().map(|book| state.show(book)).collect()
    }

    pub fn book(&self, id: String) -> Option<Book> {
        let state = lock(&self.state);
        let book = state.all().find(|book| book.id == id)?;
        Some(state.show(book))
    }

    /// Starts a feed of passages: personal picks first, then unread books.
    pub fn shorts(self: Arc<Self>) -> Arc<Shorts> {
        let (mut picks, mut rest) = (vec![], vec![]);
        {
            let state = &mut *lock(&self.state);
            let ids: Vec<_> = state.picks().into_iter().map(|pick| pick.id).collect();
            for book in state.all() {
                if let Some(rank) = ids.iter().position(|id| *id == book.id) {
                    picks.push((rank, book.clone()));
                } else {
                    let item = state.shelf.items.get(&book.id);
                    rest.push((item.is_some_and(|item| item.pos.is_some()), book.clone()));
                }
            }
        }
        picks.sort_by_key(|(rank, _)| *rank);
        let picks = picks.into_iter().map(|(_, book)| book).collect();
        Arc::new(Shorts::new(self, picks, rest))
    }

    /// Authors the reader follows who have a public book.
    pub fn followed(&self) -> Vec<Author> {
        let ids = lock(&self.state).shelf.following.clone();
        ids.into_iter().filter_map(|id| self.author(id)).collect()
    }

    /// The author's books, narrowed down like a feed.
    pub fn works(&self, author: String, genre: Option<String>, query: String) -> Vec<Book> {
        let state = lock(&self.state);
        state
            .all()
            .filter(|book| book.author_id == author)
            .filter(|book| book.matches(genre.as_deref(), query.trim()))
            .map(|book| state.show(book))
            .collect()
    }

    pub fn author(&self, id: String) -> Option<Author> {
        let state = lock(&self.state);
        let books: Vec<_> = state.all().filter(|book| book.author_id == id).collect();
        let first = books.first()?;
        let mut genres = vec![];
        for book in &books {
            if !genres.contains(&book.genre) {
                genres.push(book.genre.clone());
            }
        }
        Some(Author {
            name: first.author.clone(),
            genres,
            following: state.shelf.following.contains(&id),
            fictional: first.tile.is_some(),
            books: books.iter().map(|book| state.show(book)).collect(),
            id,
        })
    }

    /// The picture of a book with `has_cover`, as JPEG.
    pub fn cover(&self, id: String) -> Result<Vec<u8>> {
        if !is_book_id(&id) {
            return Err(EngineError::Missing);
        }
        let file = format!("covers/{id}");
        // Authors can replace a cover, so look again after a day.
        let day = Duration::from_secs(86400);
        if self.store.age(&file).is_some_and(|age| age < day) {
            if let Some(cover) = self.store.read(&file) {
                return Ok(cover);
            }
        }
        match self.client.get(&format!("/data/{id}/cover.jpg")) {
            Ok(cover) => {
                self.store.write(&file, &cover);
                Ok(cover)
            }
            Err(EngineError::Offline) => self.store.read(&file).ok_or(EngineError::Offline),
            Err(e) => Err(e),
        }
    }

    /// Opens a book and downloads the rest of it, to finish it offline.
    pub fn open(self: Arc<Self>, id: String) -> Result<Volume> {
        let (part, offset, _) = lock(&self.state)
            .shelf
            .items
            .get(&id)
            .and_then(|item| item.pos)
            .unwrap_or_default();
        let volume = if let Some(book) = ORIGINALS.iter().find(|book| book.id == id) {
            let chapters = catalog::manuscript(&id).ok_or(EngineError::Missing)?;
            Volume {
                title: book.title.clone(),
                author: book.author.clone(),
                chapters: chapters
                    .iter()
                    .zip(0..)
                    .map(|((title, _), part)| Chapter {
                        title: (*title).into(),
                        part,
                    })
                    .collect(),
                count: book.count,
                part,
                offset,
                can_report: false,
                id,
            }
        } else {
            let meta = self.meta(&id)?;
            let text = |key: &str| meta[key].as_str().unwrap_or_default().to_owned();
            let count = meta["count"].as_u64().unwrap_or(0) as u32;
            self.keep(&id, count);
            Volume {
                title: text("title"),
                author: text("author"),
                chapters: chapters(&meta),
                count,
                part,
                offset,
                can_report: true,
                id,
            }
        };
        if volume.count == 0 {
            return Err(EngineError::Missing);
        }
        self.count_view(&volume.id);
        let part = volume.part.min(volume.count - 1);
        Ok(Volume { part, ..volume })
    }

    /// The text of an opened book.
    pub fn part(&self, id: String, part: u32) -> Result<Part> {
        if let Some(chapters) = catalog::manuscript(&id) {
            let (title, text) = chapters.get(part as usize).ok_or(EngineError::Missing)?;
            return Ok(Part {
                title: Some((*title).into()),
                introduction: None,
                paragraphs: paragraphs(text),
            });
        }
        let text = self.text(&id, part)?;
        let meta: Value = self
            .store
            .load(&format!("books/{id}/book.json"))
            .ok_or(EngineError::Missing)?;
        Ok(Part {
            title: chapters(&meta)
                .into_iter()
                .find(|section| section.part == part)
                .map(|section| section.title),
            introduction: meta["description"]
                .as_str()
                .filter(|text| part == 0 && !text.is_empty())
                .map(String::from),
            paragraphs: paragraphs(&String::from_utf8_lossy(&text)),
        })
    }

    /// Remembers the first visible page: `offset` is its place in the part,
    /// from 0 up to but not including 1.
    pub fn turn(&self, id: String, part: u32, offset: f64) {
        let offset = if offset.is_finite() {
            offset.clamp(0.0, 0.999_999)
        } else {
            0.0
        };
        self.change(&id, |item, now| {
            let state = item.pos.map_or(0, |(_, _, state)| state);
            item.pos = Some((part, offset, state));
            item.time = now;
        });
    }

    /// Call after ten seconds in the reader. Counts as reading this week.
    pub fn settle(&self, id: String) {
        lock(&self.state).shelf.active = Some(id.clone());
        self.change(&id, |item, _| {
            if let Some((_, _, state @ 0)) = &mut item.pos {
                *state = 1;
            }
        });
    }

    /// Call when the reader goes past the last page.
    pub fn finish(&self, id: String) {
        lock(&self.state).shelf.active = Some(id.clone());
        self.change(&id, |item, now| {
            item.pos = Some((0, 0.0, FINISHED));
            item.time = now;
        });
    }

    /// What to offer after `id`, given the list it was opened from.
    pub fn next(&self, id: String, list: Vec<String>) -> Option<Book> {
        let state = lock(&self.state);
        let list = if list.len() > 1 {
            list
        } else {
            state.all().map(|book| book.id.clone()).collect()
        };
        let after = list
            .iter()
            .position(|item| *item == id)
            .map_or(0, |i| i + 1);
        let next = &list[after % list.len()];
        let book = state.all().find(|book| book.id == *next && *next != id)?;
        Some(state.show(book))
    }

    pub fn set_saved(&self, id: String, saved: bool) {
        self.change(&id, |item, now| {
            item.saved = saved;
            if item.pos.is_none() {
                item.time = now;
            }
        });
    }

    pub fn is_saved(&self, id: String) -> bool {
        let state = lock(&self.state);
        state.shelf.items.get(&id).is_some_and(|item| item.saved)
    }

    pub fn forget_reading(&self, id: String) {
        self.change(&id, |item, now| {
            item.pos = None;
            item.time = now;
        });
    }

    pub fn follow(&self, author: String, following: bool) -> Result<()> {
        let _exchange = lock(&self.exchange);
        let account = self.name();
        if !account.is_empty() {
            let body = json!({"id":author,"following":following});
            self.client.post("subscribe", &account, &body)?;
        }
        let shelf = &mut lock(&self.state).shelf;
        shelf.following.retain(|id| *id != author);
        if following {
            shelf.following.push(author);
        }
        self.store.save(&Shelf::file(&shelf.name), shelf);
        Ok(())
    }

    pub fn account(&self) -> Account {
        let shelf = &lock(&self.state).shelf;
        Account {
            name: Some(shelf.name.clone()).filter(|name| !name.is_empty()),
            admin: shelf.admin,
        }
    }

    /// The server refuses such names. The screens say so beside the field.
    pub fn wrong_name(&self, name: String) -> bool {
        !(3..=32).contains(&name.len())
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    }

    pub fn wrong_password(&self, password: String) -> bool {
        password.chars().count() < 6
    }

    /// Whether signing up failed for the name alone. The screens say so beside the field.
    pub fn name_taken(&self, failure: String) -> bool {
        failure.starts_with("이미 사용 중인 아이디")
    }

    pub fn log_in(&self, name: String, password: String) -> Result<()> {
        self.enter("login", json!({"name":name,"password":password}))?;
        Ok(())
    }

    /// Returns the recovery code, which is never shown again. `agreed` says that
    /// the reader is at least 14 and accepted the terms.
    pub fn sign_up(&self, name: String, password: String, agreed: bool) -> Result<String> {
        self.enter(
            "signup",
            json!({"name":name,"password":password,"agreed":agreed}),
        )
    }

    /// Sets a new password and returns the next recovery code.
    pub fn recover(&self, name: String, code: String, password: String) -> Result<String> {
        self.enter(
            "recover",
            json!({"name":name,"code":code,"password":password}),
        )
    }

    pub fn log_out(&self) -> Result<()> {
        // Positions that can't be sent now would be lost with the shelf.
        self.send()?;
        self.leave("logout", json!({}))
    }

    pub fn delete_account(&self, password: String) -> Result<()> {
        let body = json!({"confirm":self.name(),"password":password});
        self.leave("delete-account", body)
    }

    pub fn report(&self, id: String, reason: String) -> Result<()> {
        let body = json!({"id":id,"reason":reason});
        self.client.post("report", &self.name(), &body)?;
        Ok(())
    }

    pub fn site_link(&self) -> String {
        self.client.site.clone()
    }

    pub fn terms_link(&self) -> String {
        format!("{}/terms.html", self.client.site)
    }

    pub fn privacy_link(&self) -> String {
        format!("{}/privacy.html", self.client.site)
    }

    pub fn copyright_link(&self) -> String {
        format!("{}/copyright.html", self.client.site)
    }

    /// Opens the book on the web, or in the app where links are set up.
    pub fn book_link(&self, id: String) -> String {
        format!("{}/#read/{id}", self.client.site)
    }

    pub fn passage_link(&self, id: String, part: u32, paragraph: u32) -> String {
        format!("{}/#shorts/{id}/{part}/{paragraph}", self.client.site)
    }

    pub fn author_link(&self, id: String) -> String {
        format!("{}/#author/{id}", self.client.site)
    }
}

impl State {
    fn all(&self) -> impl Iterator<Item = &Listing> {
        self.books.iter().chain(ORIGINALS.iter())
    }

    fn show(&self, book: &Listing) -> Book {
        let item = self.shelf.items.get(&book.id);
        let pos = item.and_then(|item| item.pos);
        Book {
            id: book.id.clone(),
            title: book.title.clone(),
            author: book.author.clone(),
            author_id: book.author_id.clone(),
            genre: book.genre.clone(),
            intro: book.intro(),
            minutes: book.chars.div_ceil(500).max(1) as u32,
            has_cover: book.image,
            tile: book.tile,
            hue: book.hue(),
            saved: item.is_some_and(|item| item.saved),
            progress: pos
                .map(|(part, offset, _)| (part as f64 + offset) / book.count.max(1) as f64)
                .filter(|progress| *progress > 0.0),
            finished: matches!(pos, Some((0, offset, FINISHED)) if offset == 0.0),
            views: self
                .views
                .get(&book.id)
                .filter(|views| **views >= 100)
                .map(|views| count(*views)),
            reason: None,
        }
    }

    fn picks(&mut self) -> Vec<recommend::Pick> {
        let history: Vec<_> = self
            .shelf
            .visible()
            .map(|(id, item)| Past {
                id: id.clone(),
                saved: item.saved,
                pos: item.pos,
                time: item.time,
            })
            .collect();
        if history.is_empty() && self.shelf.following.is_empty() {
            return vec![];
        }
        let index = self
            .index
            .get_or_insert_with(|| Index::new(self.books.iter().chain(ORIGINALS.iter())));
        index.rank(&history, &self.shelf.following, now())
    }
}

impl Engine {
    fn name(&self) -> String {
        lock(&self.state).shelf.name.clone()
    }

    fn change(&self, id: &str, change: impl FnOnce(&mut shelf::Item, u64)) {
        let shelf = &mut lock(&self.state).shelf;
        let now = now();
        shelf.change(id, now, |item| change(item, now));
        self.store.save(&Shelf::file(&shelf.name), shelf);
        let _ = self.changed.send(());
    }

    /// Learns who is signed in and brings both shelves up to date.
    fn meet(&self) -> Result<()> {
        let _exchange = lock(&self.exchange);
        let me = self.client.json("/api/me")?;
        let name = me["name"].as_str().unwrap_or_default();
        {
            let shelf = &mut lock(&self.state).shelf;
            if shelf.name != name {
                // An expired login keeps its file, with whatever is unsent.
                *shelf = self.store.load(&Shelf::file(name)).unwrap_or(Shelf {
                    name: name.into(),
                    ..Shelf::default()
                });
                self.store.save("reader.json", &name);
            }
            if !name.is_empty() {
                shelf.merge(&me);
            }
            self.store.save(&Shelf::file(name), shelf);
        }
        self.send_unsent()
    }

    fn send(&self) -> Result<()> {
        let _exchange = lock(&self.exchange);
        self.send_unsent()
    }

    /// Needs `exchange` to be held.
    fn send_unsent(&self) -> Result<()> {
        // Sending again won't help with what the server found wrong or missing.
        // An expired login or a rate limit passes, so keep the change.
        let settled = |result: Result<Value>| match result {
            Ok(_)
            | Err(EngineError::Refused {
                status: 400 | 404, ..
            }) => Ok(()),
            Err(e) => Err(e),
        };
        let (name, active, items) = {
            let shelf = &lock(&self.state).shelf;
            if shelf.name.is_empty() {
                return Ok(());
            }
            let items: Vec<_> = shelf
                .items
                .iter()
                .filter(|(_, item)| item.unsent.is_some())
                .map(|(id, item)| (id.clone(), item.clone()))
                .collect();
            (shelf.name.clone(), shelf.active.clone(), items)
        };
        for (id, item) in items {
            settled(self.client.post("sync", &name, &item.request(&id)))?;
            let shelf = &mut lock(&self.state).shelf;
            shelf.sent(&id, &item);
            self.store.save(&Shelf::file(&name), shelf);
        }
        if let Some(id) = active {
            settled(self.client.post("activity", &name, &json!({ "id": id })))?;
            let shelf = &mut lock(&self.state).shelf;
            shelf.active = None;
            self.store.save(&Shelf::file(&name), shelf);
        }
        Ok(())
    }

    fn enter(&self, key: &str, body: Value) -> Result<String> {
        let reply = {
            let _exchange = lock(&self.exchange);
            self.client.post(key, "", &body)?
        };
        // Signed in from here on, so a lost connection must not hide the code.
        let code = reply["recovery"].as_str().unwrap_or_default().to_owned();
        match self.meet() {
            Err(e) if code.is_empty() => Err(e),
            _ => Ok(code),
        }
    }

    fn leave(&self, key: &str, body: Value) -> Result<()> {
        let _exchange = lock(&self.exchange);
        let name = self.name();
        self.client.post(key, &name, &body)?;
        self.store.remove(&Shelf::file(&name));
        self.store.save("reader.json", &"");
        let shelf = &mut lock(&self.state).shelf;
        *shelf = self.store.load(&Shelf::file("")).unwrap_or_default();
        Ok(())
    }

    fn meta(&self, id: &str) -> Result<Value> {
        if !is_book_id(id) {
            return Err(EngineError::Missing);
        }
        let file = format!("books/{id}/book.json");
        match self.client.json(&format!("/data/{id}/book.json")) {
            Ok(meta) => {
                self.store.save(&file, &meta);
                Ok(meta)
            }
            Err(EngineError::Offline) => self.store.load(&file).ok_or(EngineError::Offline),
            Err(EngineError::Refused { status: 404, .. }) => {
                // Withdrawn and deleted books must not stay readable here.
                self.store.remove(&format!("books/{id}"));
                self.store.remove(&format!("covers/{id}"));
                Err(EngineError::Missing)
            }
            Err(e) => Err(e),
        }
    }

    /// A published part never changes. Only its title and cover do.
    fn text(&self, id: &str, part: u32) -> Result<Vec<u8>> {
        if !is_book_id(id) {
            return Err(EngineError::Missing);
        }
        self.published(id, &format!("{part}.txt"))
    }

    /// A file of a book, kept after the first time.
    fn published(&self, id: &str, name: &str) -> Result<Vec<u8>> {
        let file = format!("books/{id}/{name}");
        if let Some(data) = self.store.read(&file) {
            return Ok(data);
        }
        let data = self.client.get(&format!("/data/{id}/{name}"))?;
        self.store.write(&file, &data);
        Ok(data)
    }

    /// Tells the server that the book was opened. Without a connection, the view
    /// goes uncounted.
    fn count_view(self: &Arc<Self>, id: &str) {
        let (engine, id) = (self.clone(), id.to_owned());
        std::thread::spawn(move || {
            let reply = engine
                .client
                .post("view", &engine.name(), &json!({ "id": id }));
            if let Some(views) = reply.ok().and_then(|reply| reply["views"].as_u64()) {
                lock(&engine.state).views.insert(id, views);
            }
        });
    }

    fn keep(self: &Arc<Self>, id: &str, count: u32) {
        if !lock(&self.keeping).insert(id.into()) {
            return;
        }
        let (engine, id) = (self.clone(), id.to_owned());
        std::thread::spawn(move || {
            for part in 0..count {
                let Ok(text) = engine.text(&id, part) else {
                    break;
                };
                for line in String::from_utf8_lossy(&text).lines() {
                    if let Paragraph::Picture { number, .. } = paragraph(line) {
                        // A later visit tries again, and the text matters more.
                        if !engine.store.has(&format!("books/{id}/{number}.jpg")) {
                            let _ = engine.published(&id, &format!("{number}.jpg"));
                        }
                    }
                }
            }
            engine.store.prune("books", 100);
            engine.store.prune("covers", 1000);
            lock(&engine.keeping).remove(&id);
        });
    }
}

/// Exact up to 9,999, then like 1.2만. Equal to `countOf` on the web.
fn count(n: u64) -> String {
    let group = |n: u64| {
        if n < 1000 {
            n.to_string()
        } else {
            format!("{},{:03}", n / 1000, n % 1000)
        }
    };
    match (n / 10000, n / 1000 % 10) {
        (0, _) => group(n),
        (whole, 0) => group(whole) + "만",
        (whole, tenth) => format!("{}.{tenth}만", group(whole)),
    }
}

fn chapters(meta: &Value) -> Vec<Chapter> {
    let toc = meta["toc"].as_array().into_iter().flatten();
    toc.filter_map(|entry| {
        Some(Chapter {
            title: entry[0].as_str()?.into(),
            part: entry[1].as_u64()? as u32,
        })
    })
    .collect()
}

/// Sends page turns shortly after they stop, while the app is in use.
fn send_changes(engine: Weak<Engine>, changes: mpsc::Receiver<()>) {
    while changes.recv().is_ok() {
        std::thread::sleep(Duration::from_millis(400));
        while changes.try_recv().is_ok() {}
        let Some(engine) = engine.upgrade() else {
            return;
        };
        // What fails stays marked as unsent for the next change or refresh.
        let _ = engine.send();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn counts_stay_short() {
        for (n, text) in [
            (7, "7"),
            (1234, "1,234"),
            (9999, "9,999"),
            (10000, "1만"),
            (12999, "1.2만"),
            (12345678, "1,234.5만"),
        ] {
            assert_eq!(super::count(n), text);
        }
    }
}
