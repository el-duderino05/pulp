// SPDX-License-Identifier: MPL-2.0
//! What each item says, kept in memory and never written to disk. `Project`
//! fills it while opening and brings it up to date after every change.

use crate::header::{ItemFile, ItemType};
use crate::id::Id;
use crate::profile::{ProfileField, ProfileNames, profile_facts, profile_kind};
use crate::project::Project;
use crate::reader::{BodyText, read_body};
use crate::search::Folded;
use crate::storage::Storage;

#[derive(Debug, Clone, PartialEq)]
pub struct IndexedItem {
    pub title: String,
    pub item_type: ItemType,
    /// A profile's `profileKind` as written, including kinds Pulp does not know.
    pub profile_kind: Option<String>,
    /// What a profile can be called: full, first and surname, first, surname, others.
    pub names: Vec<String>,
    /// Empty unless the item is a profile.
    pub fields: Vec<ProfileField>,
    pub body: BodyText,
    /// Of all the above, for `search`.
    pub(crate) folded: Folded,
}

impl IndexedItem {
    pub fn new(item: &ItemFile) -> IndexedItem {
        let header = &item.header;
        let (names, fields) = if header.item_type == ItemType::Profile {
            let facts = profile_facts(header);
            (facts.names.map(all_names).unwrap_or_default(), facts.fields)
        } else {
            (Vec::new(), Vec::new())
        };
        let body = read_body(&item.body);
        IndexedItem {
            folded: Folded::new(&header.title, &names, &fields, &body),
            title: header.title.clone(),
            item_type: header.item_type,
            profile_kind: profile_kind(header),
            names,
            fields,
            body,
        }
    }
}

/// Without repeats or blanks.
fn all_names(names: ProfileNames) -> Vec<String> {
    let first = names.first.unwrap_or_default();
    let surname = names.surname.unwrap_or_default();
    let both = format!("{} {}", first.trim(), surname.trim());
    let mut out: Vec<String> = Vec::new();
    for name in [names.full.unwrap_or_default(), both, first, surname]
        .iter()
        .chain(&names.other)
    {
        let name = name.trim();
        if !name.is_empty() && !out.iter().any(|n| n == name) {
            out.push(name.to_string());
        }
    }
    out
}

impl<S: Storage> Project<S> {
    /// What the item says, or `None` when its file is missing or unreadable.
    pub fn content(&self, id: &Id) -> Option<&IndexedItem> {
        self.content.get(id)
    }

    /// Makes `content` match the files again: forgets items that left
    /// `index`, and reads those in `touched` and those it has nothing for. An
    /// item that cannot be read has no entry; that is never an error.
    pub(crate) fn sync_content(&mut self, touched: &[Id]) {
        let index = &self.index;
        self.content
            .retain(|id, _| index.contains_key(id) && !touched.contains(id));
        let absent: Vec<Id> = self
            .index
            .keys()
            .filter(|id| !self.content.contains_key(id))
            .cloned()
            .collect();
        for id in absent {
            if let Ok(item) = self.read_item(&id) {
                self.content.insert(id, IndexedItem::new(&item));
            }
        }
    }
}
