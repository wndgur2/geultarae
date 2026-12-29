//! Sign-in for AI apps that upload and publish: OAuth 2.1 authorization codes
//! with PKCE for public clients, as the MCP authorization specification asks.
//!
//! A client id is the registration itself, encoded. Registration is open to
//! anyone and proves nothing, so there is nothing to store: people decide by the
//! host that the consent page shows.
use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use mcp::Reply;

pub const SCOPE: &str = "publish";
const HOUR: i64 = 3600;
/// How long an unused connection lasts after its access token expires.
pub const IDLE: i64 = 7776000;

/// Tells an app where to sign in.
pub fn challenge(site: &str) -> String {
    format!(
        "Bearer error=\"invalid_token\", error_description=\"Sign in to publish\", \
        resource_metadata=\"{site}/.well-known/oauth-protected-resource/mcp\", scope=\"{SCOPE}\""
    )
}

pub fn handle(r: &mut Request, path: &str, site: &str) -> Result<Reply> {
    local_only(r)?;
    let value = match path {
        "/.well-known/oauth-protected-resource" | "/.well-known/oauth-protected-resource/mcp" => {
            json!({"resource":format!("{site}/mcp"),"resource_name":"글타래",
                "authorization_servers":[site],"scopes_supported":[SCOPE],
                "bearer_methods_supported":["header"]})
        }
        "/.well-known/oauth-authorization-server" => json!({"issuer":site,
            "authorization_endpoint":format!("{site}/authorize.html"),
            "token_endpoint":format!("{site}/oauth/token"),
            "registration_endpoint":format!("{site}/oauth/register"),
            "scopes_supported":[SCOPE],
            "response_types_supported":["code"],
            "grant_types_supported":["authorization_code","refresh_token"],
            "token_endpoint_auth_methods_supported":["none"],
            "code_challenge_methods_supported":["S256"],
            "authorization_response_iss_parameter_supported":true}),
        "/oauth/register" | "/oauth/token" => {
            if r.method().as_str() != "POST" {
                return Err(Failure(405, "허용되지 않은 요청입니다.".into()));
            }
            limits::check(r, "oauth")?;
            let raw = body(r, 16384)?;
            return if path == "/oauth/token" {
                token(&mut db()?, &form(&raw), site)
            } else {
                Ok(register(&raw))
            };
        }
        _ => return Err(Failure(404, "요청을 찾지 못했어요.".into())),
    };
    Ok((200, value.to_string().into_bytes()))
}

fn refuse(error: &str) -> Reply {
    (400, json!({"error":error}).to_string().into_bytes())
}

