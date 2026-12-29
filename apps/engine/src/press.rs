//! Writing: publishing manuscripts, managing one's own books, and moderation.
use crate::{is_book_id, lock, Engine, EngineError, Listing, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use unicode_normalization::UnicodeNormalization;

/// The largest manuscript the server takes, in bytes.
const LIMIT: usize = 25_000_000;

/// A manuscript the server has split into chapters, not yet public.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Draft {
    pub id: String,
    /// Suggested from the name of the file.
    pub title: String,
    pub chapters: Vec<String>,
    /// The first words of the text.
    pub preview: String,
    /// What became of the pictures in it, in words for the author.
    pub notice: Option<String>,
}

/// What an author says about a book, and can change later.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Details {
    pub title: String,
    pub author: String,
    pub genre: String,
    pub description: String,
}

/// One of the reader's own books. Times are in seconds since 1970.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct OwnBook {
    pub id: String,
    pub author_id: String,
    pub details: Details,
    pub has_cover: bool,
    pub visible: bool,
    /// Why and since when it is hidden, if the operator gave a reason.
    pub hidden_reason: Option<String>,
    pub hidden_at: Option<i64>,
    /// When the author asked to publish it again.
    pub appealed_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct SentReport {
    pub title: String,
    pub created: i64,
    /// How it was settled, in words for the reader.
    pub outcome: String,
}

/// An AI app that may publish for this account.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Connection {
    pub id: String,
    pub name: String,
    pub host: String,
    pub created: i64,
}

/// Everything on the account screen.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Desk {
    pub books: Vec<OwnBook>,
    pub reports: Vec<SentReport>,
    pub connections: Vec<Connection>,
}

/// A reported or hidden book, for the operator.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Case {
    pub book: String,
    pub title: String,
    pub reason: String,
    pub created: Option<i64>,
    pub visible: bool,
    pub appeal: Option<String>,
    pub appealed_at: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Overview {
    /// Readers active in each of the last four weeks.
    pub retained: u32,
    pub active: u32,
    pub users: u32,
    pub books: u32,
    pub cases: Vec<Case>,
}

#[derive(Clone, Copy, Debug, PartialEq, uniffi::Enum)]
pub enum Decision {
    HideForCopyright,
    HideForPrivacy,
    HideForContent,
    /// Keeps the book public and closes its reports.
    Dismiss,
    Restore,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Profile {
    pub introduction: String,
    /// Whether the signed-in reader writes under this name.
    pub mine: bool,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().into()
}
fn rows<T>(value: &Value, read: impl Fn(&Value) -> T) -> Vec<T> {
    value.as_array().into_iter().flatten().map(read).collect()
}
/// SQLite has no booleans, so some answers use 0 and 1.
fn yes(value: &Value) -> bool {
    *value == true || *value == 1
}
fn refuse(reason: &str) -> EngineError {
    EngineError::Refused {
        status: 400,
        reason: reason.into(),
    }
}

#[uniffi::export]
impl Engine {
    /// Sends a PDF, DOCX, Markdown or text file to be split into chapters.
    /// The server keeps one draft for each account, for a day.
    pub fn import_manuscript(&self, file_name: String, data: Vec<u8>) -> Result<Draft> {
        if data.len() > LIMIT {
            return Err(refuse("25 MB 이하의 파일을 선택하세요."));
        }
        // Apple devices take apart the letters of file names.
        let name: String = file_name.nfc().collect();
        let (title, format) = name.rsplit_once('.').unwrap_or((&name, ""));
        let reply = self
            .client
            .upload(&self.name(), &format.to_lowercase(), &data)?;
        Ok(Draft {
            id: text(&reply["id"]),
            title: title.chars().take(100).collect(),
            chapters: rows(&reply["toc"], text),
            preview: text(&reply["preview"]),
            notice: Some(text(&reply["notice"])).filter(|notice| !notice.is_empty()),
        })
    }

    /// Publishes a draft and saves it to the library. `cover` is a JPEG of
    /// 600 × 870. `rights` and `license` are the author's two consents.
    pub fn publish(
        &self,
        draft: String,
        details: Details,
        cover: Option<Vec<u8>>,
        rights: bool,
        license: bool,
    ) -> Result<()> {
        let mut body = request(&draft, &details, cover);
        body["rights"] = json!(rights);
        body["license"] = json!(license);
        let reply = self.client.post("publish", &self.name(), &body)?;
        // It is public from here on, so what follows must not fail.
        if let Ok(book) = serde_json::from_value::<Listing>(reply) {
            {
                let mut state = lock(&self.state);
                state.books.insert(0, book);
                state.index = None;
                self.store.save("books.json", &state.books);
            }
            self.set_saved(draft, true);
        }
        Ok(())
    }

    /// Changes a published book. Without `cover` it keeps the one it has.
    pub fn edit_book(&self, id: String, details: Details, cover: Option<Vec<u8>>) -> Result<()> {
        let body = request(&id, &details, cover);
        self.client.post("edit", &self.name(), &body)?;
        self.store.remove(&format!("covers/{id}"));
        let _ = self.refresh();
        Ok(())
    }

