//! Pictures inside a text, as `src/pictures.rs` on the server writes them.
use crate::{is_book_id, Engine, EngineError, Result};

/// Starts the line that stands for a picture.
pub(crate) const MARK: char = '\u{fffc}';

/// What a part consists of, in order.
#[derive(Clone, Debug, PartialEq, uniffi::Enum)]
pub enum Paragraph {
    Words {
        text: String,
        /// Whether a blank line follows, as between the stanzas of a poem.
        gap: bool,
    },
    /// `Engine::picture` has the picture itself. Its size is in pixels.
    Picture {
        number: u32,
        width: u32,
        height: u32,
        /// What it shows, for those who can't see it. May be empty.
        description: String,
    },
}

pub(crate) fn paragraph(line: &str) -> Paragraph {
    let picture = || {
        let mut words = line.strip_prefix(MARK)?.splitn(4, ' ');
        let mut number = || words.next()?.parse::<u32>().ok();
        Some(Paragraph::Picture {
            number: number()?,
            width: number()?.max(1),
            height: number()?.max(1),
            description: words.next().unwrap_or_default().into(),
        })
    };
    picture().unwrap_or_else(|| Paragraph::Words {
        text: line.into(),
        gap: false,
    })
}

/// Older books also hold lines of invisible characters, which some fonts draw.
pub(crate) fn is_blank(line: &str) -> bool {
    line.chars().all(|c| {
        matches!(
            c,
            ' ' | '\u{115f}' | '\u{1160}' | '\u{200b}'
                ..='\u{200d}' | '\u{2060}' | '\u{2800}' | '\u{3164}' | '\u{feff}' | '\u{ffa0}'
        )
    })
}

pub(crate) fn paragraphs(text: &str) -> Vec<Paragraph> {
    let mut found = vec![];
    let mut blank = false;
    for line in text.lines() {
        if is_blank(line) {
            blank = true;
            continue;
        }
        if let (true, Some(Paragraph::Words { gap, .. })) = (blank, found.last_mut()) {
            *gap = true;
        }
        blank = false;
        found.push(paragraph(line));
    }
    found
}

#[uniffi::export]
impl Engine {
    /// A picture of an opened book, as JPEG.
    pub fn picture(&self, id: String, number: u32) -> Result<Vec<u8>> {
        if !is_book_id(&id) {
            return Err(EngineError::Missing);
        }
        self.published(&id, &format!("{number}.jpg"))
    }
}
