//! Trusted built-in registrations. Config fields come from the compiled OpenDAL
//! configurator, narrowed to the options that a bookshelf owner may supply.
use std::{
    collections::{BTreeMap, btree_map::Entry},
    sync::{Arc, LazyLock, RwLock},
};

use opendal::{Configurator, Operator, OperatorRegistry, services};
use reqsign_aws_v4::StaticCredentialProvider;
use reqsign_core::ProvideCredentialChain;
use serde::Serialize;
use serde_json::Value;

use crate::{Error, OpenDalRemote, Options, RemoteData};

/// A provider offered by this build and its owner-editable configuration.
#[derive(Clone, Debug, Serialize)]
pub struct Provider {
    pub id: String,
    pub label: String,
    pub fields: Vec<Field>,
}

impl rd_plugins::Plugin for Provider {
    fn descriptor(&self) -> rd_plugins::Descriptor<'_> {
        rd_plugins::Descriptor {
            id: &self.id,
            capability: rd_plugins::Capability::RemoteStorage,
            scope: rd_plugins::Scope::LibraryAccount,
        }
    }
}

/// An OpenDAL configuration option that this plugin accepts from its owner.
#[derive(Clone, Debug, Serialize)]
pub struct Field {
    pub key: String,
    pub label: String,
    pub kind: String,
    pub required: bool,
    pub secret: bool,
}

type Factory = dyn Fn(Options, bool) -> Result<Arc<dyn RemoteData>, Error> + Send + Sync;
pub(crate) struct Registration {
    pub(crate) provider: Provider,
    pub(crate) create: Box<Factory>,
}

impl Registration {
    fn new<R: RemoteData + 'static>(
        provider: Provider,
        create: impl Fn(Options, bool) -> Result<R, Error> + Send + Sync + 'static,
    ) -> Self {
        Self {
            provider,
            create: Box::new(move |options, private| Ok(Arc::new(create(options, private)?))),
        }
    }
}

fn configure<C: Configurator>(options: Options) -> Result<Operator, Error> {
    let config = C::from_iter(options).map_err(|_| Error::Configuration)?;
    Operator::from_config(config).map_err(|_| Error::Configuration)
}

// Replace the entire AWS credential chain. Disabling profiles and IMDS alone
// leaves additional providers (including container credentials) in that chain.
fn configure_s3(options: Options) -> Result<Operator, Error> {
    let mut config = services::S3Config::from_iter(options).map_err(|_| Error::Configuration)?;
    config.disable_config_load = true;
    config.disable_ec2_metadata = true;
    let region = config.region.get_or_insert_with(|| "us-east-1".into());
    // A bucket or region can become part of the request authority. The endpoint
    // field is the explicit way to select a different storage service.
    if !region
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        || matches!(config.bucket.as_str(), "" | "." | "..")
        || !config
            .bucket
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'_'))
    {
        return Err(Error::Configuration);
    }
    let mut chain = ProvideCredentialChain::new();
    match (&config.access_key_id, &config.secret_access_key) {
        (Some(id), Some(key)) if !config.skip_signature => {
            let mut credential = StaticCredentialProvider::new(id, key);
            if let Some(token) = &config.session_token {
                credential = credential.with_session_token(token);
            }
            chain = chain.push(credential);
        }
        (None, None) if config.skip_signature && config.session_token.is_none() => {}
        _ => return Err(Error::S3Credentials),
    }
    let builder = config.into_builder().credential_provider_chain(chain);
    Operator::new(builder).map_err(|_| Error::Configuration)
}

fn secret_key(key: &str) -> bool {
    matches!(
        key,
        "password"
            | "token"
            | "access_token"
            | "refresh_token"
            | "client_secret"
            | "secret_access_key"
            | "session_token"
            | "application_key"
    )
}

fn field_label(key: &str) -> String {
    match key {
        "skip_signature" => "Anonymous access".into(),
        "enable_virtual_host_style" => "Virtual-hosted-style URLs".into(),
        "root" => "Root folder".into(),
        _ => {
            let mut label = key.replace('_', " ");
            label[..1].make_ascii_uppercase();
            label
        }
    }
}

fn builtin<C: Configurator + Default>(
    id: &str,
    label: &str,
    download: &'static str,
    required: &[&str],
    optional: &[&str],
) -> Registration {
    // A Configurator is a serde structure. OpenDAL's OperatorRegistry exposes
    // scheme names, while serializing the typed defaults exposes its exact keys.
    let config = serde_json::to_value(C::default()).expect("OpenDAL defaults must serialize");
    let fields = required
        .iter()
        .chain(optional)
        .chain([&"root"])
        .map(|&key| {
            let default = config
                .get(key)
                .expect("registered field must exist in OpenDAL configurator");
            let secret = secret_key(key);
            let kind = match (key, default) {
                (_, Value::Bool(_)) => "boolean",
                ("endpoint", _) => "url",
                _ if secret => "password",
                _ => "text",
            };
            Field {
                key: key.into(),
                label: field_label(key),
                kind: kind.into(),
                required: required.contains(&key),
                secret,
            }
        })
        .collect();
    let provider = Provider {
        id: id.into(),
        label: label.into(),
        fields,
    };
    let build = if id == services::S3_SCHEME {
        configure_s3
    } else {
        configure::<C>
    };
    Registration::new(provider, move |mut options, private| {
        let root = options.remove("root").unwrap_or_default();
        let authenticated = options.keys().any(|key| secret_key(key));
        OpenDalRemote::with_credentials(build(options)?, download, &root, private, authenticated)
    })
}

