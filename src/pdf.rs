//! Reads PDF files with Poppler, which runs apart from the server.
use super::*;
use crate::pictures::Album;
use quick_xml::events::{BytesStart, Event};
use std::{
    collections::BTreeMap,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    time::Instant,
};

/// Runs a tool and returns what it prints, up to `most` bytes.
fn run(
    command: &mut Command,
    input: Option<Vec<u8>>,
    most: u64,
    until: Instant,
) -> Result<Vec<u8>> {
    let mut child = command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "PDF 변환 도구가 없습니다")?;
    if let (Some(mut stdin), Some(input)) = (child.stdin.take(), input) {
        std::thread::spawn(move || {
            let _ = stdin.write_all(&input);
        });
    }
    let output = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut out = vec![];
        output.take(most + 1).read_to_end(&mut out).map(|_| out)
    });
    while matches!(child.try_wait(), Ok(None)) {
        if Instant::now() > until {
            let _ = child.kill();
            let _ = child.wait();
            return Err("PDF 변환 시간을 초과했어요.".into());
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let out = reader
        .join()
        .ok()
        .and_then(|out| out.ok())
        .ok_or("PDF 오류")?;
    if out.len() as u64 > most || !child.wait().map_err(|_| "PDF 오류")?.success() {
        return Err("PDF를 변환할 수 없어요.".into());
    }
    Ok(out)
}

const FOLDER: &str = "import-";
/// A folder beside the database, which disappears with this value.
struct Folder(PathBuf);
impl Folder {
    fn new() -> std::io::Result<Self> {
        let path = env::current_dir()?.join(format!("{FOLDER}{}", random()));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
/// Removes manuscripts that a crash left behind. Call before serving.
pub fn tidy() {
    for entry in fs::read_dir(".").into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(FOLDER) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

pub fn read(data: Vec<u8>, album: &mut Album) -> Result<String> {
    let until = Instant::now() + Duration::from_secs(15);
    let text = run(
        Command::new("pdftotext").args(["-enc", "UTF-8", "-", "-"]),
        Some(data.clone()),
        32_000_000,
        until,
    )?;
    let text = String::from_utf8(text).map_err(|_| "UTF-8로 저장해 주세요")?;
    let text = pictures::clean(&text);
    // The words matter most, so trouble with pictures doesn't stop the import.
    let before = album.missing;
    match illustrate(&text, &data, album) {
        Ok(text) => Ok(text),
        Err(Trouble(count)) => {
            album.jpegs.clear();
            album.missing = before + count;
            Ok(text)
        }
    }
}

/// The number of pictures that are lost.
struct Trouble(usize);

/// A place on a page, in fractions of its width and height.
#[derive(Clone, Copy, Debug)]
struct Area {
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}
impl Area {
    fn width(&self) -> f64 {
        self.right - self.left
    }
    fn height(&self) -> f64 {
        self.bottom - self.top
    }
    fn touches(&self, other: &Self) -> bool {
        const GAP: f64 = 0.004;
        self.left < other.right + GAP
            && other.left < self.right + GAP
            && self.top < other.bottom + GAP
            && other.top < self.bottom + GAP
    }
    fn join(&self, other: &Self) -> Self {
        Self {
            left: self.left.min(other.left),
            top: self.top.min(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }
}

/// Adds a line for each picture where it stands between the lines of text.
fn illustrate(text: &str, data: &[u8], album: &mut Album) -> std::result::Result<String, Trouble> {
    let folder = Folder::new().map_err(|_| Trouble(1))?;
    let file = folder.0.join("book.pdf");
    fs::write(&file, data).map_err(|_| Trouble(1))?;
    let until = album.deadline;
    let list = run(
        Command::new("pdfimages").arg("-list").arg(&file),
        None,
        8_000_000,
        until,
    )
    .map_err(|_| Trouble(1))?;
    // Two lines of headings, then one for each picture. Masks belong to others.
    let count = String::from_utf8_lossy(&list)
        .lines()
        .skip(2)
        .filter(|line| !line.contains(" smask ") && !line.contains(" mask "))
        .count();
    if String::from_utf8_lossy(&list).lines().count() <= 2 {
        return Ok(text.to_owned());
    }
    let trouble = || Trouble(count.max(1));
    let limit = until.min(Instant::now() + Duration::from_secs(12));
    // It also writes every picture to the folder, but without masks and colours
    // applied. Only the places are used.
    run(
        Command::new("pdftohtml")
            .args(["-xml", "-q"])
            .arg(&file)
            .arg(folder.0.join("places")),
        None,
        1_000_000,
        limit,
    )
    .map_err(|_| trouble())?;
    let xml = fs::read(folder.0.join("places.xml")).map_err(|_| trouble())?;
    let places = places(&String::from_utf8_lossy(&xml));
    let mut pages: Vec<String> = text.split('\u{c}').map(String::from).collect();
    for (number, mut areas) in places {
        merge(&mut areas);
        let Some(page) = pages.get_mut(number.wrapping_sub(1)) else {
            continue;
        };
        let words = page.chars().filter(|c| !c.is_whitespace()).count();
        areas.retain(|area| {
            // Rules, bullets and small ornaments.
            if area.width() * area.height() < 0.008 {
                return false;
            }
            // What lies behind a whole page of text: a scan or a background.
            let behind = area.width() * area.height() > 0.85 && words > 20;
            album.missing += behind as usize;
            !behind
        });
        if areas.is_empty() {
            continue;
        }
        if album.is_full() {
            album.missing += areas.len();
            continue;
        }
        let Some((picture, lines)) = render(&file, number, until) else {
            album.missing += areas.len();
            continue;
        };
        let mut added = vec![];
        for area in areas {
            let (width, height) = (picture.width() as f64, picture.height() as f64);
            let part = picture.crop_imm(
                (area.left * width) as u32,
                (area.top * height) as u32,
                (area.width() * width) as u32,
                (area.height() * height) as u32,
            );
            if let Some(line) = album.add(part, "") {
                added.push((letters_before(&lines, &area), line));
            }
        }
        *page = insert(page, added);
    }
    Ok(pages.join("\u{c}"))
}

fn number(e: &BytesStart, name: &str) -> f64 {
    e.try_get_attribute(name)
        .ok()
        .flatten()
        .and_then(|value| std::str::from_utf8(&value.value).ok()?.parse().ok())
        .unwrap_or(0.0)
}

/// Where pictures are on each page, from the XML that pdftohtml writes.
fn places(xml: &str) -> BTreeMap<usize, Vec<Area>> {
    let mut reader = quick_xml::Reader::from_str(xml);
    // Text can hold tags that don't match. It is not used here.
    reader.config_mut().check_end_names = false;
    let mut found: BTreeMap<usize, Vec<Area>> = BTreeMap::new();
    let (mut page, mut width, mut height) = (0, 1.0, 1.0);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.name().as_ref() == b"page" => {
                page = number(&e, "number") as usize;
                width = number(&e, "width").max(1.0);
                height = number(&e, "height").max(1.0);
            }
            Ok(Event::Empty(e)) if e.name().as_ref() == b"image" && height < width * 5.0 => {
                let (left, top) = (number(&e, "left"), number(&e, "top"));
                // Mirrored pictures have negative sizes.
                let (w, h) = (number(&e, "width"), number(&e, "height"));
                let place = |value: f64, length: f64| (value / length).clamp(0.0, 1.0);
                found.entry(page).or_default().push(Area {
                    left: place(left.min(left + w), width),
                    top: place(top.min(top + h), height),
                    right: place(left.max(left + w), width),
                    bottom: place(top.max(top + h), height),
                });
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    found
}

/// Programs cut large pictures into strips, and lay others over each other.
fn merge(areas: &mut Vec<Area>) {
    // A page of thousands of dots is a drawing. Take it as one.
    if areas.len() > 200 {
        let whole = areas
            .iter()
            .skip(1)
            .fold(areas[0], |all, one| all.join(one));
        *areas = vec![whole];
    }
    while let Some((i, j)) = (0..areas.len())
        .flat_map(|j| (0..j).map(move |i| (i, j)))
        .find(|&(i, j)| areas[i].touches(&areas[j]))
    {
        let other = areas.swap_remove(j);
        areas[i] = areas[i].join(&other);
    }
    areas.sort_by(|a, b| (a.top, a.left).partial_cmp(&(b.top, b.left)).unwrap());
}

/// Draws a page, and finds its lines with their number of letters.
fn render(
    file: &std::path::Path,
    page: usize,
    until: Instant,
) -> Option<(image::DynamicImage, Vec<(Area, usize)>)> {
    let page = page.to_string();
    let until = until.min(Instant::now() + Duration::from_secs(8));
    let picture = run(
        Command::new("pdftoppm")
            .args(["-f", &page, "-l", &page, "-singlefile"])
            .args(["-scale-to-x", "1600", "-scale-to-y", "-1"])
            .arg(file),
        None,
        60_000_000,
        until,
    )
    .ok()?;
    let picture = image::load_from_memory_with_format(&picture, image::ImageFormat::Pnm).ok()?;
    let xml = run(
        Command::new("pdftotext")
            .args(["-enc", "UTF-8", "-bbox-layout", "-f", &page, "-l", &page])
            .arg(file)
            .arg("-"),
        None,
        32_000_000,
        until,
    )
    .ok()?;
    Some((picture, lines(&String::from_utf8_lossy(&xml))))
}

fn lines(xml: &str) -> Vec<(Area, usize)> {
    let mut reader = quick_xml::Reader::from_str(xml);
    reader.config_mut().check_end_names = false;
    let mut lines: Vec<(Area, usize)> = vec![];
    let (mut width, mut height, mut inside) = (1.0, 1.0, false);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.name().as_ref() == b"page" => {
                width = number(&e, "width").max(1.0);
                height = number(&e, "height").max(1.0);
            }
            Ok(Event::Start(e)) if e.name().as_ref() == b"line" => lines.push((
                Area {
                    left: number(&e, "xMin") / width,
                    top: number(&e, "yMin") / height,
                    right: number(&e, "xMax") / width,
                    bottom: number(&e, "yMax") / height,
                },
                0,
            )),
            Ok(Event::Start(e)) if e.name().as_ref() == b"word" => inside = true,
            Ok(Event::End(e)) if e.name().as_ref() == b"word" => inside = false,
            Ok(Event::Text(text)) if inside => {
                if let (Some(line), Ok(text)) = (lines.last_mut(), text.decode()) {
                    line.1 += letters(&text);
                }
            }
            // An entity such as &amp; is one letter.
            Ok(Event::GeneralRef(_)) if inside => {
                if let Some(line) = lines.last_mut() {
                    line.1 += 1;
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    lines
}
fn letters(text: &str) -> usize {
    text.chars()
        .filter(|c| !c.is_whitespace() && *c != pictures::MARK)
        .count()
}

/// How many letters of the page are read before a picture. That is up to the
/// last line above it, in the same column if there is one.
fn letters_before(lines: &[(Area, usize)], picture: &Area) -> usize {
    let above = |line: &Area| (line.top + line.bottom) / 2.0 < picture.top;
    let beside = |line: &Area| line.left < picture.right && picture.left < line.right;
    let last = lines
        .iter()
        .rposition(|(line, _)| above(line) && beside(line))
        .or_else(|| lines.iter().rposition(|(line, _)| above(line)));
    last.map_or(0, |last| lines[..=last].iter().map(|(_, n)| n).sum())
}

/// Puts each line after that many letters, at the next end of a line.
fn insert(page: &str, added: Vec<(usize, String)>) -> String {
    let mut added = added;
    added.sort_by_key(|(place, _)| *place);
    let mut added = added.into_iter().peekable();
    let mut out = String::new();
    let mut read = 0;
    for line in page.lines() {
        while let Some((_, picture)) = added.next_if(|(place, _)| *place <= read) {
            out += &picture;
            out.push('\n');
        }
        out += line;
        out.push('\n');
        read += letters(line);
    }
    for (_, picture) in added {
        out += &picture;
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn area(left: f64, top: f64, right: f64, bottom: f64) -> Area {
        Area {
            left,
            top,
            right,
            bottom,
        }
    }
    #[test]
    fn strips_are_one_picture() {
        let mut areas = vec![
            area(0.1, 0.6, 0.4, 0.7),
            area(0.1, 0.1, 0.9, 0.2),
            area(0.1, 0.301, 0.9, 0.4),
            area(0.1, 0.2, 0.9, 0.3),
        ];
        merge(&mut areas);
        assert_eq!(areas.len(), 2);
        assert_eq!((areas[0].top, areas[0].bottom), (0.1, 0.4));
    }
    #[test]
    fn pictures_go_between_lines_of_their_column() {
        // Two columns, read one after the other.
        let lines = [
            (area(0.1, 0.1, 0.4, 0.15), 3),
            (area(0.1, 0.8, 0.4, 0.85), 2),
            (area(0.6, 0.1, 0.9, 0.15), 4),
            (area(0.6, 0.8, 0.9, 0.85), 1),
        ];
        let left = letters_before(&lines, &area(0.1, 0.3, 0.4, 0.6));
        let right = letters_before(&lines, &area(0.6, 0.3, 0.9, 0.6));
        assert_eq!((left, right), (3, 9));
        let first = letters_before(&lines, &area(0.1, 0.0, 0.4, 0.05));
        let page = insert(
            "가 나다\n\n라마\n바사아자\n차\n",
            vec![(right, "R".into()), (left, "L".into()), (first, "F".into())],
        );
        assert_eq!(page, "F\n가 나다\nL\n\n라마\n바사아자\nR\n차\n");
    }
}
