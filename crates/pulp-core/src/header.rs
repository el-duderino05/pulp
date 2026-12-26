// SPDX-License-Identifier: MPL-2.0
use chrono::{SecondsFormat, Utc};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_norway::{Mapping, Value};

use crate::id::Id;
use crate::text::{lf_line_endings, nfc, normalize_text};
use crate::version::{FORMAT_VERSION, READER_VERSION};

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProfileKind {
    Character,
    Place,
    Item,
}

impl ProfileKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ProfileKind::Character => "character",
            ProfileKind::Place => "place",
            ProfileKind::Item => "item",
        }
    }

    pub fn parse(s: &str) -> Option<ProfileKind> {
        match s {
            "character" => Some(ProfileKind::Character),
            "place" => Some(ProfileKind::Place),
            "item" => Some(ProfileKind::Item),
            _ => None,
        }
    }

    pub fn default_sections(&self) -> &'static [&'static str] {
        match self {
            ProfileKind::Character => &[
                "About",
                "Backstory",
                "Relevance",
                "Themes",
                "Subtext",
                "Narrative arc",
                "Inspirations",
                "Remarks",
            ],
            ProfileKind::Place => &["About", "Description", "History", "Remarks"],
            ProfileKind::Item => &["About", "Description", "Remarks"],
        }
    }

    pub fn default_fields(&self) -> &'static [&'static str] {
        match self {
            ProfileKind::Character => &["Age", "Occupation"],
            ProfileKind::Place => &["Location"],
            ProfileKind::Item => &[],
        }
    }
}