type Registry = BTreeMap<String, Arc<Registration>>;
pub(crate) static REGISTRY: LazyLock<RwLock<Registry>> = LazyLock::new(|| {
    use services::*;
    opendal::init_default_registry();
    let registered = OperatorRegistry::get().schemes();
    let s3 = builtin::<S3Config>(
        S3_SCHEME,
        "S3-compatible storage",
        "GetObject",
        &["bucket"],
        &[
            "endpoint",
            "region",
            "access_key_id",
            "secret_access_key",
            "session_token",
            "skip_signature",
            "enable_virtual_host_style",
        ],
    );
    let mut plugins = vec![
        s3,
        builtin::<WebdavConfig>(
            WEBDAV_SCHEME,
            "WebDAV",
            "Get",
            &["endpoint"],
            &["username", "password", "token"],
        ),
        builtin::<OnedriveConfig>(
            ONEDRIVE_SCHEME,
            "Microsoft OneDrive",
            "DownloadContent",
            &["access_token"],
            &[],
        ),
        builtin::<GdriveConfig>(
            GDRIVE_SCHEME,
            "Google Drive",
            "DownloadFile",
            &["access_token"],
            &[],
        ),
        builtin::<DropboxConfig>(
            DROPBOX_SCHEME,
            "Dropbox",
            "DownloadFile",
            &["access_token"],
            &[],
        ),
        builtin::<GithubConfig>(
            GITHUB_SCHEME,
            "GitHub repository",
            "GetRepositoryContent",
            &["owner", "repo"],
            &["token"],
        ),
        builtin::<B2Config>(
            B2_SCHEME,
            "Backblaze B2",
            "DownloadFileByName",
            &[
                "bucket",
                "bucket_id",
                "application_key_id",
                "application_key",
            ],
            &[],
        ),
        builtin::<KoofrConfig>(
            KOOFR_SCHEME,
            "Koofr",
            "FilesGet",
            &["endpoint", "email", "password"],
            &[],
        ),
        builtin::<SeafileConfig>(
            SEAFILE_SCHEME,
            "Seafile",
            "DownloadFile",
            &["endpoint", "repo_name", "username", "password"],
            &[],
        ),
        builtin::<SwiftConfig>(
            SWIFT_SCHEME,
            "OpenStack Swift",
            "GetObject",
            &["endpoint", "container"],
            &["token"],
        ),
        builtin::<UpyunConfig>(
            UPYUN_SCHEME,
            "Upyun",
            "DownloadFile",
            &["bucket", "operator", "password"],
            &[],
        ),
        builtin::<YandexDiskConfig>(
            YANDEX_DISK_SCHEME,
            "Yandex Disk",
            "Download",
            &["access_token"],
            &[],
        ),
        builtin::<LakefsConfig>(
            LAKEFS_SCHEME,
            "lakeFS",
            "GetObject",
            &["endpoint", "repository", "username", "password"],
            &["branch"],
        ),
        builtin::<VercelBlobConfig>(
            VERCEL_BLOB_SCHEME,
            "Vercel Blob",
            "DownloadBlob",
            &["token"],
            &[],
        ),
    ];
    plugins.retain(|p| registered.contains(&p.provider.id));
    plugins.push(Registration::new(
        crate::opds::provider(),
        crate::opds::Catalog::new,
    ));
    RwLock::new(
        plugins
            .into_iter()
            .map(|p| (p.provider.id.clone(), Arc::new(p)))
            .collect(),
    )
});

/// Register a trusted native provider at startup. Its schema and factory participate
/// in the same catalog, option validation, Rutis activation and per-owner settings
/// as the built-ins. The factory receives the accepted owner configuration and
/// private-network policy and must enforce that policy on its own I/O.
///
/// Returns an error for an empty ID or a previously registered provider.
pub fn register_provider<R: RemoteData + 'static>(
    provider: Provider,
    create: impl Fn(Options, bool) -> Result<R, Error> + Send + Sync + 'static,
) -> Result<(), Error> {
    if provider.id.is_empty() {
        return Err(Error::Configuration);
    }
    let mut registry = REGISTRY.write().expect("provider registry lock poisoned");
    match registry.entry(provider.id.clone()) {
        Entry::Occupied(_) => Err(Error::Configuration),
        Entry::Vacant(entry) => {
            entry.insert(Arc::new(Registration::new(provider, create)));
            Ok(())
        }
    }
}

/// Lists registered providers in display order, including trusted host extensions.
pub fn providers() -> Vec<Provider> {
    let mut catalog: Vec<_> = REGISTRY
        .read()
        .expect("provider registry lock poisoned")
        .values()
        .map(|p| p.provider.clone())
        .collect();
    catalog.sort_by(|a, b| a.label.cmp(&b.label));
    catalog
}
