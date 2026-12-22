//! The ranking of public/recommend.js. tests/parity.rs compares the two.
use crate::catalog::Listing;
use regex::Regex;
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};
use unicode_normalization::UnicodeNormalization;

const DAY: f64 = 86_400_000.0;
const TOPICS: [(&str, &[&str]); 10] = [
    (
        "가족",
        &[
            "가족",
            "부모",
            "아버지",
            "어머니",
            "엄마",
            "아빠",
            "할머니",
            "딸아이",
            "남매",
        ],
    ),
    (
        "자연",
        &["자연", "숲", "나무", "나뭇", "산길", "산책", "보리밭"],
    ),
    (
        "여행",
        &[
            "여행",
            "숙소",
            "부두",
            "낯선",
            "공항",
            "캐리어",
            "마을",
            "호텔",
        ],
    ),
    ("관계", &["이웃", "옆집", "친구", "반찬", "다정", "우정"]),
    ("일상", &["일상", "생활", "아침", "저녁", "습관", "식탁"]),
    ("기록", &["기록", "일기", "녹음", "공책", "편지", "글쓰기"]),
    ("우주", &["우주", "은하", "궤도", "지구", "행성", "관제실"]),
    ("성장", &["성장", "어린 시절", "청소년", "어른이"]),
    ("기억", &["추억", "회상", "기억"]),
    (
        "일과 배움",
        &["직장", "회의", "공부", "업무", "일하는", "배움", "질문"],
    ),
];
const PARTICLES: [&str; 20] = [
    "에서", "으로", "에게", "에는", "처럼", "이라", "은", "는", "이", "가", "을", "를", "의", "에",
    "와", "과", "로", "도", "만", "",
];
const COMMON: [&str; 12] = [
    "그런데",
    "그리고",
    "나는",
    "우리",
    "내가",
    "그날",
    "한참",
    "사람",
    "처음",
    "마지막",
    "시작",
    "생각",
];

/// One book the reader saved or opened.
pub struct Past {
    pub id: String,
    pub saved: bool,
    /// Chapter, fraction of it, and 1 for read a while or 2 for finished.
    pub pos: Option<(u32, f64, u8)>,
    pub time: u64,
}
pub struct Pick {
    pub id: String,
    pub reason: String,
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// The first `n` UTF-16 units, as `slice` counts them on the web.
pub fn prefix(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return &s[..i];
        }
    }
    s
}

fn features(book: &Listing) -> Vec<String> {
    static WORD: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[\p{L}\p{N}]{2,}").expect("constant"));
    let text: String = format!("{} {}", book.title, prefix(&book.excerpt, 170))
        .nfc()
        .collect::<String>()
        .to_lowercase();
    let mut keys = vec![format!("a:{}", book.author_id), format!("g:{}", book.genre)];
    keys.extend(book.topics.iter().map(|topic| format!("t:{topic}")));
    for (topic, words) in TOPICS {
        if words.iter().any(|word| text.contains(word)) {
            keys.push(format!("t:{topic}"));
        }
    }
    for word in WORD.find_iter(&text) {
        let word = word.as_str();
        let stem = PARTICLES
            .iter()
            .find_map(|particle| word.strip_suffix(particle))
            .unwrap_or(word);
        if (2..=24).contains(&utf16_len(stem))
            && !stem.ends_with('다')
            && !COMMON.contains(&stem)
            && stem != "다시"
        {
            keys.push(format!("w:{stem}"));
        }
    }
    let mut seen = HashSet::new();
    keys.retain(|key| seen.insert(key.clone()));
    keys
}

