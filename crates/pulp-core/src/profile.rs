// SPDX-License-Identifier: MPL-2.0
//! A profile's names and one-line fields, kept in the item header.

use serde::{Deserialize, Serialize};
use serde_norway::{Mapping, Value};

use crate::header::{ItemHeader, ItemType};

const NAMES: &str = "names";
const FIELDS: &str = "fields";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileNames {
    pub first: Option<String>,
    pub surname: Option<String>,
    pub full: Option<String>,
    #[serde(default)]
    pub other: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileField {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileFacts {
    pub names: Option<ProfileNames>,
    pub fields: Vec<ProfileField>,
    /// False when rewriting the facts would lose something in the file.
    pub editable: bool,
}

/// A scalar as text; null is empty. `None` for lists, mappings and tagged values.
fn text(value: &Value) -> Option<String> {
    match value {
        Value::Null => Some(String::new()),
        Value::Bool(b) => Some(b.to_string()),
        Value::Number(n) => Some(n.to_string()),
        Value::String(s) => Some(s.clone()),
        _ => None,
    }
}

/// `text`, clearing `editable` when a one-line box could not hold the value: it is not text, or has a
/// line break, even a last one. The box would drop the break, and the next save would lose it.
fn read(value: &Value, editable: &mut bool) -> Option<String> {
    let text = text(value);
    *editable &= text.as_ref().is_some_and(|t| !t.contains(['\n', '\r']));
    text
}

fn read_names(names: &Mapping, editable: &mut bool) -> ProfileNames {
    let mut part = |key| names.get(key).and_then(|v| read(v, editable));
    let (first, surname, full) = (part("first"), part("surname"), part("full"));
    let other = match names.get("other") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Sequence(list)) => list.iter().filter_map(|v| read(v, editable)).collect(),
        Some(one) => read(one, editable).into_iter().collect(),
    };
    ProfileNames {
        first,
        surname,
        full,
        other,
    }
}

fn read_field(row: &Mapping, editable: &mut bool) -> ProfileField {
    *editable &= row
        .keys()
        .all(|k| matches!(k, Value::String(k) if k == "label" || k == "value"));
    let mut part = |key| {
        row.get(key)
            .and_then(|v| read(v, editable))
            .unwrap_or_default()
    };
    ProfileField {
        label: part("label"),
        value: part("value"),
    }
}

/// A profile's `profileKind` as written, including kinds Pulp does not know.
pub(crate) fn profile_kind(header: &ItemHeader) -> Option<String> {
    if header.item_type != ItemType::Profile {
        return None;
    }
    let kind = header.extra.get("profileKind")?;
    kind.as_str().map(str::to_string)
}

/// Reads what it can from a hand-edited header.
pub fn profile_facts(header: &ItemHeader) -> ProfileFacts {
    let mut editable = true;
    let names = match header.extra.get(NAMES) {
        None => None,
        Some(Value::Mapping(m)) => Some(read_names(m, &mut editable)),
        Some(_) => {
            editable = false;
            None
        }
    };
    let mut fields = Vec::new();
    match header.extra.get(FIELDS) {
        None => {}
        Some(Value::Sequence(rows)) => {
            for row in rows {
                match row {
                    Value::Mapping(row) => fields.push(read_field(row, &mut editable)),
                    _ => editable = false,
                }
            }
        }
        Some(_) => editable = false,
    }
    ProfileFacts {
        names,
        fields,
        editable,
    }
}

/// Call only when `profile_facts` says the header is editable. `names: None`
/// leaves the names as they are.
pub fn set_profile_facts(
    header: &mut ItemHeader,
    names: Option<&ProfileNames>,
    fields: &[ProfileField],
) {
    if let Some(names) = names {
        set_names(header, names);
    }
    let rows = fields
        .iter()
        .filter(|f| !f.label.trim().is_empty() || !f.value.trim().is_empty())
        .map(|f| {
            let mut row = Mapping::new();
            row.insert("label".into(), f.label.as_str().into());
            row.insert("value".into(), f.value.as_str().into());
            Value::Mapping(row)
        })
        .collect();
    header
        .extra
        .insert(FIELDS.to_string(), Value::Sequence(rows));
}

fn set_names(header: &mut ItemHeader, names: &ProfileNames) {
    let mut map = match header.extra.get(NAMES) {
        Some(Value::Mapping(m)) => m.clone(),
        _ => Mapping::new(),
    };
    let filled = |s: &&String| !s.trim().is_empty();
    let single = |s: &Option<String>| s.as_ref().filter(filled).map(|s| Value::from(s.as_str()));
    let other: Vec<Value> = names
        .other
        .iter()
        .filter(filled)
        .map(|s| s.as_str().into())
        .collect();
    for (key, value) in [
        ("first", single(&names.first)),
        ("surname", single(&names.surname)),
        ("full", single(&names.full)),
        (
            "other",
            (!other.is_empty()).then_some(Value::Sequence(other)),
        ),
    ] {
        match value {
            Some(v) => {
                map.insert(key.into(), v);
            }
            // `shift_remove` keeps the order of the keys that stay.
            None => {
                map.shift_remove(key);
            }
        }
    }
    let extra = &mut header.extra;
    if map.is_empty() {
        extra.shift_remove(NAMES);
    } else if let Some(old) = extra.get_mut(NAMES) {
        *old = Value::Mapping(map);
    } else {
        let at = extra.get_index_of(FIELDS).unwrap_or(extra.len());
        extra.shift_insert(at, NAMES.to_string(), Value::Mapping(map));
    }
}
