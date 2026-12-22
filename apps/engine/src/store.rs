use serde::{de::DeserializeOwned, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};

/// Files under one private folder, named by engine-made or checked paths.
#[derive(Clone)]
pub struct Store(PathBuf);

impl Store {
    pub fn open(dir: &Path) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
        }
        Ok(Self(dir.into()))
    }
    pub fn has(&self, name: &str) -> bool {
        self.0.join(name).exists()
    }
    pub fn read(&self, name: &str) -> Option<Vec<u8>> {
        fs::read(self.0.join(name)).ok()
    }
    /// Time since the last write.
    pub fn age(&self, name: &str) -> Option<Duration> {
        let written = fs::metadata(self.0.join(name)).ok()?.modified().ok()?;
        written.elapsed().ok()
    }
    pub fn load<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        serde_json::from_slice(&self.read(name)?).ok()
    }
    /// Replaces the file in one step, so a crash can't leave half of it.
    pub fn write(&self, name: &str, data: &[u8]) {
        static SERIAL: AtomicU64 = AtomicU64::new(0);
        let path = self.0.join(name);
        let serial = SERIAL.fetch_add(1, Ordering::Relaxed);
        let part = self.0.join(format!("{serial}.part"));
        let result = fs::create_dir_all(path.parent().unwrap_or(&self.0))
            .and_then(|()| fs::write(&part, data))
            .and_then(|()| fs::rename(&part, &path));
        if let Err(e) = result {
            eprintln!("store {name}: {e}");
            let _ = fs::remove_file(part);
        }
    }
    pub fn save<T: Serialize>(&self, name: &str, value: &T) {
        match serde_json::to_vec(value) {
            Ok(data) => self.write(name, &data),
            Err(e) => eprintln!("store {name}: {e}"),
        }
    }
    pub fn remove(&self, name: &str) {
        let path = self.0.join(name);
        let _ = if path.is_dir() {
            fs::remove_dir_all(path)
        } else {
            fs::remove_file(path)
        };
    }
    /// Keeps the `limit` most recently written entries of a folder.
    pub fn prune(&self, folder: &str, limit: usize) {
        let Ok(entries) = fs::read_dir(self.0.join(folder)) else {
            return;
        };
        let mut entries: Vec<_> = entries
            .flatten()
            .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.file_name())))
            .collect();
        entries.sort_by_key(|entry| std::cmp::Reverse(entry.0));
        for (_, name) in entries.iter().skip(limit) {
            self.remove(&format!("{folder}/{}", name.to_string_lossy()));
        }
    }
}
