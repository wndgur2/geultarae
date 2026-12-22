use super::*;
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    LazyLock, Mutex,
};
type Buckets = HashMap<(String, &'static str), (i64, u32)>;
static COUNTERS: LazyLock<Mutex<Buckets>> = LazyLock::new(Default::default);
static CONVERSIONS: AtomicUsize = AtomicUsize::new(0);
pub struct Slot;
impl Drop for Slot {
    fn drop(&mut self) {
        CONVERSIONS.fetch_sub(1, Ordering::SeqCst);
    }
}
pub fn slot() -> Result<Slot> {
    CONVERSIONS
        .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |n| {
            (n < 2).then_some(n + 1)
        })
        .map_err(|_| {
            Failure(
                503,
                "다른 원고를 편집 중입니다. 잠시 후 다시 시도해 주세요.".into(),
            )
        })?;
    Ok(Slot)
}
fn address(r: &Request) -> String {
    if env::var_os("YB_SECURE").is_some() {
        header(r, "X-Real-IP").parse::<std::net::IpAddr>().ok()
    } else {
        None
    }
    .or_else(|| r.remote_addr().map(|s| s.ip()))
    .map(|ip| ip.to_string())
    .unwrap_or_default()
}
pub fn check(r: &Request, key: &str) -> Result<()> {
    count(address(r), key)
}
/// Whether this reader has not opened the book in the last day. Readers are only
/// remembered here in memory, as hashes that mean nothing after a restart.
pub fn first_view(r: &Request, user: &str, book: &str) -> bool {
    static KEY: LazyLock<String> = LazyLock::new(random);
    static SEEN: LazyLock<Mutex<HashMap<String, i64>>> = LazyLock::new(Default::default);
    let who = if user.is_empty() {
        address(r)
    } else {
        format!("@{user}")
    };
    let reader = digest(&format!("{} {who} {book}", *KEY));
    let mut seen = SEEN.lock().unwrap();
    let time = now();
    seen.retain(|_, end| *end > time);
    if seen.contains_key(&reader) {
        return false;
    }
    seen.insert(reader, time + 86400);
    true
}
/// Counts by address, or by account when many people share an address.
pub fn count(who: String, key: &str) -> Result<()> {
    let (group, limit, seconds) = match key {
        "signup" => ("signup", 10, 3600),
        "login" | "recover" | "delete-account" => ("auth", 20, 300),
        "import" | "publish" | "edit" | "profile" => ("press", 45, 600),
        "report" => ("report", 12, 600),
        // AI services call from a few shared addresses.
        "mcp" => ("mcp", 1200, 60),
        "oauth" => ("oauth", 600, 60),
        _ => ("other", 600, 60),
    };
    let mut m = COUNTERS.lock().unwrap();
    let time = now();
    if m.len() > 4096 {
        m.retain(|_, (end, _)| *end > time)
    }
    let entry = m.entry((who, group)).or_insert((time + seconds, 0));
    if entry.0 <= time {
        *entry = (time + seconds, 0)
    }
    if entry.1 >= limit {
        return Err(Failure(
            429,
            format!("요청이 많아요. {}초 후 다시 시도하세요.", entry.0 - time),
        ));
    }
    entry.1 += 1;
    Ok(())
}
