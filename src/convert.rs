use super::*;
use crate::pictures::{Album, Crop};
use quick_xml::events::{BytesStart, Event};
use std::{collections::HashMap, io::Cursor, time::Instant};

type Archive = zip::ZipArchive<Cursor<Vec<u8>>>;

fn entry(zip: &mut Archive, name: &str, most: u64) -> Option<Vec<u8>> {
    let mut data = vec![];
    zip.by_name(name)
        .ok()?
        .take(most + 1)
        .read_to_end(&mut data)
        .ok()?;
    (data.len() as u64 <= most).then_some(data)
}

fn attribute(e: &BytesStart, name: &[u8]) -> Option<String> {
    let found = e
        .attributes()
        .flatten()
        .find(|a| a.key.local_name().as_ref() == name)?;
    let value = std::str::from_utf8(&found.value).ok()?.to_owned();
    Some(
        quick_xml::escape::unescape(&value)
            .map(|v| v.into_owned())
            .unwrap_or(value),
    )
}

/// Files that the document refers to, by the id of the reference.
fn relations(zip: &mut Archive) -> HashMap<String, String> {
    let mut found = HashMap::new();
    let Some(xml) = entry(zip, "word/_rels/document.xml.rels", 8_000_000) else {
        return found;
    };
    let mut rd = quick_xml::Reader::from_reader(xml.as_slice());
    loop {
        match rd.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) if e.local_name().as_ref() == b"Relationship" => {
                let external = attribute(&e, b"TargetMode").is_some_and(|mode| mode == "External");
                if let (Some(id), Some(target), false) =
                    (attribute(&e, b"Id"), attribute(&e, b"Target"), external)
                {
                    let path = match target.strip_prefix('/') {
                        Some(path) => path.to_owned(),
                        None => format!("word/{target}"),
                    };
                    found.insert(id, path);
                }
            }
            Ok(Event::Eof) | Err(_) => return found,
            _ => {}
        }
    }
}

/// A picture as the document places it.
#[derive(Default)]
struct Placed {
    id: String,
    crop: Crop,
    /// Clockwise quarters, if the document turns it.
    rotated: Option<u8>,
}