    /// Deletes a book for every reader, for good.
    pub fn remove_book(&self, id: String) -> Result<()> {
        if !is_book_id(&id) {
            return Err(EngineError::Missing);
        }
        self.client
            .post("remove", &self.name(), &json!({ "id": id }))?;
        self.store.remove(&format!("books/{id}"));
        self.store.remove(&format!("covers/{id}"));
        let _ = self.refresh();
        Ok(())
    }

    /// Asks the operator to publish a hidden book again.
    pub fn appeal(&self, id: String, reason: String) -> Result<()> {
        let body = json!({"id":id,"reason":reason});
        self.client.post("appeal", &self.name(), &body)?;
        Ok(())
    }

    pub fn desk(&self) -> Result<Desk> {
        let books = self.client.json("/api/mine")?;
        let reports = self.client.json("/api/reports")?;
        let connections = self.client.json("/api/connections")?;
        Ok(Desk {
            books: rows(&books, |book| OwnBook {
                id: text(&book["id"]),
                author_id: text(&book["authorId"]),
                details: Details {
                    title: text(&book["title"]),
                    author: text(&book["author"]),
                    genre: text(&book["genre"]),
                    description: text(&book["description"]),
                },
                has_cover: yes(&book["image"]),
                visible: yes(&book["visible"]),
                hidden_reason: book["hidden"].as_str().map(String::from),
                hidden_at: book["hiddenAt"].as_i64(),
                appealed_at: book["appealed"].as_i64(),
            }),
            reports: rows(&reports, |report| SentReport {
                title: text(&report["title"]),
                created: report["created"].as_i64().unwrap_or(0),
                outcome: match (yes(&report["closed"]), yes(&report["visible"])) {
                    (false, _) => "검토 중",
                    (true, true) => "검토 후 공개 유지",
                    (true, false) => "공개 중지",
                }
                .into(),
            }),
            connections: rows(&connections, |app| Connection {
                id: text(&app["id"]),
                name: Some(text(&app["name"]))
                    .filter(|name| !name.is_empty())
                    .unwrap_or_else(|| text(&app["host"])),
                host: text(&app["host"]),
                created: app["created"].as_i64().unwrap_or(0),
            }),
        })
    }

    /// Takes the right to publish back from an AI app.
    pub fn disconnect(&self, id: String) -> Result<()> {
        self.client
            .post("disconnect", &self.name(), &json!({ "id": id }))?;
        Ok(())
    }

    pub fn profile(&self, author: String) -> Result<Profile> {
        if let Some(book) = crate::ORIGINALS
            .iter()
            .find(|book| book.author_id == author)
        {
            return Ok(Profile {
                introduction: book.bio.clone(),
                mine: false,
            });
        }
        if !is_book_id(&author) {
            return Err(EngineError::Missing);
        }
        let profile = self.client.json(&format!("/api/authors/{author}"))?;
        Ok(Profile {
            introduction: text(&profile["bio"]),
            mine: yes(&profile["owner"]),
        })
    }

    pub fn set_introduction(&self, author: String, introduction: String) -> Result<()> {
        let body = json!({"id":author,"bio":introduction});
        self.client.post("profile", &self.name(), &body)?;
        Ok(())
    }

    /// Only for the operator, like `moderate`.
    pub fn overview(&self) -> Result<Overview> {
        let reply = self.client.json("/api/admin")?;
        let count = |key: &str| reply["stats"][key].as_u64().unwrap_or(0) as u32;
        Ok(Overview {
            retained: count("retained"),
            active: count("active"),
            users: count("users"),
            books: count("books"),
            cases: rows(&reply["reports"], |case| Case {
                book: text(&case["book"]),
                title: text(&case["title"]),
                reason: text(&case["reason"]),
                created: case["created"].as_i64(),
                visible: yes(&case["visible"]),
                appeal: case["appeal"].as_str().map(String::from),
                appealed_at: case["appealed"].as_i64(),
            }),
        })
    }

    pub fn moderate(&self, book: String, decision: Decision) -> Result<()> {
        let (key, reason) = match decision {
            Decision::HideForCopyright => ("hide", "저작권 침해 신고"),
            Decision::HideForPrivacy => ("hide", "명예훼손·사생활 침해 신고"),
            Decision::HideForContent => ("hide", "금지된 내용"),
            Decision::Dismiss => ("dismiss", ""),
            Decision::Restore => ("restore", ""),
        };
        let body = json!({"id":book,"decision":key,"reason":reason});
        self.client.post("moderate", &self.name(), &body)?;
        let _ = self.refresh();
        Ok(())
    }

    /// How to read and publish from AI apps.
    pub fn connect_link(&self) -> String {
        format!("{}/connect.html", self.client.site)
    }
}

fn request(id: &str, details: &Details, cover: Option<Vec<u8>>) -> Value {
    json!({
        "id": id,
        "title": details.title,
        "author": details.author,
        "genre": details.genre,
        "description": details.description,
        "cover": cover.map(|jpeg| STANDARD.encode(jpeg)).unwrap_or_default(),
    })
}
