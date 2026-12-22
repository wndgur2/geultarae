use super::*;
// Likes and comments belong to one passage: [book, part, paragraph].
type Passage = (String, u32, u32);
fn passage(c: &Db, id: &str, part: Option<u64>, at: Option<u64>) -> Result<Passage> {
    let missing = || Failure(404, "대목을 찾을 수 없어요.".into());
    let count = if press::sample(id) {
        10
    } else {
        c.query_row(
            "SELECT json_extract(meta,'$.count') FROM books WHERE id=? AND visible",
            [id],
            |r| r.get::<_, u64>(0),
        )
        .optional()?
        .ok_or_else(missing)?
    };
    let part = part.filter(|n| *n < count).ok_or_else(missing)?;
    // A part holds at most 24000 bytes, or fewer paragraphs than that.
    let at = at.filter(|n| *n < 24000).ok_or_else(missing)?;
    Ok((id.into(), part as u32, at as u32))
}
pub fn reactions(c: &Db, id: &str, user: &str) -> Result<V> {
    passage(c, id, Some(0), Some(0))?;
    list(
        c,
        "SELECT json_object('part',part,'at',at,'likes',sum(likes),'comments',sum(comments),
            'liked',json(iif(max(liked),'true','false')))
        FROM (SELECT part,at,1 likes,0 comments,user=?2 liked FROM likes WHERE book=?1
            UNION ALL SELECT part,at,0,1,0 FROM comments WHERE book=?1)
        GROUP BY part,at ORDER BY sum(likes)+sum(comments) DESC,part,at LIMIT 2000",
        params![id, user],
    )
}
pub fn comments(c: &Db, key: &str, user: &str, admin: bool) -> Result<V> {
    let mut path = key.split('/');
    let id = path.next().unwrap_or("");
    let mut number = || path.next().and_then(|s| s.parse().ok());
    let (id, part, at) = passage(c, id, number(), number())?;
    // Account names are login names, so only the chosen display name is public.
    list(
        c,
        "SELECT json_object('id',c.id,'name',c.name,'text',c.text,'created',c.created,
            'mine',json(iif(c.user=?4,'true','false')),
            'writer',json(iif(c.user=b.user,'true','false')),
            'removable',json(iif(?5 OR ?4 IN (c.user,b.user),'true','false')))
        FROM comments c LEFT JOIN books b ON b.id=c.book
        WHERE c.book=?1 AND c.part=?2 AND c.at=?3 ORDER BY c.id DESC LIMIT 100",
        params![id, part, at, user, admin],
    )
}
pub fn reported(c: &Db) -> Result<V> {
    list(
        c,
        "SELECT json_object('id',c.id,'name',c.name,'text',c.text,'reports',count(*))
        FROM comment_reports r JOIN comments c ON c.id=r.comment GROUP BY c.id ORDER BY c.id",
        [],
    )
}
pub fn action(c: &Db, key: &str, v: &V, user: &str, admin: bool) -> Result<V> {
    if matches!(key, "like" | "comment") {
        let (id, part, at) = passage(c, field(v, "id", 32)?, v["part"].as_u64(), v["at"].as_u64())?;
        if key == "comment" {
            let name = field(v, "name", 20)?;
            if name.chars().any(char::is_control) {
                return Err("이름을 확인해 주세요.".into());
            }
            c.execute(
                "INSERT INTO comments(user,book,part,at,name,text,created)
                VALUES(?,?,?,?,?,?,unixepoch())",
                params![user, id, part, at, name, field(v, "text", 300)?],
            )?;
            return Ok(json!({"id":c.last_insert_rowid()}));
        }
        let sql = if v["on"].as_bool().ok_or("좋아요 상태를 확인하세요.")? {
            "INSERT OR IGNORE INTO likes(user,book,part,at) VALUES(?,?,?,?)"
        } else {
            "DELETE FROM likes WHERE user=? AND book=? AND part=? AND at=?"
        };
        c.execute(sql, params![user, id, part, at])?;
        let likes: i64 = c.query_row(
            "SELECT count(*) FROM likes WHERE book=? AND part=? AND at=?",
            params![id, part, at],
            |r| r.get(0),
        )?;
        return Ok(json!({ "likes": likes }));
    }
    let id = v["id"].as_i64().ok_or("댓글을 확인해 주세요.")?;
    let changed = match key {
        "comment-remove" => c.execute(
            "DELETE FROM comments WHERE id=?1 AND (?3 OR user=?2
                OR EXISTS(SELECT 1 FROM books b WHERE b.id=comments.book AND b.user=?2))",
            params![id, user, admin],
        )?,
        "comment-report" => c.execute(
            "INSERT INTO comment_reports(comment,user) SELECT id,?2 FROM comments WHERE id=?1
                ON CONFLICT DO UPDATE SET user=excluded.user",
            params![id, user],
        )?,
        "comment-dismiss" if admin => {
            c.execute("DELETE FROM comment_reports WHERE comment=?", [id])?
        }
        _ => 0,
    };
    if changed == 0 {
        return Err(Failure(404, "댓글을 찾을 수 없어요.".into()));
    }
    Ok(json!(true))
}
