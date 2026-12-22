//! Pictures inside manuscripts. The text keeps a line of its own for each:
//! `MARK`, number, width, height and description. Readers can lay out a page
//! with that before the picture itself arrives.
use super::*;
use image::{
    imageops::FilterType, metadata::Orientation, DynamicImage, ImageDecoder, ImageReader, Limits,
};
use std::{collections::HashMap, io::Cursor, time::Instant};

/// Never part of what an author wrote: `clean` takes it out.
pub const MARK: char = '\u{fffc}';
const MOST: usize = 300;
const MOST_BYTES: usize = 60_000_000;
/// Enough for a full screen on dense displays.
const SIDE: u32 = 1600;
/// Smaller ones are lines, bullets and spacers.
const LEAST: u32 = 24;

pub fn clean(text: &str) -> String {
    text.replace(MARK, "")
}
pub fn is_line(line: &str) -> bool {
    line.starts_with(MARK)
}
/// The text without the lines that stand for pictures.
pub fn prose(text: &str) -> String {
    text.split_inclusive('\n')
        .filter(|line| !is_line(line))
        .collect()
}
/// The text for those who can't see pictures.
pub fn described(text: &str) -> String {
    text.split_inclusive('\n')
        .map(|line| {
            if !is_line(line) {
                return line.to_owned();
            }
            match line.trim_end().splitn(4, ' ').nth(3) {
                Some(alt) if !alt.is_empty() => format!("[그림: {alt}]\n"),
                _ => "[그림]\n".into(),
            }
        })
        .collect()
}

/// The part of a picture to show, as fractions cut from each side.
#[derive(Clone, Copy, Default, PartialEq)]
pub struct Crop {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

/// Collects the pictures of one manuscript within limits of number, size and time.
pub struct Album {
    pub jpegs: Vec<Vec<u8>>,
    /// Pictures that could not be taken over.
    pub missing: usize,
    pub deadline: Instant,
    bytes: usize,
    known: HashMap<String, String>,
}
impl Album {
    pub fn new(deadline: Instant) -> Self {
        Self {
            jpegs: vec![],
            missing: 0,
            deadline,
            bytes: 0,
            known: HashMap::new(),
        }
    }
    /// The line for a picture. Nothing if it can't be used or is only a speck.
    pub fn add(&mut self, picture: DynamicImage, alt: &str) -> Option<String> {
        let line = self.encode(picture)?;
        Some(captioned(&line, alt))
    }
    /// Like `add`, for the bytes of a picture file. `rotated` turns it by quarters
    /// instead of the way the camera noted.
    pub fn add_file(
        &mut self,
        data: &[u8],
        crop: Crop,
        rotated: Option<u8>,
        alt: &str,
    ) -> Option<String> {
        let key = format!(
            "{:x} {} {} {} {} {rotated:?}",
            Sha256::digest(data),
            crop.left,
            crop.top,
            crop.right,
            crop.bottom
        );
        if let Some(line) = self.known.get(&key) {
            return Some(captioned(line, alt));
        }
        if self.is_full() {
            self.missing += 1;
            return None;
        }
        let Some(picture) = decode(data, crop, rotated) else {
            self.missing += 1;
            return None;
        };
        let line = self.encode(picture)?;
        self.known.insert(key, line.clone());
        Some(captioned(&line, alt))
    }
    pub fn is_full(&self) -> bool {
        self.jpegs.len() >= MOST || self.bytes >= MOST_BYTES || Instant::now() >= self.deadline
    }
    fn encode(&mut self, picture: DynamicImage) -> Option<String> {
        if picture.width() < LEAST || picture.height() < LEAST {
            return None;
        }
        if self.is_full() {
            self.missing += 1;
            return None;
        }
        let picture = if picture.width().max(picture.height()) > SIDE {
            picture.resize(SIDE, SIDE, FilterType::Triangle)
        } else {
            picture
        };
        let picture = on_white(picture);
        let mut jpeg = vec![];
        if image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85)
            .encode_image(&picture)
            .is_err()
        {
            self.missing += 1;
            return None;
        }
        self.bytes += jpeg.len();
        self.jpegs.push(jpeg);
        let n = self.jpegs.len() - 1;
        Some(format!(
            "{MARK}{n} {} {}",
            picture.width(),
            picture.height()
        ))
    }
}

fn captioned(line: &str, alt: &str) -> String {
    let words: Vec<_> = alt.split_whitespace().collect();
    let alt: String = clean(&words.join(" ")).chars().take(200).collect();
    format!("{line} {alt}").trim_end().to_owned()
}

fn decode(data: &[u8], crop: Crop, rotated: Option<u8>) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(200_000_000);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let (width, height) = decoder.dimensions();
    if width as u64 * height as u64 > 60_000_000 {
        return None;
    }
    let noted = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut picture = DynamicImage::from_decoder(decoder).ok()?;
    if crop != Crop::default() {
        let cut = |side: f64, length: u32| (side.clamp(0.0, 1.0) * length as f64).round() as u32;
        let (x, y) = (cut(crop.left, width), cut(crop.top, height));
        picture = picture.crop_imm(
            x,
            y,
            width.saturating_sub(x + cut(crop.right, width)),
            height.saturating_sub(y + cut(crop.bottom, height)),
        );
    }
    picture.apply_orientation(match rotated {
        None => noted,
        Some(1) => Orientation::Rotate90,
        Some(2) => Orientation::Rotate180,
        Some(3) => Orientation::Rotate270,
        Some(_) => Orientation::NoTransforms,
    });
    Some(picture)
}

/// JPEG has no transparency, and drawings expect paper behind them.
fn on_white(picture: DynamicImage) -> DynamicImage {
    if !picture.color().has_alpha() {
        return picture.into_rgb8().into();
    }
    let picture = picture.into_rgba8();
    image::RgbImage::from_fn(picture.width(), picture.height(), |x, y| {
        let [r, g, b, a] = picture.get_pixel(x, y).0;
        let over = |c: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8;
        image::Rgb([over(r), over(g), over(b)])
    })
    .into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_album_stops_when_it_is_full() {
        let mut album = Album::new(Instant::now() + Duration::from_secs(60));
        let mut add = |side| album.add(DynamicImage::new_rgb8(side, side), "").is_some();
        assert_eq!((0..MOST + 2).filter(|_| add(LEAST)).count(), MOST);
        // A speck is not a loss.
        assert!(!add(LEAST - 1));
        assert_eq!((album.jpegs.len(), album.missing), (MOST, 2));
    }
}
