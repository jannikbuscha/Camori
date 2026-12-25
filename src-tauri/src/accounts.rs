//! Connected account metadata (`accounts.json` in the app data directory).

use std::path::PathBuf;
use std::sync::Mutex;

use crate::error::{BackendError, ErrorCode, Result};
use crate::models::Account;
use crate::storage;

const ACCOUNTS_FILE: &str = "accounts.json";

pub struct AccountStore {
    file: PathBuf,
    /// Serializes read-modify-write cycles.
    lock: Mutex<()>,
}

impl AccountStore {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            file: data_dir.join(ACCOUNTS_FILE),
            lock: Mutex::new(()),
        }
    }

    pub fn list(&self) -> Result<Vec<Account>> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        storage::read_json(&self.file)
    }

    pub fn get(&self, account_id: &str) -> Result<Account> {
        self.list()?
            .into_iter()
            .find(|a| a.id == account_id)
            .ok_or_else(|| {
                BackendError::new(ErrorCode::NotFound, "Das Konto wurde nicht gefunden.")
            })
    }

    /// Adds the account or replaces the stored one with the same id (keeping its position).
    pub fn upsert(&self, account: Account) -> Result<()> {
        self.update(
            |accounts| match accounts.iter_mut().find(|a| a.id == account.id) {
                Some(existing) => *existing = account,
                None => accounts.push(account),
            },
        )
    }

    pub fn remove(&self, account_id: &str) -> Result<()> {
        self.update(|accounts| accounts.retain(|a| a.id != account_id))
    }

    fn update(&self, change: impl FnOnce(&mut Vec<Account>)) -> Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut accounts: Vec<Account> = storage::read_json(&self.file)?;
        change(&mut accounts);
        storage::write_json(&self.file, &accounts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Provider;

    #[test]
    fn upserts_and_removes() {
        let dir = std::env::temp_dir().join(format!("camori-accounts-{}", std::process::id()));
        let store = AccountStore::new(dir.clone());
        assert!(store.list().unwrap().is_empty());

        store
            .upsert(Account::new(Provider::Google, "a@example.com", None))
            .unwrap();
        store
            .upsert(Account::new(Provider::Outlook, "b@example.com", None))
            .unwrap();
        store
            .upsert(Account::new(
                Provider::Google,
                "A@example.com",
                Some("Anna".into()),
            ))
            .unwrap();
        let accounts = store.list().unwrap();
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0].display_name.as_deref(), Some("Anna"));
        assert_eq!(
            store.get("outlook:b@example.com").unwrap().email,
            "b@example.com"
        );

        store.remove("google:a@example.com").unwrap();
        assert_eq!(store.list().unwrap().len(), 1);
        assert_eq!(
            store.get("google:a@example.com").unwrap_err().code,
            ErrorCode::NotFound
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
