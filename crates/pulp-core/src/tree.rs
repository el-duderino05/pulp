// SPDX-License-Identifier: MPL-2.0
//! The project tree with display titles, for the interface.
use serde::Serialize;

use crate::header::ItemType;
use crate::id::Id;
use crate::manifest::Node;
use crate::project::{Project, ProjectError};
use crate::storage::{ErrorCause, Storage};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNode {
    pub id: Id,
    pub title: String,
    pub kind: NodeKind,
    pub children: Vec<TreeNode>,
    /// Set for items whose header can be read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_type: Option<ItemType>,
    /// A profile's `profileKind` as written, including kinds Pulp does not know.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<FolderRole>,
}

/// The top-level folders every new project starts with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderRole {
    Manuscript,
    Characters,
    Places,
    Notes,
}

impl FolderRole {
    fn of(path: &str) -> Option<FolderRole> {
        match path {
            "manuscript" => Some(FolderRole::Manuscript),
            "characters" => Some(FolderRole::Characters),
            "places" => Some(FolderRole::Places),
            "notes" => Some(FolderRole::Notes),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NodeKind {
    Folder,
    Document,
    Missing,
}

impl<S: Storage> Project<S> {
    /// The manifest tree with titles. Items whose file is gone are `Missing`;
    /// items with an unreadable header show their file stem.
    pub fn tree(&self) -> Vec<TreeNode> {
        self.nodes(&self.manifest().tree, true)
    }

    fn nodes(&self, nodes: &[Node], top: bool) -> Vec<TreeNode> {
        nodes
            .iter()
            .map(|node| match node {
                Node::Folder(f) => TreeNode {
                    id: f.id.clone(),
                    title: f.title.clone(),
                    kind: NodeKind::Folder,
                    children: self.nodes(&f.children, false),
                    item_type: None,
                    profile_kind: None,
                    role: FolderRole::of(&f.path).filter(|_| top),
                },
                Node::Item { id, .. } => self.item_node(id),
            })
            .collect()
    }

    fn item_node(&self, id: &Id) -> TreeNode {
        let (mut item_type, mut profile_kind) = (None, None);
        let (title, kind) = match (self.path_of(id), self.read_item(id)) {
            (None, _) => (String::new(), NodeKind::Missing),
            (_, Ok(item)) => {
                item_type = Some(item.header.item_type);
                if item_type == Some(ItemType::Profile) {
                    let raw = item.header.extra.get("profileKind");
                    profile_kind = raw.and_then(|v| v.as_str()).map(str::to_string);
                }
                (item.header.title, NodeKind::Document)
            }
            (_, Err(ProjectError::Storage(e))) if e.cause() == ErrorCause::NotFound => {
                (String::new(), NodeKind::Missing)
            }
            (Some(path), Err(_)) => {
                let name = path.file_name();
                let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
                (stem.to_string(), NodeKind::Document)
            }
        };
        TreeNode {
            id: id.clone(),
            title,
            kind,
            children: Vec::new(),
            item_type,
            profile_kind,
            role: None,
        }
    }
}
