use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

/// A book in the public list, as `/api/books` sends it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Listing {
    pub id: String,
    pub title: String,
    pub author: String,
    #[serde(rename = "authorId")]
    pub author_id: String,
    pub genre: String,
    pub count: u32,
    #[serde(default)]
    pub excerpt: String,
    #[serde(default)]
    pub chars: u64,
    #[serde(default)]
    pub created: u64,
    #[serde(default)]
    pub image: bool,
    #[serde(default)]
    pub topics: Vec<String>,
    /// Cell of the shared cover picture. Only built-in books have one.
    #[serde(default)]
    pub tile: Option<u8>,
    #[serde(default)]
    pub bio: String,
}
impl Listing {
    pub fn intro(&self) -> String {
        let words: Vec<_> = self.excerpt.split_whitespace().collect();
        words.join(" ")
    }
    /// The hue of a generated cover, equal on every platform.
    pub fn hue(&self) -> u32 {
        self.author
            .chars()
            .fold(0, |hue, c| (hue * 31 + c as u32) % 360)
    }
    /// Whether the title, author or opening words contain `query`.
    pub fn matches(&self, genre: Option<&str>, query: &str) -> bool {
        let text = || {
            let intro = self.intro();
            let opening = crate::recommend::prefix(&intro, 170);
            format!("{} {} {opening}", self.title, self.author)
        };
        genre.is_none_or(|genre| genre == self.genre)
            && (query.is_empty() || text().to_lowercase().contains(&query.to_lowercase()))
    }
}

/// The nine books that ship with every client, in display order.
pub static ORIGINALS: LazyLock<Vec<Listing>> = LazyLock::new(|| {
    let mut books: Vec<Listing> =
        serde_json::from_str(include_str!("../originals.json")).expect("checked by tests");
    books.sort_by_key(|book| book.tile);
    books
});

const MANUSCRIPTS: [&str; 9] = [
    include_str!("../../../public/books/s0.js"),
    include_str!("../../../public/books/s1.js"),
    include_str!("../../../public/books/s2.js"),
    include_str!("../../../public/books/s3.js"),
    include_str!("../../../public/books/s4.js"),
    include_str!("../../../public/books/s5.js"),
    include_str!("../../../public/books/s6.js"),
    include_str!("../../../public/books/s7.js"),
    include_str!("../../../public/books/s8.js"),
];

/// Title and text of each chapter of a built-in book.
pub fn manuscript(id: &str) -> Option<Vec<(&'static str, &'static str)>> {
    let n: usize = id.strip_prefix('s')?.parse().ok()?;
    let text = MANUSCRIPTS.get(n)?.split('`').nth(1)?;
    Some(
        text.split("\n# ")
            .skip(1)
            .map(|chapter| chapter.split_once('\n').unwrap_or((chapter, "")))
            .collect(),
    )
}
