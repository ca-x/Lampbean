//! Common contract for built-in reader plugins.
//!
//! Give each plugin a stable ID, a [`Capability`] and a [`Scope`]. The host
//! combines [`BUILT_INS`] with registered remote providers for `GET /api/v1/plugins`.
//! Implement [`Plugin::available`] for role or deployment restrictions and
//! check it in both the catalog and the operation that performs the work.
//!
//! A remote provider implements `rd_remote::RemoteData` and registers its
//! configuration fields and factory with the remote catalog. A delivery target
//! implements `DeviceSender` in `rd-api/src/device_send`, which supplies the
//! owner-checked book, encrypted configuration and confirmation revision.
//! Account-scoped operations can use [`Activation::require`] to reject a stale
//! configuration. Device-local settings such as installed dictionaries stay
//! with the device and account that created them.

use serde::Serialize;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    Dictionary,
    ReadingAssistant,
    ReadingPlan,
    RemoteStorage,
    RemoteSearch,
    DeviceSend,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    DeviceAccount,
    LibraryAccount,
}

#[derive(Clone, Copy, Serialize)]
pub struct Descriptor<'a> {
    pub id: &'a str,
    pub capability: Capability,
    pub scope: Scope,
}

#[derive(Clone, Copy)]
pub struct Access {
    pub local: bool,
    pub administrator: bool,
}

/// Describes a plugin and the audience permitted to configure or invoke it.
/// The host must check access when serving UI metadata and before dispatching work.
pub trait Plugin {
    fn descriptor(&self) -> Descriptor<'_>;

    fn available(&self, _access: Access) -> bool {
        true
    }
}

#[derive(Clone, Copy)]
pub enum BuiltIn {
    Dictionary,
    ReadingAssistant,
    ReadingPlan,
    Kindle,
    Boox,
    ZLibrary,
}

pub const BUILT_INS: &[BuiltIn] = &[
    BuiltIn::Dictionary,
    BuiltIn::ReadingAssistant,
    BuiltIn::ReadingPlan,
    BuiltIn::Kindle,
    BuiltIn::Boox,
    BuiltIn::ZLibrary,
];

impl Plugin for BuiltIn {
    fn descriptor(&self) -> Descriptor<'_> {
        use Capability::*;
        use Scope::*;
        let (id, capability, scope) = match self {
            Self::Dictionary => ("dictionary", Dictionary, DeviceAccount),
            Self::ReadingAssistant => ("reading-assistant", ReadingAssistant, LibraryAccount),
            Self::ReadingPlan => ("reading-plan", ReadingPlan, LibraryAccount),
            Self::Kindle => ("kindle", DeviceSend, LibraryAccount),
            Self::Boox => ("boox", DeviceSend, LibraryAccount),
            Self::ZLibrary => ("zlibrary", RemoteSearch, LibraryAccount),
        };
        Descriptor {
            id,
            capability,
            scope,
        }
    }

    fn available(&self, access: Access) -> bool {
        !matches!(self, Self::Boox) || access.local || access.administrator
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActivationError {
    Disabled,
    Stale,
}

/// Account plugins retain their own storage and use the same optimistic
/// concurrency rule for operations based on a previously displayed setting.
#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct Activation {
    pub enabled: bool,
    pub revision: i64,
}

impl Activation {
    pub fn require(self, expected: i64) -> Result<(), ActivationError> {
        if !self.enabled {
            return Err(ActivationError::Disabled);
        }
        if self.revision != expected {
            return Err(ActivationError::Stale);
        }
        Ok(())
    }
}