fn register(raw: &[u8]) -> Reply {
    let Ok(asked) = serde_json::from_slice::<V>(raw) else {
        return refuse("invalid_client_metadata");
    };
    let redirects: Vec<&str> = asked["redirect_uris"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .filter(|uri| target(uri).is_some())
        .collect();
    if redirects.is_empty() || redirects.iter().map(|uri| uri.len()).sum::<usize>() > 2000 {
        return refuse("invalid_redirect_uri");
    }
    let name: String = asked["client_name"]
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .take(60)
        .collect();
    let id = URL_SAFE_NO_PAD.encode(json!([name, redirects]).to_string());
    let reply = json!({"client_id":id,"client_name":name,"redirect_uris":redirects,
        "token_endpoint_auth_method":"none","response_types":["code"],
        "grant_types":["authorization_code","refresh_token"],"scope":SCOPE});
    (201, reply.to_string().into_bytes())
}

/// The host, port and path of an address that may receive a code: https, or
/// http on the person's own computer. Browsers must read the host the same way.
fn target(uri: &str) -> Option<(&str, &str, &str)> {
    if !uri.bytes().all(|b| b.is_ascii_graphic()) || uri.contains(['\\', '#', '@']) {
        return None;
    }
    let (secure, rest) = match uri.strip_prefix("https://") {
        Some(rest) => (true, rest),
        None => (false, uri.strip_prefix("http://")?),
    };
    let (authority, path) = rest.split_at(rest.find(['/', '?']).unwrap_or(rest.len()));
    let (host, port) = match authority.rfind(':') {
        Some(i) if !authority[i..].contains(']') => authority.split_at(i),
        _ => (authority, ""),
    };
    let plain = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-');
    let named = !host.is_empty() && host.bytes().all(plain);
    (local(host) || secure && named).then_some((host, port, path))
}
fn local(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}
/// Apps on a computer pick a free port each time.
fn same(registered: &str, asked: &str) -> bool {
    registered == asked
        || match (target(registered), target(asked)) {
            (Some((a, _, p)), Some((b, _, q))) => {
                asked.starts_with("http://")
                    && registered.starts_with("http://")
                    && a == b
                    && p == q
            }
            _ => false,
        }
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                char::from(b).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}
fn decode(s: &str) -> String {
    let mut bytes = s.bytes();
    let mut out = vec![];
    while let Some(b) = bytes.next() {
        out.push(match b {
            b'+' => b' ',
            b'%' => {
                let digits = [bytes.next(), bytes.next()].map(|b| char::from(b.unwrap_or(0)));
                match digits.map(|c| c.to_digit(16)) {
                    [Some(high), Some(low)] => (high * 16 + low) as u8,
                    _ => 0,
                }
            }
            _ => b,
        });
    }
    String::from_utf8_lossy(&out).into_owned()
}
fn form(raw: &[u8]) -> V {
    let raw = String::from_utf8_lossy(raw);
    raw.split('&')
        .filter_map(|pair| pair.split_once('='))
        .map(|(k, v)| (decode(k), json!(decode(v))))
        .collect::<serde_json::Map<_, _>>()
        .into()
}
fn is_ours(resource: &V, site: &str) -> bool {
    let resource = resource.as_str().unwrap_or("").trim_end_matches('/');
    resource.is_empty() || resource == format!("{site}/mcp")
}

/// Checks a request from the consent page. Without `allow` it only describes the
/// app; with it, it returns the address to go back to.
pub fn authorize(c: &Db, v: &V, user: &str, site: &str) -> Result<V> {
    let invalid = || Failure::from("연결 요청이 올바르지 않아요. AI 앱에서 다시 연결해 주세요.");
    let get = |k: &str| v[k].as_str().unwrap_or("");
    let id = get("client_id");
    let client = URL_SAFE_NO_PAD.decode(id).map_err(|_| invalid())?;
    let client: V = serde_json::from_slice(&client).map_err(|_| invalid())?;
    let redirect = get("redirect_uri");
    let known = client[1]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(V::as_str)
        .any(|uri| same(uri, redirect));
    let (host, _, _) = target(redirect).filter(|_| known).ok_or_else(invalid)?;
    let challenge = get("code_challenge");
    if get("response_type") != "code"
        || get("code_challenge_method") != "S256"
        || challenge.len() != 43
        || !is_ours(&v["resource"], site)
    {
        return Err(invalid());
    }
    let name: String = client[0].as_str().unwrap_or("").chars().take(60).collect();
    let Some(allow) = v["allow"].as_bool() else {
        return Ok(json!({"name":name,"host":host,"local":local(host),"user":user}));
    };
    let answer = if allow {
        if user.is_empty() {
            return Err(Failure(401, "로그인 후 다시 시도해 주세요.".into()));
        }
        if v["agreed"] != true {
            return Err("출판 권리와 이용 허락을 확인해 주세요.".into());
        }
        let code = random() + &random();
        c.execute(
            "INSERT INTO codes VALUES(?,?,?,?,?,?,?,unixepoch()+300)",
            params![
                digest(&code),
                user,
                digest(id),
                name,
                host,
                redirect,
                challenge
            ],
        )?;
        format!("code={code}")
    } else {
        "error=access_denied".into()
    };
    let mark = if redirect.contains('?') { '&' } else { '?' };
    let mut to = format!("{redirect}{mark}{answer}&iss={}", encode(site));
    if !get("state").is_empty() {
        to += &format!("&state={}", encode(get("state")));
    }
    Ok(json!({ "redirect": to }))
}

fn token(c: &mut Db, v: &V, site: &str) -> Result<Reply> {
    let get = |k: &str| v[k].as_str().unwrap_or("");
    let client = digest(get("client_id"));
    if !is_ours(&v["resource"], site) {
        return Ok(refuse("invalid_target"));
    }
    let access = random() + &random();
    let refresh = random() + &random();
    let t = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    match get("grant_type") {
        "authorization_code" => {
            let code = digest(get("code"));
            let found = t
                .query_row(
                    "SELECT user,name,host,redirect,challenge FROM codes
                    WHERE code=? AND client=? AND expires>unixepoch()",
                    [&code, &client],
                    |r| {
                        let row: [String; 5] =
                            [r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?];
                        Ok(row)
                    },
                )
                .optional()?;
            // A code works once, even when the rest of the request is wrong.
            t.execute("DELETE FROM codes WHERE code=?", [&code])?;
            let proof = URL_SAFE_NO_PAD.encode(Sha256::digest(get("code_verifier")));
            let found = found.filter(|[_, _, _, redirect, challenge]| {
                *redirect == get("redirect_uri") && *challenge == proof
            });
            let Some([user, name, host, _, _]) = found else {
                t.commit()?;
                return Ok(refuse("invalid_grant"));
            };
            t.execute(
                "INSERT INTO grants VALUES(?,?,?,?,?,?,unixepoch(),?,?,NULL,unixepoch()+?)",
                params![
                    random(),
                    user,
                    client,
                    name,
                    host,
                    TERMS,
                    digest(&access),
                    digest(&refresh),
                    HOUR
                ],
            )?;
        }
        "refresh_token" => {
            let old = digest(get("refresh_token"));
            let renewed = t.execute(
                "UPDATE grants SET access=?,refresh=?,previous=refresh,expires=unixepoch()+?
                WHERE refresh=? AND client=? AND expires>unixepoch()-?",
                params![digest(&access), digest(&refresh), HOUR, old, client, IDLE],
            )?;
            if renewed != 1 {
                // A replaced token that comes back later may be stolen. Within a
                // minute it is more likely the app asking twice.
                t.execute(
                    "DELETE FROM grants WHERE previous=? AND expires<unixepoch()+?-60",
                    params![old, HOUR],
                )?;
                t.commit()?;
                return Ok(refuse("invalid_grant"));
            }
        }
        _ => return Ok(refuse("unsupported_grant_type")),
    }
    t.commit()?;
    let reply = json!({"access_token":access,"token_type":"Bearer","expires_in":HOUR,
        "refresh_token":refresh,"scope":SCOPE});
    Ok((200, reply.to_string().into_bytes()))
}

/// The account behind an Authorization header.
pub fn user(c: &Db, authorization: &str) -> Result<Option<String>> {
    let Some((scheme, token)) = authorization.split_once(' ') else {
        return Ok(None);
    };
    if !scheme.eq_ignore_ascii_case("bearer") {
        return Ok(None);
    }
    Ok(c.query_row(
        "SELECT user FROM grants WHERE access=? AND expires>unixepoch()",
        [digest(token.trim())],
        |r| r.get(0),
    )
    .optional()?)
}
pub fn connections(c: &Db, user: &str) -> Result<V> {
    list(
        c,
        "SELECT json_object('id',id,'name',name,'host',host,'created',created)
        FROM grants WHERE user=? ORDER BY created DESC",
        [user],
    )
}
pub fn disconnect(c: &Db, v: &V, user: &str) -> Result<V> {
    c.execute(
        "DELETE FROM grants WHERE id=? AND user=?",
        [field(v, "id", 32)?, user],
    )?;
    Ok(json!(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn redirects() {
        let host = |uri| target(uri).map(|(host, _, _)| host);
        assert_eq!(
            host("https://claude.ai/api/mcp/auth_callback"),
            Some("claude.ai")
        );
        assert_eq!(host("http://localhost:3118/callback"), Some("localhost"));
        assert_eq!(host("http://[::1]:80/a"), Some("[::1]"));
        for uri in [
            "http://example.com/",
            "javascript:alert(1)",
            "https://claude.ai@example.com/",
            "https://example.com\\@claude.ai/",
            "https:///a",
            "https://claude.ai%2f.example.com/",
            "https://a.com/#b",
            "http://localhost.example.com/",
        ] {
            assert_eq!(host(uri), None, "{uri}");
        }
        assert!(same(
            "http://localhost/callback",
            "http://localhost:1/callback"
        ));
        assert!(!same(
            "http://localhost/callback",
            "http://localhost:1/other"
        ));
        assert!(!same(
            "http://localhost/callback",
            "http://127.0.0.1/callback"
        ));
        assert!(!same("https://a.com/callback", "https://a.com:1/callback"));
    }
    #[test]
    fn forms() {
        let v = form("a=%EA%B0%80+b&c=%2F%zz&d".as_bytes());
        assert_eq!(v, json!({"a":"가 b","c":"/\0"}));
        assert_eq!(encode("가 /~"), "%EA%B0%80%20%2F~");
    }
}
