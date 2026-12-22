use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const FINISHED: u8 = 2;

/// Chapter, how far into it from 0 to 1, and 1 for read a while, 2 for finished.
pub type Position = (u32, f64, u8);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Item {
    pub saved: bool,
    pub pos: Option<Position>,
    pub time: u64,
    /// When this was changed here, until the server has it.
    pub unsent: Option<u64>,
}
impl Item {
    fn empty(&self) -> bool {
        !self.saved && self.pos.is_none()
    }
    pub fn request(&self, id: &str) -> Value {
        let pos = self.pos.map(|(part, offset, state)| match state {
            0 => json!([part, offset]),
            _ => json!([part, offset, state]),
        });
        json!({"id":id,"saved":self.saved,"pos":pos})
    }
}

/// What one reader saved, opened and follows. The nameless one is the guest.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Shelf {
    pub name: String,
    #[serde(default)]
    pub contact: String,
    pub items: BTreeMap<String, Item>,
    pub following: Vec<String>,
    /// A book read since the weekly activity was last reported.
    #[serde(default)]
    pub active: Option<String>,
}

fn position(value: &Value) -> Option<Position> {
    // The server keeps positions as text.
    let value: Value = serde_json::from_str(value.as_str()?).ok()?;
    Some((
        value[0].as_u64()? as u32,
        value[1].as_f64()?,
        value[2].as_u64().unwrap_or(0) as u8,
    ))
}

impl Shelf {
    pub fn file(name: &str) -> String {
        format!("shelves/{name}.json")
    }

    pub fn change(&mut self, id: &str, now: u64, change: impl FnOnce(&mut Item)) {
        let item = self.items.entry(id.into()).or_default();
        change(item);
        if !self.name.is_empty() {
            item.unsent = Some(now);
        } else if item.empty() {
            self.items.remove(id);
        }
    }

    pub fn visible(&self) -> impl Iterator<Item = (&String, &Item)> {
        self.items.iter().filter(|(_, item)| !item.empty())
    }

    /// Takes over the server's `/api/me`, except for what it hasn't seen yet.
    pub fn merge(&mut self, me: &Value) {
        self.contact = me["contact"].as_str().unwrap_or_default().into();
        self.following = me["following"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|id| Some(id.as_str()?.to_owned()))
            .collect();
        let mut merged = BTreeMap::new();
        for entry in me["shelf"].as_array().into_iter().flatten() {
            let Some(id) = entry["id"].as_str() else {
                continue;
            };
            merged.insert(
                id.to_owned(),
                Item {
                    saved: entry["saved"] == 1 || entry["saved"] == true,
                    pos: position(&entry["pos"]),
                    time: entry["time"].as_u64().unwrap_or(0),
                    unsent: None,
                },
            );
        }
        for (id, mut mine) in std::mem::take(&mut self.items) {
            let Some(changed) = mine.unsent else {
                continue;
            };
            // Another device may have read further since this one went offline.
            if let Some(theirs) = merged.get(&id).filter(|theirs| theirs.time > changed) {
                mine.pos = theirs.pos;
                mine.time = theirs.time;
            }
            merged.insert(id, mine);
        }
        self.items = merged;
    }

    /// Marks `sent` as known to the server, unless it changed in the meantime.
    pub fn sent(&mut self, id: &str, sent: &Item) {
        if self.items.get(id).is_some_and(|item| item == sent) {
            if sent.empty() {
                self.items.remove(id);
            } else if let Some(item) = self.items.get_mut(id) {
                item.unsent = None;
            }
        }
    }
}