pub struct Index {
    books: Vec<(Listing, Vec<String>)>,
    by_id: HashMap<String, usize>,
    postings: HashMap<String, Vec<usize>>,
}
impl Index {
    pub fn new<'a>(catalog: impl Iterator<Item = &'a Listing>) -> Self {
        let mut index = Self {
            books: vec![],
            by_id: HashMap::new(),
            postings: HashMap::new(),
        };
        for book in catalog {
            let (n, keys) = (index.books.len(), features(book));
            for key in &keys {
                index.postings.entry(key.clone()).or_default().push(n);
            }
            index.by_id.insert(book.id.clone(), n);
            index.books.push((book.clone(), keys));
        }
        index
    }

    pub fn rank(&self, history: &[Past], following: &[String], now: u64) -> Vec<Pick> {
        let now = now as f64;
        let mut seen = HashSet::new();
        let mut sources = vec![];
        for item in history {
            let Some(&n) = self.by_id.get(&item.id) else {
                continue;
            };
            if item.pos.is_some() {
                seen.insert(n);
            }
            let (part, offset, state) = item.pos.unwrap_or((0, 0.0, 0));
            let progress = ((part as f64 + offset) / self.books[n].0.count as f64).min(1.0);
            let signal = match state {
                2 => 3.0,
                1 => 0.7 + progress.sqrt() * 1.6,
                _ => progress.sqrt() * 1.6,
            };
            let age = (now - item.time as f64).max(0.0) / (45.0 * DAY);
            let strength = (signal + if item.saved { 0.45 } else { 0.0 }) * (-age).exp2();
            if strength > 0.01 {
                sources.push((n, strength));
            }
        }
        sources.sort_by(|a, b| b.1.total_cmp(&a.1));

        // In order of first use, which settles ties as on the web.
        let mut weights: Vec<(&str, f64)> = vec![];
        let mut slots: HashMap<&str, usize> = HashMap::new();
        for &(n, strength) in sources.iter().take(128) {
            for key in &self.books[n].1 {
                let df = self.postings[key].len();
                if df < 2 {
                    continue;
                }
                let scale = match key.as_bytes()[0] {
                    b'a' => 2.6,
                    b'g' => 1.0,
                    b't' => 0.8,
                    _ => 0.32 * ((self.books.len() + 1) as f64 / df as f64).ln().min(3.0),
                };
                let slot = *slots.entry(key).or_insert_with(|| {
                    weights.push((key, 0.0));
                    weights.len() - 1
                });
                weights[slot].1 += strength * scale;
            }
        }

        // Cap traversal for very common genres. Specific author/topic lists can
        // still retrieve titles outside that genre's window.
        let (mut candidates, mut chosen) = (vec![], HashSet::new());
        let mut collect = |key: &str, limit: usize| {
            let unread = self.postings.get(key).into_iter().flatten();
            for &n in unread.filter(|n| !seen.contains(n)).take(limit) {
                if chosen.insert(n) {
                    candidates.push(n);
                }
            }
        };
        for author in following {
            collect(&format!("a:{author}"), 12);
        }
        let mut strongest = weights.clone();
        strongest.sort_by(|a, b| b.1.total_cmp(&a.1));
        for (key, _) in strongest.iter().take(64) {
            collect(key, 64);
        }

        let mut shortlist = vec![];
        for n in candidates {
            let (book, keys) = &self.books[n];
            let subscribed = following.contains(&book.author_id);
            let (mut score, mut best) = (if subscribed { 4.0 } else { 0.0 }, 0.0);
            let mut reason = String::new();
            for key in keys {
                let boost = slots
                    .get(key.as_str())
                    .map_or(0.0, |&slot| weights[slot].1.ln_1p());
                score += boost;
                if boost > best {
                    best = boost;
                    reason = match key.as_bytes()[0] {
                        b'a' => "관심 작가의 다른 책".into(),
                        b'g' => format!("{} 취향 추천", book.genre),
                        b't' => format!("{} 이야기", &key[2..]),
                        _ => "관심 주제가 비슷해요".into(),
                    };
                }
            }
            if subscribed {
                reason = "구독한 작가".into();
            }
            if reason.is_empty() {
                continue;
            }
            if book.created > 0 {
                let age = (now - book.created as f64 * 1000.0).max(0.0) / (30.0 * DAY);
                score += 0.16 * (-age).exp2();
            }
            shortlist.push((n, score, reason));
        }

        let (mut authors, mut genres) = (HashMap::new(), HashMap::new());
        let mut picks = vec![];
        while picks.len() < 6 && !shortlist.is_empty() {
            let (mut winner, mut best) = (0, f64::NEG_INFINITY);
            for (i, (n, score, _)) in shortlist.iter().enumerate() {
                let book = &self.books[*n].0;
                let adjusted = score
                    / (1.0
                        + 1.5 * authors.get(&book.author_id).copied().unwrap_or(0.0)
                        + 0.26 * genres.get(&book.genre).copied().unwrap_or(0.0));
                if adjusted > best {
                    (winner, best) = (i, adjusted);
                }
            }
            let (n, _, reason) = shortlist.remove(winner);
            let book = &self.books[n].0;
            *authors.entry(&book.author_id).or_insert(0.0) += 1.0;
            *genres.entry(&book.genre).or_insert(0.0) += 1.0;
            picks.push(Pick {
                id: book.id.clone(),
                reason,
            });
        }
        picks
    }
}

/// Picks first, then built-in books with a new one after every third.
pub fn home<'a>(fresh: &'a [Listing], curated: &'a [Listing], picks: &[Pick]) -> Vec<&'a Listing> {
    let mut feed: Vec<_> = picks
        .iter()
        .filter_map(|pick| fresh.iter().chain(curated).find(|book| book.id == pick.id))
        .collect();
    let mut rest = fresh.iter();
    let mut mixed = vec![];
    for (i, book) in curated.iter().enumerate() {
        if i > 0 && i % 3 == 0 {
            mixed.extend(rest.next());
        }
        mixed.push(book);
    }
    mixed.extend(rest);
    feed.extend(
        mixed
            .into_iter()
            .filter(|book| !picks.iter().any(|pick| pick.id == book.id)),
    );
    feed
}
