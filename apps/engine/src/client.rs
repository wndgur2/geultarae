use crate::{store::Store, EngineError};
use serde_json::{json, Value};
use std::time::Duration;

const MAX_BODY: u64 = 40_000_000;
type Result<T> = std::result::Result<T, EngineError>;

/// Requests to the web service, signed in with the stored session.
pub struct Client {
    pub site: String,
    agent: ureq::Agent,
    store: Store,
}

impl Client {
    pub fn new(site: &str, store: Store) -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .timeout_connect(Some(Duration::from_secs(8)))
            .timeout_recv_response(Some(Duration::from_secs(20)))
            .timeout_recv_body(Some(Duration::from_secs(60)))
            .build()
            .into();
        Self {
            site: site.into(),
            agent,
            store,
        }
    }

    pub fn get(&self, path: &str) -> Result<Vec<u8>> {
        let answer = self
            .agent
            .get(format!("{}{path}", self.site))
            .header("Cookie", self.cookie())
            .call();
        self.read(answer, path.starts_with("/api/") || path.ends_with(".json"))
    }

    pub fn json(&self, path: &str) -> Result<Value> {
        serde_json::from_slice(&self.get(path)?).map_err(|_| EngineError::Offline)
    }

    /// `account` must be who the server thinks is signed in, or it refuses.
    pub fn post(&self, key: &str, account: &str, body: &Value) -> Result<Value> {
        let answer = self
            .agent
            .post(format!("{}/api/{key}", self.site))
            .header("Cookie", self.cookie())
            .header("X-Yeobaek", "1")
            .header("X-Account", account)
            .send(body.to_string().as_bytes());
        serde_json::from_slice(&self.read(answer, true)?).map_err(|_| EngineError::Offline)
    }

    /// Sends a manuscript in the given format to `/api/import`.
    pub fn upload(&self, account: &str, format: &str, data: &[u8]) -> Result<Value> {
        let answer = self
            .agent
            .post(format!("{}/api/import", self.site))
            .config()
            // The server may take fifteen seconds to read a PDF.
            .timeout_recv_response(Some(Duration::from_secs(60)))
            .build()
            .header("Cookie", self.cookie())
            .header("X-Yeobaek", "1")
            .header("X-Account", account)
            .header("X-Format", format)
            .send(data);
        serde_json::from_slice(&self.read(answer, true)?).map_err(|_| EngineError::Offline)
    }

    fn cookie(&self) -> String {
        self.store
            .read("session")
            .and_then(|token| String::from_utf8(token).ok())
            .map(|token| format!("yb={token}"))
            .unwrap_or_default()
    }

    fn read(
        &self,
        answer: std::result::Result<ureq::http::Response<ureq::Body>, ureq::Error>,
        json: bool,
    ) -> Result<Vec<u8>> {
        let offline = |_| EngineError::Offline;
        let mut answer = answer.map_err(offline)?;
        let status = answer.status().as_u16();
        let token = answer.headers().get("set-cookie").and_then(|cookie| {
            let cookie = cookie.to_str().ok()?.split(';').next()?;
            Some(cookie.strip_prefix("yb=")?.to_owned())
        });
        let body = answer
            .body_mut()
            .with_config()
            .limit(MAX_BODY)
            .read_to_vec()
            .map_err(offline)?;
        // The service explains every failure in JSON. Anything else is a proxy
        // without its server or a Wi-Fi login page.
        let value = if json || status != 200 {
            serde_json::from_slice::<Value>(&body).map_err(|_| EngineError::Offline)?
        } else {
            json!(null)
        };
        if status != 200 {
            return Err(EngineError::Refused {
                status,
                reason: value["error"].as_str().unwrap_or_default().into(),
            });
        }
        match token {
            Some(token) if token.is_empty() => self.store.remove("session"),
            Some(token) => self.store.write("session", token.as_bytes()),
            None => {}
        }
        Ok(body)
    }
}
