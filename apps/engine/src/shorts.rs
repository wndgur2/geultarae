//! Picks passages for the shorts feed, as `public/passages.js` does on the web.
use crate::{
    catalog,
    pictures::{is_blank, MARK},
    Book, Engine, EngineError, Listing, Result,
};
use std::{
    collections::VecDeque,
    hash::{BuildHasher, RandomState},
    sync::{Arc, Mutex},
};

/// Lengths in UTF-16 units, like the web client's.
const MIN: usize = 60;
const MAX: usize = 180;

/// Page tints that match the bundled cover art, by tile.
const TINTS: [u32; 9] = [140, 188, 222, 42, 22, 8, 85, 275, 205];

/// A few sentences of a book.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct Passage {
    /// As it was when picked. `Engine::book` knows the current state.
    pub book: Book,
    pub part: u32,
    /// Index of its first paragraph in the part.
    pub paragraph: u32,
    /// Each line is a paragraph of the book.
    pub text: String,
    /// Hue in degrees of the page behind it.
    pub hue: u32,
}

fn length(text: &str) -> usize {
    text.encode_utf16().count()
}

fn ended(text: &str) -> bool {
    text.trim_end_matches(['"', '\'', '”', '’', '」', '』', ')'])
        .ends_with(['.', '!', '?', '…'])
}

fn readable(line: &str) -> bool {
    line.strip_prefix(['"', '\'', '“', '‘', '「', '『', '('])
        .unwrap_or(line)
        .starts_with(char::is_alphanumeric)
}

/// Passages of a part, each with the index of its first paragraph. Extracted PDF
/// lines can break inside a sentence, so one may only start after a finished one,
/// also when a picture stands between them.
pub fn passages(text: &str) -> Vec<(u32, String)> {
    let lines: Vec<_> = text
        .split('\n')
        .filter(|line| !is_blank(line))
        .map(str::trim)
        .collect();
    let mut found = vec![];
    let mut start = 0;
    while start < lines.len() {
        let first = start;
        start += 1;
        let before = lines[..first]
            .iter()
            .rfind(|line| !line.starts_with(MARK))
            .map_or("", |line| *line);
        if !readable(lines[first]) || (!before.is_empty() && !ended(before)) {
            continue;
        }
        let (mut passage, mut next) = (String::new(), first);
        let more = |next: usize| next < lines.len() && !lines[next].starts_with(MARK);
        while more(next) && length(&passage) < MIN {
            if !passage.is_empty() {
                passage.push(if ended(&passage) { '\n' } else { ' ' });
            }
            passage += lines[next];
            next += 1;
        }
        while more(next) && length(&passage) <= MAX && !ended(&passage) {
            passage.push(' ');
            passage += lines[next];
            next += 1;
        }
        if length(&passage) > MAX {
            let end = passage
                .char_indices()
                .filter(|(i, c)| c.is_whitespace() && ended(&passage[..*i]))
                .take_while(|(i, _)| length(&passage[..*i]) <= MAX)
                .last();
            passage.truncate(end.map_or(0, |(i, _)| i));
        }
        if length(&passage) < MIN || !ended(&passage) {
            continue;
        }
        found.push((first as u32, passage));
        start = next;
    }
    found
}

/// Good enough to vary a feed, without another dependency.
struct Dice(RandomState, u64);
impl Dice {
    fn below(&mut self, n: usize) -> usize {
        self.1 += 1;
        (self.0.hash_one(self.1) % n.max(1) as u64) as usize
    }
    fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            items.swap(i, self.below(i + 1));
        }
    }
}

struct Entry {
    book: Listing,
    parts: Vec<u32>,
    pool: Vec<(u32, u32, String)>,
}

struct Stream {
    dice: Dice,
    queue: VecDeque<Entry>,
}

/// An endless-looking feed that visits every book once per round and never
/// repeats a passage. The last 40% of a book stays out, so that it doesn't give
/// away endings.
#[derive(uniffi::Object)]
pub struct Shorts {
    engine: Arc<Engine>,
    stream: Mutex<Stream>,
}

