use super::*;
use std::{
    io::{Cursor, Write},
    process::{Command, Stdio},
};
fn docx(data: Vec<u8>) -> Result<String> {
    use quick_xml::events::Event;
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
    let mut rd = quick_xml::Reader::from_str(&xml);
    let mut s = String::new();
    let mut inside = false;
    let mut paragraph = String::new();
    let mut heading = false;
    loop {
        match rd.read_event().map_err(|_| err)? {
            Event::Start(e) if e.local_name().as_ref() == b"t" => inside = true,
            Event::End(e) if e.local_name().as_ref() == b"t" => inside = false,
            Event::End(e) if e.local_name().as_ref() == b"p" => {
                if heading && !paragraph.trim().is_empty() {
                    s.push_str("# ")
                }
                s.push_str(&paragraph);
                s.push('\n');
                paragraph.clear();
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
pub fn convert(kind: &str, b: Vec<u8>) -> Result<String> {
    if kind == "docx" {
        return docx(b);
    }
    let bytes = match kind {
        "pdf" => {
            let mut p = Command::new("pdftotext")
                .args(["-enc", "UTF-8", "-", "-"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|_| "PDF 변환 도구가 없습니다")?;
            let mut input = p.stdin.take().unwrap();
            std::thread::spawn(move || {
                let _ = input.write_all(&b);
            });
            let mut out = vec![];
            let mut output = p.stdout.take().unwrap();
            let reader = std::thread::spawn(move || {
                let result = (&mut output).take(32000001).read_to_end(&mut out);
                (result, out)
            });
            let start = std::time::Instant::now();
            while matches!(p.try_wait(), Ok(None)) {
                if start.elapsed() > Duration::from_secs(15) {
                    let _ = p.kill();
                    let _ = p.wait();
                    return Err("PDF 변환 시간을 초과했어요.".into());
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            let (result, out) = reader.join().map_err(|_| "PDF 오류")?;
            if result.is_err()
                || out.len() > 32000000
                || !p.wait().map_err(|_| "PDF 오류")?.success()
            {
                return Err("PDF를 변환할 수 없어요.".into());
            }
            out
        }
        "txt" | "md" => b,
        _ => return Err("지원하지 않는 형식입니다".into()),
    };
    String::from_utf8(bytes).map_err(|_| "UTF-8로 저장해 주세요".into())
}
pub fn split(s: &str) -> Result<Vec<V>> {
    Ok(chapters(s)?
        .into_iter()
        .map(|(title, body)| json!([title.unwrap_or("본문"), body]))
        .collect())
}
/// Text before the first heading has no title.
pub fn chapters(s: &str) -> Result<Vec<(Option<&str>, String)>> {
    let heading=regex::Regex::new(r"^(?:#{1,6}\s+|(?:제\s*)?\d+\s*[장부화](?:\s|[.:]|$)|(?i:chapter)\s+\d+|프롤로그$|에필로그$)").unwrap();
    let mut sections = vec![];
    let mut title = None;
    let mut buf = String::new();
    for l in s
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .filter(|x| !x.is_empty())
    {
        if l.len() < 300 && heading.is_match(l) {
            if !buf.is_empty() {
                sections.push((title, std::mem::take(&mut buf)));
                if sections.len() > 3000 {
                    return Err("목차가 너무 많습니다".into());
                }
            }
            title = Some(l.trim_start_matches('#').trim());
            continue;
        }
        buf.push_str(l);
        buf.push('\n');
    }
    if !buf.is_empty() {
        sections.push((title, buf))
    }
    if sections.is_empty() {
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
}

#[test]
fn docx_headings_and_entities() {
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file(
        "word/document.xml",
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    z.write_all(r#"<w:document xmlns:w="urn:w"><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>제목</w:t></w:r></w:p><w:p><w:r><w:t>A &amp; B</w:t></w:r></w:p></w:document>"#.as_bytes()).unwrap();
    let b = z.finish().unwrap().into_inner();
    assert_eq!(convert("docx", b).unwrap(), "# 제목\nA & B\n");
}
