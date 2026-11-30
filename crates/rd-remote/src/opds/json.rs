//! OPDS 2.0 catalogs use Readium Web Publication Manifest metadata and links.
use std::collections::BTreeMap;

use serde::Deserialize;
use url::Url;

use super::{Error, Scan, acquisition, resolve_href};

#[derive(Deserialize)]
#[serde(untagged)]
enum Title {
    Text(String),
    Localized(BTreeMap<String, String>),
}

impl Title {
    fn display(&self) -> Option<&str> {
        match self {
            Self::Text(text) => Some(text.as_str()),
            Self::Localized(map) => map
                .values()
                .find(|s| !s.trim().is_empty())
                .map(String::as_str),
        }
    }
}

#[derive(Deserialize)]
struct Metadata {
    title: Title,
    identifier: Option<String>,
    modified: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Relations {
    One(String),
    Many(Vec<String>),
}

#[derive(Deserialize)]
struct Link {
    href: String,
    #[serde(rename = "type", default)]
    mime: String,
    rel: Option<Relations>,
    #[serde(alias = "size")]
    length: Option<u64>,
    properties: Option<LinkProperties>,
    #[serde(default)]
    templated: bool,
}

#[derive(Deserialize)]
struct LinkProperties {
    #[serde(rename = "indirectAcquisition")]
    indirect: Option<serde::de::IgnoredAny>,
}

impl Link {
    fn has_rel(&self, value: &str) -> bool {
        match &self.rel {
            Some(Relations::One(rel)) => rel == value,
            Some(Relations::Many(rels)) => rels.iter().any(|r| r == value),
            None => false,
        }
    }

    fn media(&self) -> &str {
        self.mime.split(';').next().unwrap_or_default().trim()
    }

    fn is_feed(&self) -> bool {
        self.media().eq_ignore_ascii_case("application/opds+json")
            || self.media().eq_ignore_ascii_case("application/atom+xml")
    }
}

#[derive(Deserialize)]
struct Publication {
    metadata: Metadata,
    links: Vec<Link>,
}

#[derive(Deserialize)]
struct Collection {
    metadata: Metadata,
    #[serde(default)]
    links: Vec<Link>,
    navigation: Option<Vec<Link>>,
    publications: Option<Vec<Publication>>,
    catalogs: Option<Vec<Publication>>,
}

#[derive(Deserialize)]
struct Feed {
    #[serde(flatten)]
    collection: Collection,
    groups: Option<Vec<Collection>>,
}

pub(super) fn parse(scan: &mut Scan, base: &Url, text: &str) -> Result<(), Error> {
    let feed: Feed = serde_json::from_str(text).map_err(|_| Error::Transport)?;
    if feed.groups.is_none()
        && feed.collection.navigation.is_none()
        && feed.collection.publications.is_none()
        && feed.collection.catalogs.is_none()
    {
        return Err(Error::Transport);
    }
    for (index, group) in std::iter::once(feed.collection)
        .chain(feed.groups.into_iter().flatten())
        .enumerate()
    {
        scan.count_entry()?;
        if group
            .metadata
            .title
            .display()
            .is_none_or(|s| s.trim().is_empty())
        {
            return Err(Error::Transport);
        }
        for link in group.links {
            // A group's embedded publications may only preview its full catalog.
            let full_group = index != 0
                && link.is_feed()
                && (link.has_rel("self") || link.has_rel("collection"));
            if !link.templated && (link.has_rel("next") || full_group) {
                scan.enqueue(resolve_href(base, &link.href, base.scheme())?)?;
            }
        }
        for link in group.navigation.into_iter().flatten() {
            scan.count_entry()?;
            if !link.templated && (link.is_feed() || link.media().is_empty()) {
                scan.enqueue(resolve_href(base, &link.href, base.scheme())?)?;
            }
        }
        for catalog in group.catalogs.into_iter().flatten() {
            scan.count_entry()?;
            for link in catalog.links {
                if !link.templated && link.is_feed() {
                    scan.enqueue(resolve_href(base, &link.href, base.scheme())?)?;
                }
            }
        }
        for publication in group.publications.into_iter().flatten() {
            scan.count_entry()?;
            if publication.links.len() > 64 {
                return Err(Error::Limit);
            }
            for link in publication.links {
                if link.templated
                    || link
                        .properties
                        .as_ref()
                        .is_some_and(|p| p.indirect.is_some())
                    || !(link.has_rel("http://opds-spec.org/acquisition")
                        || link.has_rel("http://opds-spec.org/acquisition/open-access"))
                {
                    continue;
                }
                let url = resolve_href(base, &link.href, base.scheme())?;
                let metadata = &publication.metadata;
                if let Some(book) = acquisition(
                    metadata.identifier.as_deref(),
                    metadata.title.display(),
                    metadata.modified.as_deref(),
                    link.length,
                    url,
                    &link.media().to_ascii_lowercase(),
                )? {
                    scan.add_book(book)?;
                }
            }
        }
    }
    Ok(())
}
