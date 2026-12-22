use super::*;
use argon2::{
    password_hash::{rand_core::OsRng, SaltString},
    Argon2, PasswordHash, PasswordHasher, PasswordVerifier,
};
pub fn auth(
    c: &mut Db,
    key: &str,
    v: &V,
    user: &str,
    sid: &str,
    cookie: &mut Option<String>,
) -> Result<V> {
    if key == "logout" {
        c.execute("DELETE FROM sessions WHERE token=?", [sid])?;
        *cookie = Some(String::new());
        return Ok(json!(true));
    }
    let name = if key == "delete-account" {
        user.to_string()
    } else {
        field(v, "name", 32)?.to_ascii_lowercase()
    };
    if name.len() < 3 || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        return Err("아이디는 영문, 숫자, 밑줄로 3~32자를 입력하세요.".into());
    }
    let pw = v["password"].as_str().unwrap_or("");
    if pw.chars().count() < 12 || pw.len() > 256 {
        return Err("비밀번호를 12자 이상 입력하세요.".into());
    }
    let failed = || Failure(401, "아이디와 인증 정보를 확인해 주세요.".into());
    if key == "signup" && v["agreed"] != true {
        return Err("만 14세 이상인지와 이용약관 동의를 확인해 주세요.".into());
    }
    let argon = Argon2::default();
    let mut recovery = None;
    let hash = if matches!(key, "recover" | "signup") {
        recovery = Some(random());
        argon
            .hash_password(pw.as_bytes(), &SaltString::generate(&mut OsRng))
            .map_err(|_| "가입 처리 오류")?
            .to_string()
    } else {
        let hash: String = c
            .query_row("SELECT password FROM users WHERE name=?", [&name], |r| {
                r.get(0)
            })
            .optional()?
            .ok_or_else(failed)?;
        argon
            .verify_password(
                pw.as_bytes(),
                &PasswordHash::new(&hash).map_err(|_| failed())?,
            )
            .map_err(|_| failed())?;
        hash
    };
    let t = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if let Some(code) = &recovery {
        if key == "signup" {
            if t.execute(
                "INSERT OR IGNORE INTO users(name,password,recovery) VALUES(?,?,?)",
                params![name, hash, digest(code)],
            )? != 1
            {
                return Err("이미 사용 중인 아이디입니다.".into());
            }
            t.execute(
                "INSERT INTO consents VALUES(?,'signup',?,unixepoch())",
                [&name, TERMS],
            )?;
        } else {
            if t.execute(
                "UPDATE users SET password=?,recovery=? WHERE name=? AND recovery=?",
                params![hash, digest(code), name, digest(field(v, "code", 32)?)],
            )? != 1
            {
                return Err(failed());
            }
            t.execute("DELETE FROM sessions WHERE user=?", [&name])?;
            t.execute("DELETE FROM codes WHERE user=?", [&name])?;
            t.execute("DELETE FROM grants WHERE user=?", [&name])?;
        }
    } else {
        if !t.query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE name=? AND password=?)",
            params![name, hash],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(failed());
        }
        if key == "delete-account" {
            if v["confirm"] != name {
                return Err("아이디를 확인해 주세요.".into());
            }
            t.execute("DELETE FROM users WHERE name=?", [name])?;
            t.commit()?;
            *cookie = Some(String::new());
            return Ok(json!(true));
        }
    }
    let token = random() + &random();
    t.execute("DELETE FROM sessions WHERE token=?", [sid])?;
    t.execute(
        "INSERT INTO sessions VALUES(?,?,unixepoch()+2592000)",
        params![digest(&token), name],
    )?;
    t.commit()?;
    *cookie = Some(token);
    Ok(json!({"name":name,"recovery":recovery}))
}
