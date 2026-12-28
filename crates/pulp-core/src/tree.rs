// SPDX-License-Identifier: MPL-2.0
//! The project tree with display titles, for the interface.
use serde::Serialize;

use crate::header::ItemType;
use crate::id::Id;
use crate::manifest::Node;
use crate::profile::profile_kind;
use crate::project::{Project, ProjectError};
use crate::storage::{ErrorCause, RelPath, Storage};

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
        nodes(&self.manifest().tree, true, &|id| {
            let read = self.read_item(id);
            let gone =
                matches!(&read, Err(ProjectError::Storage(e)) if e.cause() == ErrorCause::NotFound);
            let path = self.path_of(id).filter(|_| !gone);
            let found = read.ok().map(|i| {
                let kind = profile_kind(&i.header);
                (i.header.title, i.header.item_type, kind)
            });
            item_node(id, path, found)
        })
    }

    /// `tree` for a project that has just been opened: made from the index,
    /// reading no file.
    pub fn opened_tree(&self) -> Vec<TreeNode> {
        nodes(&self.manifest().tree, true, &|id| {
            let found = self
                .content(id)
                .map(|c| (c.title.clone(), c.item_type, c.profile_kind.clone()));
            item_node(id, self.path_of(id), found)
        })
    }
}

fn nodes(nodes: &[Node], top: bool, item: &dyn Fn(&Id) -> TreeNode) -> Vec<TreeNode> {
    nodes
        .iter()
        .map(|node| match node {
            Node::Folder(f) => TreeNode {
                id: f.id.clone(),
                title: f.title.clone(),
                kind: NodeKind::Folder,
                children: self::nodes(&f.children, false, item),
                item_type: None,
                profile_kind: None,
                role: FolderRole::of(&f.path).filter(|_| top),
            },
            Node::Item { id, .. } => item(id),
        })
        .collect()
}

/// `path` is `None` when the file is gone; `found` when its header cannot be read.
fn item_node(
    id: &Id,
    path: Option<&RelPath>,
    found: Option<(String, ItemType, Option<String>)>,
) -> TreeNode {
    let (title, kind, item_type, profile_kind) = match (path, found) {
        (None, _) => (String::new(), NodeKind::Missing, None, None),
        (_, Some((title, item_type, profile_kind))) => {
            (title, NodeKind::Document, Some(item_type), profile_kind)
        }
        (Some(path), None) => {
            let name = path.file_name();
            let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
            (stem.to_string(), NodeKind::Document, None, None)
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
