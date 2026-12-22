//! Pictures inside a text, as `src/pictures.rs` on the server writes them.
use crate::{is_book_id, Engine, EngineError, Result};

/// Starts the line that stands for a picture.
pub(crate) const MARK: char = '\u{fffc}';

/// What a part consists of, in order.
#[derive(Clone, Debug, PartialEq, uniffi::Enum)]
pub enum Paragraph {
    Words {
        text: String,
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
    picture().unwrap_or_else(|| Paragraph::Words { text: line.into() })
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
