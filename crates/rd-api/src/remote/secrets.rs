//! A database backup alone must not expose storage credentials.
use rd_store::ApiError;
use ring::{
    aead,
    rand::{SecureRandom, SystemRandom},
};
use serde::{Serialize, de::DeserializeOwned};
use std::{
    fs,
    io::{self, Write},
    path::Path,
};
use tempfile::NamedTempFile;

pub(super) struct Key(aead::LessSafeKey);

impl Key {
    pub(super) fn load(root: &Path) -> io::Result<Self> {
        let path = root.join("remote-storage.key");
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let mut bytes = [0; 32];
                SystemRandom::new()
                    .fill(&mut bytes)
                    .map_err(|_| io::Error::other("could not generate storage key"))?;
                // NamedTempFile is owner-only on Unix. Publish a complete key even if two servers start together.
                let mut tmp = NamedTempFile::new_in(root)?;
                tmp.write_all(&bytes)?;
                tmp.as_file().sync_all()?;
                match tmp.persist_noclobber(&path) {
                    Ok(_) => {
                        #[cfg(unix)]
                        fs::File::open(root)?.sync_all()?;
                        bytes.to_vec()
                    }
                    Err(err) if err.error.kind() == io::ErrorKind::AlreadyExists => fs::read(path)?,
                    Err(err) => return Err(err.error),
                }
            }
            Err(err) => return Err(err),
        };
        aead::UnboundKey::new(&aead::AES_256_GCM, &bytes)
            .map(aead::LessSafeKey::new)
            .map(Self)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid remote-storage.key"))
    }

    pub(super) fn seal(&self, context: &[u8], value: &impl Serialize) -> Result<Vec<u8>, ApiError> {
        let mut nonce = [0; aead::NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(ApiError::internal)?;
        let mut bytes = serde_json::to_vec(value).map_err(ApiError::internal)?;
        self.0
            .seal_in_place_append_tag(
                aead::Nonce::assume_unique_for_key(nonce),
                aead::Aad::from(context),
                &mut bytes,
            )
            .map_err(ApiError::internal)?;
        let mut blob = nonce.to_vec();
        blob.extend_from_slice(&bytes);
        Ok(blob)
    }

    pub(super) fn unseal<T: DeserializeOwned>(
        &self,
        context: &[u8],
        bytes: &[u8],
    ) -> Result<T, ApiError> {
        let (nonce, ciphertext) = bytes
            .split_at_checked(aead::NONCE_LEN)
            .ok_or_else(|| ApiError::internal("invalid credentials"))?;
        let mut ciphertext = ciphertext.to_owned();
        let nonce = aead::Nonce::try_assume_unique_for_key(nonce).map_err(ApiError::internal)?;
        let plain = self
            .0
            .open_in_place(nonce, aead::Aad::from(context), &mut ciphertext)
            .map_err(ApiError::internal)?;
        serde_json::from_slice(plain).map_err(ApiError::internal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fresh_keys_are_atomic_and_sealed_options_are_bound_to_their_source() {
        let root = tempfile::tempdir().unwrap();
        let (first, second) = std::thread::scope(|scope| {
            let a = scope.spawn(|| Key::load(root.path()).unwrap());
            let b = scope.spawn(|| Key::load(root.path()).unwrap());
            (a.join().unwrap(), b.join().unwrap())
        });
        let bytes = first.seal(b"owner-a/source-a", &"credential").unwrap();
        assert_ne!(
            bytes,
            first.seal(b"owner-a/source-a", &"credential").unwrap()
        );
        assert_eq!(
            second
                .unseal::<String>(b"owner-a/source-a", &bytes)
                .unwrap(),
            "credential"
        );
        assert!(
            second
                .unseal::<String>(b"owner-b/source-a", &bytes)
                .is_err()
        );
        assert!(
            second
                .unseal::<String>(b"owner-a/source-b", &bytes)
                .is_err()
        );
    }
}
