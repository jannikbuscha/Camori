//! Small JSON files in the app directories.

use std::fs;
use std::io::Write;
use std::path::Path;

use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::error::{BackendError, Result};

/// Reads a JSON file; a missing file yields `T::default()`.
pub fn read_json<T: DeserializeOwned + Default>(path: &Path) -> Result<T> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| BackendError::storage(&format!("{} ist beschädigt", file_name(path)), e)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(BackendError::storage(
            &format!("{} konnte nicht gelesen werden", file_name(path)),
            e,
        )),
    }
}

/// Atomically replaces a JSON file. The file is only readable by the current user (unix).
pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    let fail = |e: &dyn std::fmt::Display| {
        BackendError::storage(
            &format!("{} konnte nicht gespeichert werden", file_name(path)),
            e,
        )
    };
    let json = serde_json::to_vec_pretty(value).map_err(|e| fail(&e))?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| fail(&e))?;
    }
    let tmp = path.with_extension("json.tmp");
    // A leftover temp file would keep its old permissions, so start fresh.
    let _ = fs::remove_file(&tmp);
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&tmp).map_err(|e| fail(&e))?;
    file.write_all(&json)
        .and_then(|()| file.sync_all())
        .map_err(|e| fail(&e))?;
    drop(file);
    fs::rename(&tmp, path).map_err(|e| fail(&e))
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn round_trips_and_defaults() {
        let dir = std::env::temp_dir().join(format!("camori-storage-{}", std::process::id()));
        let path = dir.join("nested").join("data.json");
        let empty: BTreeMap<String, String> = read_json(&path).unwrap();
        assert!(empty.is_empty());

        let data = BTreeMap::from([("a".to_string(), "b".to_string())]);
        write_json(&path, &data).unwrap();
        assert_eq!(read_json::<BTreeMap<String, String>>(&path).unwrap(), data);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }

        fs::write(&path, "not json").unwrap();
        let err = read_json::<BTreeMap<String, String>>(&path).unwrap_err();
        assert_eq!(err.code, crate::error::ErrorCode::Storage);
        fs::remove_dir_all(dir).unwrap();
    }
}
