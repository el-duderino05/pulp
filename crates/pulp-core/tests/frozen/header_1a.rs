// SPDX-License-Identifier: MPL-2.0
//
// FROZEN. DO NOT UPDATE, whatever changes in Pulp.
//
// This is `crates/pulp-core/src/header.rs` as Milestone 1a shipped it (commit 573e411). It stands in for
// a 1a build in `tests/reads_1a.rs`. If that test fails, today's files no longer open in a 1a build:
// change what Pulp writes, not this copy.
//
// Two differences from the original: `crate::` is `pulp_core::`, and its own unit tests are left out.
// So the id, text and version code is today's; the test checks `minReader` itself for that reason.
use chrono::{SecondsFormat, Utc};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};

use pulp_core::id::Id;
use pulp_core::text::normalize_text;
use pulp_core::version::{FORMAT_VERSION, READER_VERSION};

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum HeaderError {
    #[error("no header")]
    Missing,
    #[error("invalid header: {0}")]
    Invalid(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemType {
    Document,
    Profile,
    Note,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DocKind {
    Prose,
    Poetry,
    Screenplay,
    StagePlay,
}

/// The YAML header of a Markdown item. Field order is the key order on disk;
/// keys Pulp does not know are kept in `extra`, in their original order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ItemHeader {
    pub format: u32,
    #[serde(rename = "minReader")]
    pub min_reader: u32,
    pub id: Id,
    #[serde(rename = "type")]
    pub item_type: ItemType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<DocKind>,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    pub labels: Vec<String>,
    pub synopsis: String,
    pub created: String,
    #[serde(flatten)]
    pub extra: IndexMap<String, serde_norway::Value>,
}

impl ItemHeader {
    pub fn new_document(title: &str, kind: DocKind) -> ItemHeader {
        ItemHeader {
            format: FORMAT_VERSION,
            min_reader: READER_VERSION,
            id: Id::new(),
            item_type: ItemType::Document,
            kind: Some(kind),
            title: title.to_string(),
            status: None,
            labels: Vec::new(),
            synopsis: String::new(),
            created: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
            extra: IndexMap::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ItemFile {
    pub header: ItemHeader,
    pub body: String,
}

/// Splits a Markdown file into its YAML header and body.
///
/// Text without an opening and a closing `---` line is `Missing`. A header
/// that cannot be read (including a future `type` or `kind`) is `Invalid`,
/// and the caller must then leave the file alone.
pub fn parse_markdown_item(text: &str) -> Result<ItemFile, HeaderError> {
    let text = normalize_text(text.strip_prefix('\u{feff}').unwrap_or(text));
    let rest = text.strip_prefix("---\n").ok_or(HeaderError::Missing)?;

    let mut offset = 0;
    let mut closing = None;
    for line in rest.split_inclusive('\n') {
        if line.trim_end_matches('\n') == "---" {
            closing = Some((offset, offset + line.len()));
            break;
        }
        offset += line.len();
    }
    let (yaml_end, body_start) = closing.ok_or(HeaderError::Missing)?;

    let header: ItemHeader = serde_norway::from_str(&rest[..yaml_end])
        .map_err(|e| HeaderError::Invalid(e.to_string()))?;
    Ok(ItemFile {
        header,
        body: rest[body_start..].to_string(),
    })
}

/// Writes `---`, the YAML header, `---`, then the body, as NFC text with LF
/// line endings.
pub fn render_markdown_item(file: &ItemFile) -> String {
    let yaml =
        serde_norway::to_string(&file.header).expect("an item header always serialises to YAML");
    normalize_text(&format!("---\n{yaml}---\n{}", file.body))
}
