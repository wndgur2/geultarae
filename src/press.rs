use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
pub fn import(c: &mut Db, r: &mut Request, user: &str) -> Result<V> {
    let kind = header(r, "X-Format").to_owned();
    let _slot = limits::slot()?;
    let raw = body(r, 25000000)?;
    let (text, album) = convert::convert(&kind, raw)?;
    if text.contains('\0') {
        return Err("텍스트 원고를 올려 주세요.".into());
    }
    let sections = convert::split(&text)?;
    drop(text);
    let id = random();
    let response = json!({"id":id,"toc":sections.iter().map(|s|&s[0]).collect::<Vec<_>>(),"preview":beginning(sections.iter().filter_map(|s|s[1].as_str()),350),
        "notice":notice(album.jpegs.len(),album.missing)});
    let t = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    store(&t, user, &id, sections)?;
    {
        let mut stmt = t.prepare("INSERT INTO pictures VALUES(?,?,?)")?;
        for (n, jpeg) in album.jpegs.iter().enumerate() {
            stmt.execute(params![id, n, jpeg])?;
        }
    }
    t.commit()?;
    Ok(response)
}
/// What became of the pictures, in words for the author.
fn notice(added: usize, missing: usize) -> String {
    let mut words = vec![];
    if added > 0 {
        words.push(format!("그림 {added}개를 넣었어요."));
    }
    if missing > 0 {
        words.push(format!("그림 {missing}개는 넣지 못했어요."));
    }
    words.join(" ")
}
/// The first words of the first text that has more than pictures.
fn beginning<'a>(texts: impl Iterator<Item = &'a str>, length: usize) -> String {
    texts
        .map(pictures::prose)
        .find(|text| !text.is_empty())
        .unwrap_or_default()
        .chars()
        .take(length)
        .collect()
}
/// Keeps one draft for each account.
fn store(c: &Db, user: &str, id: &str, sections: Vec<V>) -> Result<()> {
    c.execute("DELETE FROM drafts WHERE user=? AND id!=?", [user, id])?;
    // Not deleted first, because its pictures would go with it.
    c.execute(
        "INSERT INTO drafts VALUES(?,?,unixepoch(),?)
        ON CONFLICT(id) DO UPDATE SET created=excluded.created,content=excluded.content",
        params![id, user, V::Array(sections).to_string()],
    )?;
    Ok(())
}
/// Saves text as a new draft, or adds it to the end of the draft `id`.
pub fn write(c: &mut Db, user: &str, id: Option<&str>, text: &str) -> Result<(String, Vec<V>)> {
    const LIMIT: usize = 5_000_000;
    if text.contains('\0') {
        return Err("텍스트 원고를 보내 주세요.".into());
    }
    let text = pictures::clean(text);
    let added = convert::chapters(&text)?;
    let t = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut sections: Vec<V> = vec![];
    if let Some(id) = id {
        let data: String = t
            .query_row(
                "SELECT content FROM drafts WHERE id=? AND user=? AND created>unixepoch()-86400",
                [id, user],
                |r| r.get(0),
            )
            .optional()?
            .ok_or("이어 쓸 원고가 없어요. draft 없이 처음부터 다시 보내 주세요.")?;
        sections = serde_json::from_str(&data).map_err(|_| "원고 오류")?;
    }
    for (title, body) in added {
        match (title, sections.last_mut()) {
            // Text before the first heading continues the last chapter.
            (None, Some(last)) => {
                last[1] = json!(last[1].as_str().unwrap_or("").to_owned() + &body);
            }
            _ => sections.push(json!([title.unwrap_or("본문"), body])),
        }
    }
    let size: usize = sections
        .iter()
        .map(|s| s[1].as_str().map_or(0, str::len))
        .sum();
    if size > LIMIT || sections.len() > 3000 {
        return Err("원고가 너무 길어요. 글타래 웹에서 파일로 올려 주세요.".into());
    }
    let id = id.map_or_else(random, str::to_owned);
    store(&t, user, &id, sections.clone())?;
    t.commit()?;
    Ok((id, sections))
}
fn record(c: &Db, u: &str) -> Result<()> {
    c.execute(
        "INSERT OR IGNORE INTO activity VALUES(?,?)",
        params![u, week()],
    )?;
    Ok(())
}
fn metadata(v: &V, meta: &mut V) -> Result<()> {
    let g = field(v, "genre", 20)?;
    if !matches!(g, "소설" | "에세이" | "인문" | "자기계발" | "여행" | "기타") {
        return Err("분야를 선택하세요.".into());
    }
    meta["genre"] = json!(g);
    meta["title"] = json!(field(v, "title", 100)?);
    meta["author"] = json!(field(v, "author", 50)?);
    let d = v["description"].as_str().unwrap_or("").trim();
    if d.chars().count() > 800 {
        return Err("소개는 800자 이내로 작성해 주세요.".into());
    }
    meta["description"] = json!(d);
    Ok(())
}
fn cover(v: &V) -> Result<Option<Vec<u8>>> {
    let Some(s) = v["cover"].as_str().filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let err = "표지를 다시 선택하세요.";
    let bytes = STANDARD.decode(s).map_err(|_| err)?;
    let rd =
        image::ImageReader::with_format(std::io::Cursor::new(&bytes), image::ImageFormat::Jpeg);
    if !matches!(
        rd.into_dimensions().map_err(|_| err)?,
        (960, 540) | (600, 870)
    ) {
        return Err(err.into());
    }
    let i =
        image::load_from_memory_with_format(&bytes, image::ImageFormat::Jpeg).map_err(|_| err)?;
    let mut out = vec![];
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 86)
        .encode_image(&i)
        .map_err(|_| err)?;
    Ok(Some(out))
}
pub fn publish(c: &mut Db, v: &V, user: &str, id: &str) -> Result<V> {
    if v["rights"] != true {
        return Err("출판 권한을 확인해 주세요.".into());
    }
    if v["license"] != true {
        return Err("이용 허락을 확인해 주세요. 확인란이 없으면 페이지를 새로고침하세요.".into());
    }
    let _slot = limits::slot()?;
    let data: String = c
        .query_row(
            "SELECT content FROM drafts WHERE id=? AND user=? AND created>unixepoch()-86400",
            [id, user],
            |r| r.get(0),
        )
        .optional()?
        .ok_or("원고를 다시 올려 주세요.")?;
    let mut sections: V = serde_json::from_str(&data).map_err(|_| "원고 오류")?;
    drop(data);
    let mut toc = vec![];
    let mut parts = vec![];
    for s in sections.as_array_mut().unwrap() {
        toc.push(json!([s[0], parts.len()]));
        let mut t = s[1].as_str().unwrap();
        while !t.is_empty() {
            let mut n = t.len().min(24000);
            while !t.is_char_boundary(n) {
                n -= 1
            }
            if n < t.len() {
                if let Some(i) = t[..n].rfind('\n').filter(|i| *i > 12000) {
                    n = i + 1
                }
            }
            parts.push(t[..n].to_string());
            t = &t[n..];
        }
    }
    drop(sections);
    let img = cover(v)?;
    let mut meta = json!({"id":id,"created":now(),"count":parts.len(),"toc":toc,"image":img.is_some(),
        "excerpt":beginning(parts.iter().map(String::as_str),170),
        "chars":parts.iter().map(|text|pictures::prose(text).chars().count()).sum::<usize>()});
    metadata(v, &mut meta)?;
    let t = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    t.execute(
        "INSERT INTO books(id,user,created,meta,cover) VALUES(?,?,unixepoch(),?,?)",
        params![id, user, meta.to_string(), img],
    )?;
    // The book takes over the pictures before the draft goes.
    if t.execute("DELETE FROM drafts WHERE id=? AND user=?", [id, user])? != 1 {
        return Err("원고를 다시 확인하세요.".into());
    }
    t.execute(
        "INSERT INTO consents VALUES(?,?,?,unixepoch())",
        [user, id, TERMS],
    )?;
    {
        let mut stmt = t.prepare("INSERT INTO parts VALUES(?,?,?)")?;
        for (i, s) in parts.iter().enumerate() {
            stmt.execute(params![id, i, s])?;
        }
    }
    t.execute(
        "INSERT INTO shelf VALUES(?,?,1,NULL,?)",
        params![user, id, now() * 1000],
    )?;
    record(&t, user)?;
    let author_id: String = t.query_row(
        "SELECT id FROM authors WHERE user=? AND pen=?",
        params![user, meta["author"].as_str()],
        |r| r.get(0),
    )?;
    meta["authorId"] = json!(author_id);
    t.commit()?;
    Ok(meta)
}
pub fn action(c: &mut Db, key: &str, v: &V, user: &str, admin: bool) -> Result<V> {
    let id = field(v, "id", 32)?;
    if key == "publish" {
        return publish(c, v, user, id);
    }
    let t = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let missing = || Failure(404, "대상 도서를 찾을 수 없어요.".into());
    let sample = matches!(
        id,
        "s0" | "s1" | "s2" | "s3" | "s4" | "s5" | "s6" | "s7" | "s8"
    );
    match key {
        "subscribe" => {
            if v["following"].as_bool().ok_or("구독 상태를 확인하세요.")? {
                if !sample
                    && !t.query_row(
                        "SELECT EXISTS(SELECT 1 FROM authors a JOIN books b ON b.user=a.user
                     AND json_extract(b.meta,'$.author')=a.pen WHERE a.id=? AND b.visible)",
                        [id],
                        |r| r.get::<_, bool>(0),
                    )?
                {
                    return Err(Failure(404, "공개된 작가 프로필이 없어요.".into()));
                }
                t.execute(
                    "INSERT OR IGNORE INTO subscriptions(user,author) VALUES(?,?)",
                    [user, id],
                )?;
            } else {
                t.execute(
                    "DELETE FROM subscriptions WHERE user=? AND author=?",
                    [user, id],
                )?;
            }
        }
        "profile" => {
            let bio = v["bio"]
                .as_str()
                .ok_or("작가 소개를 확인해 주세요.")?
                .trim();
            if bio.chars().count() > 300 || bio.contains('\0') {
                return Err("작가 소개는 300자까지 쓸 수 있어요.".into());
            }
            if t.execute(
                "UPDATE authors SET bio=? WHERE id=? AND user=?",
                params![bio, id, user],
            )? != 1
            {
                return Err(Failure(404, "수정할 수 없는 프로필이에요.".into()));
            }
        }
        "edit" | "remove" => {
            let raw: String = t
                .query_row(
                    "SELECT meta FROM books WHERE id=? AND user=?",
                    [id, user],
                    |r| r.get(0),
                )
                .optional()?
                .ok_or_else(missing)?;
            if key == "remove" {
                t.execute("DELETE FROM books WHERE id=? AND user=?", [id, user])?;
            } else {
                let mut b: V = serde_json::from_str(&raw).map_err(|_| "도서 정보 오류")?;
                metadata(v, &mut b)?;
                let img = cover(v)?;
                if img.is_some() {
                    b["image"] = json!(true)
                }
                t.execute(
                    "UPDATE books SET meta=?,cover=coalesce(?,cover) WHERE id=? AND user=?",
                    params![b.to_string(), img, id, user],
                )?;
            }
        }
        "moderate" if admin => {
            let visible = match field(v, "decision", 10)? {
                "hide" => false,
                "restore" | "dismiss" => true,
                _ => return Err("처리 방식을 선택하세요.".into()),
            };
            if t.execute("UPDATE books SET visible=? WHERE id=? AND (NOT visible OR EXISTS(SELECT 1 FROM reports WHERE book=?))",params![visible,id,id])?!=1{return Err(missing())}
            t.execute("UPDATE reports SET closed=1 WHERE book=?", [id])?;
            t.execute("DELETE FROM notices WHERE book=?", [id])?;
            if !visible {
                let reason = v["reason"].as_str().unwrap_or("");
                if !matches!(
                    reason,
                    "저작권 침해 신고" | "명예훼손·사생활 침해 신고" | "금지된 내용"
                ) {
                    return Err("공개 중지 사유를 선택하세요.".into());
                }
                t.execute(
                    "INSERT INTO notices(book,reason,created) VALUES(?,?,unixepoch())",
                    [id, reason],
                )?;
            }
        }
        "appeal" => {
            if !t.query_row(
                "SELECT EXISTS(SELECT 1 FROM books WHERE id=? AND user=? AND NOT visible)",
                [id, user],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(missing());
            }
            // Books hidden before notices existed have no row yet.
            t.execute(
                "INSERT INTO notices VALUES(?1,'금지된 내용',unixepoch(),?2,unixepoch())
                 ON CONFLICT(book) DO UPDATE SET appeal=?2,appealed=unixepoch()",
                [id, field(v, "reason", 500)?],
            )?;
        }
        "report" | "activity" | "sync" => {
            let count = if sample {
                10 // Each original has ten chapters.
            } else {
                t.query_row(
                    "SELECT json_extract(meta,'$.count') FROM books WHERE id=? AND visible",
                    [id],
                    |r| r.get::<_, u64>(0),
                )
                .optional()?
                .ok_or_else(missing)?
            };
            if key == "report" && !sample {
                t.execute("INSERT INTO reports(book,user,reason,created) VALUES(?,?,?,unixepoch()) ON CONFLICT(book,user) DO UPDATE SET reason=excluded.reason,closed=0,created=unixepoch()",params![id,user,field(v,"reason",500)?])?;
            } else if key == "activity" {
                record(&t, user)?
            } else if key == "sync" {
                let pos = if v["pos"].is_null() {
                    None
                } else {
                    let n = v["pos"][0]
                        .as_u64()
                        .filter(|n| *n < count)
                        .ok_or("위치 오류")?;
                    let f = v["pos"][1]
                        .as_f64()
                        .filter(|f| (0.0..1.0).contains(f))
                        .ok_or("위치 오류")?;
                    let position = match v["pos"].get(2) {
                        None => json!([n, f]),
                        Some(value) => match value.as_u64() {
                            Some(state @ (1 | 2)) => json!([n, f, state]),
                            _ => return Err("독서 상태 오류".into()),
                        },
                    };
                    Some(position.to_string())
                };
                let saved = v["saved"].as_bool().ok_or("저장 상태 오류")?;
                if pos.is_none() && !saved {
                    t.execute("DELETE FROM shelf WHERE user=? AND book=?", [user, id])?;
                } else {
                    t.execute(
                        "INSERT INTO shelf VALUES(?,?,?,?,?) ON CONFLICT(user,book) DO UPDATE SET
                        saved=excluded.saved, position=excluded.position,
                        modified=CASE WHEN shelf.position IS excluded.position
                            THEN shelf.modified ELSE excluded.modified END",
                        params![user, id, saved, pos, now() * 1000],
                    )?;
                }
            } else {
                return Err(missing());
            }
        }
        _ => return Err(missing()),
    }
    t.commit()?;
    Ok(json!(true))
}