/// The body of a new profile: one empty level-2 section per default.
pub fn profile_body(kind: ProfileKind) -> String {
    let headings: Vec<String> = kind
        .default_sections()
        .iter()
        .map(|s| format!("## {s}"))
        .collect();
    headings.join("\n\n") + "\n"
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

    /// The header with every text value and unknown key in NFC. A `\r` written
    /// as an escape in a value is kept.
    /// Fails when two keys would become the same one, so neither is lost.
    fn tidied(&self) -> Result<ItemHeader, HeaderError> {
        let mut extra = IndexMap::new();
        for (key, value) in &self.extra {
            let key = nfc(key);
            if extra.insert(key.clone(), tidy_value(value)?).is_some() {
                return Err(same_key(&key));
            }
        }
        Ok(ItemHeader {
            title: nfc(&self.title),
            status: self.status.as_deref().map(nfc),
            labels: self.labels.iter().map(|l| nfc(l)).collect(),
            synopsis: nfc(&self.synopsis),
            created: nfc(&self.created),
            extra,
            ..self.clone()
        })
    }

    pub fn new_note(title: &str) -> ItemHeader {
        ItemHeader {
            item_type: ItemType::Note,
            kind: None,
            ..ItemHeader::new_document(title, DocKind::Prose)
        }
    }

    /// The profile's kind goes under `profileKind`, never `kind`.
    pub fn new_profile(title: &str, kind: ProfileKind) -> ItemHeader {
        let fields = kind
            .default_fields()
            .iter()
            .map(|label| {
                let mut field = serde_norway::Mapping::new();
                field.insert("label".into(), (*label).into());
                field.insert("value".into(), "".into());
                serde_norway::Value::Mapping(field)
            })
            .collect();
        let mut header = ItemHeader {
            item_type: ItemType::Profile,
            ..ItemHeader::new_note(title)
        };
        header
            .extra
            .insert("profileKind".to_string(), kind.as_str().into());
        header
            .extra
            .insert("fields".to_string(), serde_norway::Value::Sequence(fields));
        header
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ItemFile {
    pub header: ItemHeader,
    pub body: String,
}

fn same_key(key: &str) -> HeaderError {
    HeaderError::Invalid(format!("two keys are both read as {key:?}"))
}

fn tidy_value(value: &Value) -> Result<Value, HeaderError> {
    Ok(match value {
        Value::String(s) => Value::String(nfc(s)),
        Value::Sequence(items) => {
            Value::Sequence(items.iter().map(tidy_value).collect::<Result<_, _>>()?)
        }
        Value::Mapping(map) => {
            let mut out = Mapping::new();
            for (key, value) in map {
                let key = tidy_value(key)?;
                if out.insert(key.clone(), tidy_value(value)?).is_some() {
                    return Err(same_key(key.as_str().unwrap_or("the same value")));
                }
            }
            Value::Mapping(out)
        }
        Value::Tagged(tagged) => {
            let mut tagged = tagged.clone();
            tagged.value = tidy_value(&tagged.value)?;
            Value::Tagged(tagged)
        }
        Value::Null | Value::Bool(_) | Value::Number(_) => value.clone(),
    })
}

/// The first line of `text`, and where the next one starts. LF, CRLF and a lone
/// CR all end a line, as in `lf_line_endings`.
fn first_line(text: &str) -> (&str, usize) {
    match text.find(['\n', '\r']) {
        Some(i) if text[i..].starts_with("\r\n") => (&text[..i], i + 2),
        Some(i) => (&text[..i], i + 1),
        None => (text, text.len()),
    }
}

/// Splits a file, exactly as written, into the YAML between its `---` lines
/// and the body after them.
fn split_item(text: &str) -> Result<(&str, &str), HeaderError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (fence, start) = first_line(text);
    if fence != "---" {
        return Err(HeaderError::Missing);
    }
    let mut at = start;
    while at < text.len() {
        let (line, len) = first_line(&text[at..]);
        if line == "---" {
            return Ok((&text[start..at], &text[at + len..]));
        }
        at += len;
    }
    Err(HeaderError::Missing)
}

/// Splits a Markdown file into its YAML header and body.
///
/// Text without an opening and a closing `---` line is `Missing`. A header
/// that cannot be read (including a future `type` or `kind`) is `Invalid`,
/// and the caller must then leave the file alone.
pub fn parse_markdown_item(text: &str) -> Result<ItemFile, HeaderError> {
    let (yaml, body) = split_item(text)?;
    // Only line endings here: NFC can turn text into YAML syntax, so values are tidied once read.
    let header: ItemHeader = serde_norway::from_str(&lf_line_endings(yaml))
        .map_err(|e| HeaderError::Invalid(e.to_string()))?;
    Ok(ItemFile {
        header: header.tidied()?,
        body: normalize_text(body),
    })
}

/// `text` with its body replaced by `body`, as NFC text with LF line endings.
/// Everything up to the body stays exactly as it was written.
pub(crate) fn replace_body(text: &str, body: &str) -> Result<String, HeaderError> {
    let (_, old) = split_item(text)?;
    let mut out = text[..text.len() - old.len()].to_string();
    let body = normalize_text(body);
    // The closing line may end the file, or end in a lone CR that would join a
    // blank first line of the body to make one CRLF.
    if !out.ends_with('\n') && (body.starts_with('\n') || !out.ends_with('\r') && !body.is_empty())
    {
        out.push('\n');
    }
    out.push_str(&body);
    Ok(out)
}

/// Writes `---`, the YAML header, `---`, then the body, as NFC text with LF
/// line endings. The header is tidied before it becomes YAML, never after:
/// NFC can turn text into YAML syntax.
pub fn render_markdown_item(file: &ItemFile) -> String {
    // A header read from a file never has two keys that tidy to one. If one made
    // in memory does, it is written as it is, so that neither key is lost.
    let header = file.header.tidied().unwrap_or_else(|_| file.header.clone());
    let yaml = serde_norway::to_string(&header).expect("an item header always serialises to YAML");
    format!("---\n{yaml}---\n{}", normalize_text(&file.body))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::normalize_text;

    const ID: &str = "01JC3Z8K7QW2M4N6P8R0T2V4X6";

    fn full(extra_lines: &str) -> String {
        format!(
            "---\nformat: 1\nminReader: 1\nid: {ID}\ntype: document\nkind: prose\ntitle: Arrival\nstatus: Draft\nlabels: []\nsynopsis: ''\ncreated: 2026-11-06T17:00:00Z\n{extra_lines}---\nBody.\n"
        )
    }

    fn without(text: &str, key: &str) -> String {
        text.lines()
            .filter(|l| !l.starts_with(key))
            .map(|l| format!("{l}\n"))
            .collect()
    }

    #[test]
    fn kind_and_status_are_optional() {
        let text = without(&without(&full(""), "kind:"), "status:");
        let f = parse_markdown_item(&text).unwrap();
        assert_eq!(f.header.kind, None);
        assert_eq!(f.header.status, None);
        let out = render_markdown_item(&f);
        assert!(!out.contains("kind:"));
        assert!(!out.contains("status:"));
    }

    #[test]
    fn labels_and_synopsis_are_required() {
        for key in ["labels:", "synopsis:"] {
            let r = parse_markdown_item(&without(&full(""), key));
            assert!(matches!(r, Err(HeaderError::Invalid(_))), "{key}");
        }
    }

    #[test]
    fn invalid_id_is_invalid() {
        let text = full("").replace(ID, "not-an-id");
        assert!(matches!(
            parse_markdown_item(&text),
            Err(HeaderError::Invalid(_))
        ));
    }

    #[test]
    fn stage_play_and_note_round_trip() {
        let text = full("")
            .replace("kind: prose", "kind: stage-play")
            .replace("type: document", "type: note");
        let f = parse_markdown_item(&text).unwrap();
        assert_eq!(f.header.kind, Some(DocKind::StagePlay));
        assert_eq!(f.header.item_type, ItemType::Note);
        let out = render_markdown_item(&f);
        assert!(out.contains("kind: stage-play\n"));
        assert!(out.contains("type: note\n"));
    }

    #[test]
    fn future_type_or_kind_is_invalid() {
        for text in [
            full("").replace("type: document", "type: hologram"),
            full("").replace("kind: prose", "kind: haiku"),
        ] {
            assert!(matches!(
                parse_markdown_item(&text),
                Err(HeaderError::Invalid(_))
            ));
        }
    }

    #[test]
    fn crlf_and_decomposed_text_render_as_lf_and_nfc_keeping_unknown_order() {
        let text = full("zKey: 1\naKey: 2\n")
            .replace("title: Arrival", "title: Cafe\u{301}")
            .replace("Body.", "Cafe\u{301}")
            .replace('\n', "\r\n");
        let f = parse_markdown_item(&text).unwrap();
        assert_eq!(f.header.title, "Caf\u{e9}");
        assert_eq!(f.body, "Caf\u{e9}\n");
        let out = render_markdown_item(&f);
        assert!(!out.contains('\r'));
        assert_eq!(out, normalize_text(&out));
        assert!(out.contains("Caf\u{e9}"));
        assert!(out.find("zKey:").unwrap() < out.find("aKey:").unwrap());
    }

    #[test]
    fn in_memory_text_is_normalised_on_render() {
        let mut f = parse_markdown_item(&full("")).unwrap();
        f.header.title = "Cafe\u{301}".to_string();
        f.body = "Cafe\u{301}\r\nline\r\n".to_string();
        let out = render_markdown_item(&f);
        assert!(!out.contains('\r'));
        assert!(!out.contains('\u{301}'));
        assert!(out.ends_with("---\nCaf\u{e9}\nline\n"));
    }

    #[test]
    fn leading_bom_is_ignored() {
        let text = format!("\u{feff}{}", full(""));
        let f = parse_markdown_item(&text).unwrap();
        assert_eq!(f.header.title, "Arrival");
        assert_eq!(f.body, "Body.\n");
    }

    #[test]
    fn unclosed_fence_is_missing() {
        assert_eq!(
            parse_markdown_item("---\nno closing fence\n"),
            Err(HeaderError::Missing)
        );
        assert_eq!(
            parse_markdown_item("---\nformat: 1"),
            Err(HeaderError::Missing)
        );
    }

    #[test]
    fn closing_fence_at_end_of_text_has_empty_body() {
        let text = full("").trim_end_matches("Body.\n").trim_end().to_string();
        assert!(text.ends_with("---"));
        let f = parse_markdown_item(&text).unwrap();
        assert_eq!(f.body, "");
    }

    #[test]
    fn tricky_titles_survive_a_round_trip() {
        for title in [
            "1984",
            "true",
            "null",
            "a: b",
            "# hash",
            "---",
            "first\n---\nlast",
        ] {
            let mut f = parse_markdown_item(&full("")).unwrap();
            f.header.title = title.to_string();
            let out = render_markdown_item(&f);
            let back = parse_markdown_item(&out).unwrap_or_else(|e| panic!("{title:?}: {e}"));
            assert_eq!(back.header.title, title);
            assert_eq!(back.body, "Body.\n");
        }
    }

    #[test]
    fn body_with_fence_lines_is_unchanged() {
        let mut f = parse_markdown_item(&full("")).unwrap();
        f.body = "intro\n---\nmiddle\n---\nend\n".to_string();
        let back = parse_markdown_item(&render_markdown_item(&f)).unwrap();
        assert_eq!(back.body, f.body);
    }

    #[test]
    fn unknown_nested_values_survive_a_round_trip() {
        let text = full("nested:\n  inner:\n  - 1\n  - two\n  other: x\n");
        let f = parse_markdown_item(&text).unwrap();
        let back = parse_markdown_item(&render_markdown_item(&f)).unwrap();
        assert!(back.header.extra.contains_key("nested"));
        assert_eq!(back.header.extra, f.header.extra);
    }

    #[test]
    fn new_document_defaults() {
        let h = ItemHeader::new_document("T", DocKind::Poetry);
        assert_eq!(h.item_type, ItemType::Document);
        assert_eq!(h.kind, Some(DocKind::Poetry));
        assert_eq!(h.status, None);
        assert!(h.labels.is_empty() && h.synopsis.is_empty() && h.extra.is_empty());
        assert_eq!(h.created.len(), 20);
        assert!(h.created.ends_with('Z') && !h.created.contains('.'));
    }

    #[test]
    fn unquoted_scalars_in_a_title_are_read_as_their_raw_text() {
        for raw in ["1984", "1.10", "true"] {
            let text = full("").replace("title: Arrival", &format!("title: {raw}"));
            let mut f = parse_markdown_item(&text).unwrap();
            assert_eq!(f.header.title, raw);
            f.header.title = raw.to_string();
            let back = parse_markdown_item(&render_markdown_item(&f)).unwrap();
            assert_eq!(back.header.title, raw);
        }
    }
}