impl Shorts {
    /// `picks` come first, then the rest in random order, unread books before others.
    pub(crate) fn new(
        engine: Arc<Engine>,
        picks: Vec<Listing>,
        rest: Vec<(bool, Listing)>,
    ) -> Self {
        let mut dice = Dice(RandomState::new(), 0);
        let mut rest = rest;
        dice.shuffle(&mut rest);
        rest.sort_by_key(|(read, _)| *read);
        let books = picks
            .into_iter()
            .chain(rest.into_iter().map(|(_, book)| book));
        let queue = books
            .map(|book| {
                let mut parts: Vec<_> = (0..(book.count * 3).div_ceil(5)).collect();
                dice.shuffle(&mut parts);
                Entry {
                    book,
                    parts,
                    pool: vec![],
                }
            })
            .collect();
        Self {
            engine,
            stream: Mutex::new(Stream { dice, queue }),
        }
    }
}

#[uniffi::export]
impl Shorts {
    /// The next passage, or nothing after the last one. May wait for the network.
    /// Call it again after an error to continue.
    pub fn next(&self) -> Result<Option<Passage>> {
        let Stream { dice, queue } = &mut *crate::lock(&self.stream);
        let mut offline = 0;
        while let Some(entry) = queue.front_mut() {
            let id = &entry.book.id;
            let mut pick = None;
            while let (None, Some(&part)) = (&pick, entry.parts.last()) {
                // One failure is enough to wait for. After it, use what is here.
                let text = match self.engine.excerpt(id, part, offline > 0) {
                    Ok(text) => text,
                    Err(EngineError::Offline) => break,
                    Err(e) => return Err(e),
                };
                entry.parts.pop();
                let mut found = passages(&text);
                dice.shuffle(&mut found);
                pick = found.pop().map(|(at, text)| (part, at, text));
                entry
                    .pool
                    .extend(found.into_iter().map(|(at, text)| (part, at, text)));
            }
            if pick.is_none() && !entry.pool.is_empty() {
                let n = dice.below(entry.pool.len());
                pick = Some(entry.pool.swap_remove(n));
            }
            let waits = !entry.parts.is_empty();
            let Some(entry) = queue.pop_front() else {
                break;
            };
            let Some((part, paragraph, text)) = pick else {
                if waits {
                    queue.push_back(entry);
                    offline += 1;
                    if offline >= queue.len() {
                        return Err(EngineError::Offline);
                    }
                }
                continue;
            };
            let book = self.engine.show(&entry.book);
            let hue = entry
                .book
                .tile
                .and_then(|tile| TINTS.get(tile as usize).copied())
                .unwrap_or(book.hue);
            queue.push_back(entry);
            return Ok(Some(Passage {
                book,
                part,
                paragraph,
                text,
                hue,
            }));
        }
        Ok(None)
    }
}

impl Engine {
    fn show(&self, book: &Listing) -> Book {
        crate::lock(&self.state).show(book)
    }

    /// Text of a part, without keeping it: only opened books belong on the shelf.
    fn excerpt(&self, id: &str, part: u32, local: bool) -> Result<String> {
        if let Some(chapters) = catalog::manuscript(id) {
            return Ok(chapters
                .get(part as usize)
                .map_or(String::new(), |(_, text)| (*text).into()));
        }
        if !crate::is_book_id(id) {
            return Ok(String::new());
        }
        let text = match self.store.read(&format!("books/{id}/{part}.txt")) {
            Some(text) => text,
            None if local => return Err(EngineError::Offline),
            None => match self.client.get(&format!("/data/{id}/{part}.txt")) {
                // Withdrawn after the list was loaded.
                Err(EngineError::Refused { status: 404, .. }) => vec![],
                text => text?,
            },
        };
        Ok(String::from_utf8_lossy(&text).into_owned())
    }
}