fn docx(data: Vec<u8>, album: &mut Album) -> Result<String> {
    let err = "DOCX 본문을 읽을 수 없어요.";
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(|_| err)?;
    let file = zip.by_name("word/document.xml").map_err(|_| err)?;
    let mut xml = String::new();
    file.take(48000001)
        .read_to_string(&mut xml)
        .map_err(|_| err)?;
    if xml.len() > 48000000 {
        return Err("문서가 너무 커요.".into());
    }
    let relations = relations(&mut zip);
    let mut rd = quick_xml::Reader::from_str(&xml);
    let mut s = String::new();
    let mut inside = false;
    let mut paragraph = String::new();
    let mut heading = false;
    // Lines of pictures before and after the words of the paragraph.
    let (mut before, mut after) = (vec![], vec![]);
    let mut alt = String::new();
    let mut placed: Option<Placed> = None;
    // Inside a copy for old programs, or what a tracked change took out.
    let mut skipped = 0;
    loop {
        let event = rd.read_event().map_err(|_| err)?;
        let mut done = None;
        match &event {
            Event::Start(e) | Event::Empty(e) => {
                let empty = matches!(event, Event::Empty(_));
                match e.local_name().as_ref() {
                    b"Fallback" | b"del" | b"moveFrom" if !empty => skipped += 1,
                    b"docPr" => alt = attribute(e, b"descr").unwrap_or_default(),
                    b"pic" if !empty => placed = Some(Placed::default()),
                    b"blip" => {
                        if let Some(placed) = &mut placed {
                            placed.id = attribute(e, b"embed").unwrap_or_default();
                        }
                    }
                    b"srcRect" => {
                        if let Some(placed) = &mut placed {
                            let side = |name: &[u8]| {
                                let value = attribute(e, name).unwrap_or_default();
                                value.parse::<f64>().unwrap_or(0.0).max(0.0) / 100_000.0
                            };
                            placed.crop = Crop {
                                left: side(b"l"),
                                top: side(b"t"),
                                right: side(b"r"),
                                bottom: side(b"b"),
                            };
                        }
                    }
                    b"xfrm" => {
                        if let (Some(placed), Some(angle)) = (&mut placed, attribute(e, b"rot")) {
                            let angle = angle.parse::<f64>().unwrap_or(0.0) / 60_000.0;
                            placed.rotated = Some((angle / 90.0).round().rem_euclid(4.0) as u8);
                        }
                    }
                    b"imagedata" => {
                        alt = attribute(e, b"title").unwrap_or_default();
                        done = Some(Placed {
                            id: attribute(e, b"id").unwrap_or_default(),
                            ..Placed::default()
                        });
                    }
                    // Charts and diagrams are drawn by Word, not stored as pictures.
                    b"chart" | b"relIds" if skipped == 0 => album.missing += 1,
                    _ => {}
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"Fallback" | b"del" | b"moveFrom" => skipped -= 1,
                b"pic" => done = placed.take(),
                _ => {}
            },
            _ => {}
        }
        if let Some(picture) = done.filter(|_| skipped == 0) {
            let data = relations
                .get(&picture.id)
                .and_then(|path| entry(&mut zip, path, 60_000_000));
            match data {
                Some(data) => {
                    let line = album.add_file(&data, picture.crop, picture.rotated, &alt);
                    if paragraph.trim().is_empty() {
                        before.extend(line);
                    } else {
                        after.extend(line);
                    }
                }
                None => album.missing += 1,
            }
        }
        match event {
            Event::Start(e) if e.local_name().as_ref() == b"t" => inside = true,
            Event::End(e) if e.local_name().as_ref() == b"t" => inside = false,
            Event::End(e) if e.local_name().as_ref() == b"p" => {
                let words = pictures::clean(&std::mem::take(&mut paragraph));
                let heads = heading && !words.trim().is_empty();
                // A picture beside a heading belongs to the chapter it opens.
                if !heads {
                    for line in before.drain(..) {
                        s.push_str(&line);
                        s.push('\n');
                    }
                }
                if heads {
                    s.push_str("# ")
                }
                s.push_str(&words);
                s.push('\n');
                for line in before.drain(..).chain(after.drain(..)) {
                    s.push_str(&line);
                    s.push('\n');
                }
                heading = false;
            }
            Event::Empty(e) if e.local_name().as_ref() == b"pStyle" => {
                heading = String::from_utf8_lossy(e.as_ref())
                    .to_lowercase()
                    .contains("heading")
            }
            Event::Empty(e) if matches!(e.local_name().as_ref(), b"br" | b"tab") => {
                paragraph.push(' ')
            }
            Event::Text(t) if inside => paragraph.push_str(&t.decode().map_err(|_| err)?),
            Event::GeneralRef(t) if inside => paragraph.push_str(
                &quick_xml::escape::unescape(&format!("&{};", t.decode().map_err(|_| err)?))
                    .map_err(|_| err)?,
            ),
            Event::Eof => break,
            _ => {}
        }
    }
    Ok(s)
}

/// Takes over pictures written into the file as data. Others are only names of
/// files on the author's computer, or addresses that the server must not visit.
fn markdown(text: &str, album: &mut Album) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let text = pictures::clean(text);
    let image =
        regex::Regex::new(r#"!\[([^\]]*)\](?:\(\s*<?([^\s)>]*)[^)]*\)|\[([^\]]*)\])"#).unwrap();
    let definition = regex::Regex::new(r"(?m)^ {0,3}\[([^\]]+)\]:\s*<?(data:[^\s>]+).*$").unwrap();
    let named: HashMap<_, _> = definition
        .captures_iter(&text)
        .map(|found| (found[1].to_lowercase(), found.get(2).unwrap().as_str()))
        .collect();
    let mut out = String::new();
    let mut end = 0;
    for found in image.captures_iter(&text) {
        let all = found.get(0).unwrap();
        let alt = &found[1];
        let source = match (found.get(2), found.get(3)) {
            (Some(source), _) => Some(source.as_str()),
            (_, Some(name)) => {
                let name = if name.is_empty() { alt } else { name.as_str() };
                match named.get(&name.to_lowercase()) {
                    Some(source) => Some(*source),
                    // Not a picture, but words in brackets.
                    None => continue,
                }
            }
            _ => None,
        };
        out += &text[end..all.start()];
        end = all.end();
        let data = source
            .and_then(|source| source.strip_prefix("data:image/")?.split_once(";base64,"))
            .and_then(|(_, data)| STANDARD.decode(data).ok());
        match data {
            Some(data) => {
                if let Some(line) = album.add_file(&data, Crop::default(), None, alt) {
                    out += &format!("\n{line}\n");
                }
            }
            None => album.missing += 1,
        }
    }
    out += &text[end..];
    if named.is_empty() {
        return out;
    }
    definition.replace_all(&out, "").into_owned()
}

/// Reads a manuscript as text, with a line for each picture in it.
pub fn convert(kind: &str, b: Vec<u8>) -> Result<(String, Album)> {
    // The proxy in front of the server gives up after 45 seconds.
    let mut album = Album::new(Instant::now() + Duration::from_secs(30));
    let utf8 = |b| String::from_utf8(b).map_err(|_| Failure::from("UTF-8로 저장해 주세요"));
    let text = match kind {
        "docx" => docx(b, &mut album)?,
        // Its blank lines come from the layout of pages, not from the author.
        "pdf" => pdf::read(b, &mut album)?
            .lines()
            .filter(|line| !line.trim().is_empty())
            .flat_map(|line| [line, "\n"])
            .collect(),
        "md" => markdown(&utf8(b)?, &mut album),
        "txt" => pictures::clean(&utf8(b)?),
        _ => return Err("지원하지 않는 형식입니다".into()),
    };
    Ok((text, album))
}
pub fn split(s: &str) -> Result<Vec<V>> {
    Ok(chapters(s)?
        .into_iter()
        .map(|(title, body)| json!([title.unwrap_or("본문"), body]))
        .collect())
}
/// Characters that authors put on a line of its own to keep it blank. Some
/// fonts draw them.
fn is_filler(c: char) -> bool {
    matches!(
        c,
        '\u{115f}' | '\u{1160}' | '\u{200b}'
            ..='\u{200d}' | '\u{2060}' | '\u{2800}' | '\u{3164}' | '\u{feff}' | '\u{ffa0}'
    )
}
/// The text of a chapter, with a blank line where the author sets lines apart,
/// as between the stanzas of a poem. In most prose a blank line stands between
/// all paragraphs and means nothing more than the end of one, so it goes.
fn body(lines: &[&str]) -> String {
    // The longest line of a poem, in characters.
    const VERSE: usize = 40;
    let words = |line: &str| !line.is_empty() && !pictures::is_line(line);
    // Each line with whether a blank line, or one of fillers, comes before it.
    let mut kept: Vec<(&str, bool, bool)> = vec![];
    let (mut blank, mut filler) = (false, false);
    for line in lines {
        if line.is_empty() {
            blank = true;
        } else if line.chars().all(|c| is_filler(c) || c.is_whitespace()) {
            filler = true;
        } else {
            // Pictures and the start of a chapter have space of their own.
            let between = words(line) && kept.last().is_some_and(|(last, ..)| words(last));
            kept.push((line, blank && between, filler && between));
            (blank, filler) = (false, false);
        }
    }
    let blanks = kept.iter().filter(|(_, blank, _)| *blank).count();
    let joined = kept
        .windows(2)
        .filter(|pair| words(pair[0].0) && words(pair[1].0) && !pair[1].1 && !pair[1].2)
        .count();
    let verse = || {
        kept.iter()
            .all(|(line, ..)| !words(line) || line.chars().count() <= VERSE)
    };
    let meant = joined >= blanks || joined > 0 && verse();
    let mut out = String::new();
    for (line, blank, filler) in kept {
        if filler || blank && meant {
            out.push('\n');
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}
/// Text before the first heading has no title.
pub fn chapters(s: &str) -> Result<Vec<(Option<&str>, String)>> {
    let heading=regex::Regex::new(r"^(?:#{1,6}\s+|(?:제\s*)?\d+\s*[장부화](?:\s|[.:]|$)|(?i:chapter)\s+\d+|프롤로그$|에필로그$)").unwrap();
    let mut sections = vec![];
    let mut title = None;
    let mut lines = vec![];
    for l in s.trim_start_matches('\u{feff}').lines().map(str::trim) {
        if l.len() < 300 && heading.is_match(l) {
            let text = body(&std::mem::take(&mut lines));
            if !text.is_empty() {
                sections.push((title, text));
                if sections.len() > 3000 {
                    return Err("목차가 너무 많습니다".into());
                }
            }
            title = Some(l.trim_start_matches('#').trim());
            continue;
        }
        lines.push(l);
    }
    let text = body(&lines);
    if !text.is_empty() {
        sections.push((title, text))
    }
    if !sections
        .iter()
        .any(|(_, body)| !pictures::prose(body).is_empty())
    {
        return Err("읽을 수 있는 본문이 없습니다. 스캔 PDF는 텍스트로 변환해 주세요.".into());
    }
    if sections.len() > 3000 {
        return Err("목차가 너무 많습니다".into());
    }
    Ok(sections)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    #[test]
    fn headings() {
        let s = split("# 제목\n## 프롤로그\n첫 문단\n\n제 1장 시작\n다음 문단").unwrap();
        assert_eq!(
            s,
            vec![
                json!(["프롤로그", "첫 문단\n"]),
                json!(["제 1장 시작", "다음 문단\n"])
            ]
        );
    }
    #[test]
    fn blank() {
        assert!(split(" \n# 제목\n").is_err())
    }
    #[test]
    fn plain() {
        assert_eq!(split("가\n나").unwrap(), vec![json!(["본문", "가\n나\n"])])
    }
    fn only(text: &str) -> String {
        chapters(text).unwrap().remove(0).1
    }
    #[test]
    fn stanzas_stay_apart() {
        let poem = "# 비고\n\n칸이 좁다.\n손가락 하나면 찬다.\n\n\n꺼내서\n읽었다.\n \n끝\n\n";
        assert_eq!(
            only(poem),
            "칸이 좁다.\n손가락 하나면 찬다.\n\n꺼내서\n읽었다.\n\n끝\n"
        );
        // Mostly stanzas of one line.
        let poem = "하나\n\n둘\n\n셋\n넷\n\n다섯\n";
        assert_eq!(only(poem), poem);
        // A scene ends in prose that is written without blank lines.
        let long = "그는 오래된 창가에 앉아 바다를 보았다. ".repeat(4);
        let long = long.trim();
        let scenes = format!("{long}\n{long}\n{long}\n\n{long}\n{long}\n");
        assert_eq!(only(&scenes), scenes);
    }
    #[test]
    fn paragraphs_of_prose_get_no_blank_lines() {
        let long = "그는 오래된 창가에 앉아 바다를 보았다. ".repeat(4);
        let long = long.trim();
        assert_eq!(
            only("짧은 문단\n\n또 하나\n\n끝"),
            "짧은 문단\n또 하나\n끝\n"
        );
        // Also with a list between them.
        let prose = format!("{long}\n\n{long}\n\n- 하나\n- 둘\n\n{long}\n\n{long}");
        assert_eq!(
            only(&prose),
            format!("{long}\n{long}\n- 하나\n- 둘\n{long}\n{long}\n")
        );
    }
    #[test]
    fn fillers_are_blank_lines() {
        assert_eq!(
            only("하나\n\n\u{3164}\n\n둘\n\u{200b}\n셋\n\u{3164}"),
            "하나\n\n둘\n\n셋\n"
        );
        assert!(split("\u{3164}\n").is_err());
    }
    #[test]
    fn docx_stanzas() {
        let line = |text: &str| format!("<w:p><w:r><w:t>{text}</w:t></w:r></w:p>");
        let b = document(&[line("하나"), line("둘"), "<w:p></w:p>".into(), line("셋")].concat());
        assert_eq!(only(&convert("docx", b).unwrap().0), "하나\n둘\n\n셋\n");
    }

    fn picture(width: u32, height: u32) -> Vec<u8> {
        // Red on the left half and blue on the right.
        let picture = image::RgbImage::from_fn(width, height, |x, _| {
            image::Rgb(if x < width / 2 {
                [255, 0, 0]
            } else {
                [0, 0, 255]
            })
        });
        let mut png = Cursor::new(vec![]);
        picture.write_to(&mut png, image::ImageFormat::Png).unwrap();
        png.into_inner()
    }
    fn document(body: &str) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let mut add = |name: &str, data: &[u8]| {
            z.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(data).unwrap();
        };
        add("word/document.xml", format!(r#"<w:document xmlns:w="urn:w" xmlns:r="urn:r" xmlns:a="urn:a" xmlns:pic="urn:p" xmlns:wp="urn:wp" xmlns:mc="urn:mc" xmlns:v="urn:v">{body}</w:document>"#).as_bytes());
        add("word/_rels/document.xml.rels", br#"<Relationships><Relationship Id="r1" Target="media/a.png"/><Relationship Id="r2" Target="/word/media/a.emf"/><Relationship Id="r3" Target="https://example.org/a.png" TargetMode="External"/></Relationships>"#);
        add("word/media/a.png", &picture(400, 200));
        add("word/media/a.emf", b"not a picture we know");
        z.finish().unwrap().into_inner()
    }
    fn drawn(id: &str, more: &str) -> String {
        format!(
            r#"<w:drawing><wp:docPr descr="등대 &amp;&#10;바다"/><pic:pic><a:blip r:embed="{id}"/>{more}</pic:pic></w:drawing>"#
        )
    }

    #[test]
    fn docx_headings_and_entities() {
        let b = document(
            r#"<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>제목</w:t></w:r></w:p><w:p><w:r><w:t>A &amp; B</w:t></w:r></w:p>"#,
        );
        assert_eq!(convert("docx", b).unwrap().0, "# 제목\nA & B\n");
    }
    #[test]
    fn docx_pictures_keep_their_place() {
        let one = drawn("r1", "");
        let b = document(&format!(
            r#"<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>{one}<w:r><w:t>제목</w:t></w:r></w:p>
            <w:p>{one}<w:r><w:t>앞 그림</w:t></w:r></w:p><w:p><w:r><w:t>뒤 그림</w:t></w:r>{one}</w:p>
            <mc:AlternateContent><mc:Choice><w:p>{one}</w:p></mc:Choice><mc:Fallback><v:imagedata r:id="r1"/></mc:Fallback></mc:AlternateContent>
            <w:p><w:del>{one}</w:del>{}{}</w:p>"#,
            drawn("r2", ""),
            drawn("r3", "")
        ));
        let (text, album) = convert("docx", b).unwrap();
        let line = "\u{fffc}0 400 200 등대 & 바다\n";
        assert_eq!(
            text,
            format!("# 제목\n{line}{line}앞 그림\n뒤 그림\n{line}{line}\n\n")
        );
        assert_eq!((album.jpegs.len(), album.missing), (1, 2));
        assert_eq!(pictures::prose(&text), "# 제목\n앞 그림\n뒤 그림\n\n\n");
        assert!(pictures::described(&text).contains("[그림: 등대 & 바다]\n앞 그림\n"));
    }
    #[test]
    fn docx_pictures_are_cropped_and_turned() {
        let more = r#"<a:srcRect l="50000"/><a:xfrm rot="5400000"/>"#;
        let b = document(&format!(
            "<w:p>{}<w:r><w:t>글</w:t></w:r></w:p>",
            drawn("r1", more)
        ));
        let (text, album) = convert("docx", b).unwrap();
        assert!(text.starts_with("\u{fffc}0 200 200 "), "{text}");
        let shown = image::load_from_memory(&album.jpegs[0])
            .unwrap()
            .into_rgb8();
        let [r, _, b] = shown.get_pixel(5, 100).0;
        assert!(r < 40 && b > 200, "the cut half shows");
    }
    #[test]
    fn markdown_pictures() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let data = format!(
            "data:image/png;base64,{}",
            STANDARD.encode(picture(60, 3200))
        );
        let text = format!("앞 ![하나]({data} \"이름\") 뒤\n![][그림1]\n![x](a.png)끝 ![그냥][말]\u{fffc}\n[그림1]: <{data}>\n");
        let (text, album) = convert("md", text.into_bytes()).unwrap();
        assert_eq!((album.jpegs.len(), album.missing), (1, 1));
        assert_eq!(
            split(&text).unwrap(),
            vec![json!([
                "본문",
                "앞\n\u{fffc}0 30 1600 하나\n뒤\n\u{fffc}0 30 1600\n끝 ![그냥][말]\n"
            ])]
        );
    }
    #[test]
    fn pictures_alone_are_not_a_book() {
        assert!(split("# 제목\n\u{fffc}0 30 1600\n").is_err());
    }
}
