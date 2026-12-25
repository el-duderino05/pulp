// SPDX-License-Identifier: MPL-2.0
use pulp_core::{header::*, version::*};

const SAMPLE: &str = "---\nformat: 1\nminReader: 1\nid: 01JC3Z8K7QW2M4N6P8R0T2V4X6\ntype: document\nkind: prose\ntitle: Arrival\nstatus: Draft\nlabels: []\nsynopsis: ''\ncreated: 2026-11-06T17:00:00Z\nfutureKey: keep me\nanotherKey:\n- 1\n- 2\n---\nBody text.\n";

#[test]
fn parse_reads_known_fields_and_body() {
    let f = parse_markdown_item(SAMPLE).unwrap();
    assert_eq!(f.header.title, "Arrival");
    assert_eq!(f.header.item_type, ItemType::Document);
    assert_eq!(f.header.kind, Some(DocKind::Prose));
    assert_eq!(f.header.status.as_deref(), Some("Draft"));
    assert_eq!(f.body, "Body text.\n");
}

#[test]
fn render_keeps_unknown_keys_in_order_after_known_keys() {
    let out = render_markdown_item(&parse_markdown_item(SAMPLE).unwrap());
    let pos = |k: &str| out.find(k).unwrap();
    assert!(pos("format:") < pos("minReader:"));
    assert!(pos("minReader:") < pos("id:"));
    assert!(pos("title:") < pos("created:"));
    assert!(pos("created:") < pos("futureKey:"));
    assert!(pos("futureKey:") < pos("anotherKey:"));
    assert!(out.contains("keep me"));
    assert!(out.ends_with("---\nBody text.\n"));
}

#[test]
fn render_parse_round_trip_is_stable() {
    let once = render_markdown_item(&parse_markdown_item(SAMPLE).unwrap());
    let twice = render_markdown_item(&parse_markdown_item(&once).unwrap());
    assert_eq!(once, twice);
}

#[test]
fn missing_or_broken_headers_are_reported() {
    assert!(matches!(
        parse_markdown_item("Just text"),
        Err(HeaderError::Missing)
    ));
    assert!(matches!(
        parse_markdown_item("---\ntitle: [unclosed\n---\n"),
        Err(HeaderError::Invalid(_))
    ));
}

#[test]
fn new_document_header_has_current_versions() {
    let h = ItemHeader::new_document("Arrival", DocKind::Prose);
    assert_eq!(h.format, FORMAT_VERSION);
    assert_eq!(h.min_reader, READER_VERSION);
    assert!(h.created.ends_with('Z'));
}

#[test]
fn newer_reader_versions_are_refused() {
    assert!(check_readable(1).is_ok());
    assert!(matches!(
        check_readable(2),
        Err(VersionError::TooNew {
            required: 2,
            supported: 1
        })
    ));
}

#[test]
fn profile_body_lists_default_sections() {
    assert_eq!(
        profile_body(ProfileKind::Place),
        "## About\n\n## Description\n\n## History\n\n## Remarks\n"
    );
    assert_eq!(
        profile_body(ProfileKind::Item),
        "## About\n\n## Description\n\n## Remarks\n"
    );
    assert!(profile_body(ProfileKind::Character).starts_with(
        "## About\n\n## Backstory\n\n## Relevance\n\n## Themes\n\n## Subtext\n\n## Narrative arc\n\n## Inspirations\n\n## Remarks\n"
    ));
}

#[test]
fn new_profile_writes_profile_kind_and_fields_never_kind() {
    let text = render_markdown_item(&ItemFile {
        header: ItemHeader::new_profile("Ana", ProfileKind::Character),
        body: String::new(),
    });
    assert!(text.contains("profileKind: character"));
    assert!(!text.lines().any(|l| l.starts_with("kind:")));
    let h = parse_markdown_item(&text).unwrap().header;
    let fields = h.extra["fields"].as_sequence().unwrap();
    let pairs: Vec<_> = fields
        .iter()
        .map(|f| (f["label"].as_str().unwrap(), f["value"].as_str().unwrap()))
        .collect();
    assert_eq!(pairs, vec![("Age", ""), ("Occupation", "")]);
    assert!(!h.extra.contains_key("names"));
}

#[test]
fn one_a_rules_read_1b_fixtures() {
    let profile = include_str!("fixtures/1b-profile.md");
    let note = include_str!("fixtures/1b-note.md");
    for (text, item_type) in [(profile, ItemType::Profile), (note, ItemType::Note)] {
        let f = parse_markdown_item(text).unwrap();
        assert_eq!(f.header.item_type, item_type);
        if item_type == ItemType::Profile {
            assert!(f.header.extra.contains_key("names"));
            assert!(f.header.extra.contains_key("fields"));
        }
        let back = parse_markdown_item(&render_markdown_item(&f)).unwrap();
        assert_eq!(back.header, f.header);
    }
}

#[test]
fn an_unknown_profile_kind_is_read_and_kept() {
    assert_eq!(ProfileKind::parse("contact"), None);
    let text = include_str!("fixtures/1b-profile.md")
        .replace("profileKind: character", "profileKind: contact");
    let out = render_markdown_item(&parse_markdown_item(&text).unwrap());
    assert!(out.contains("profileKind: contact\n"));
}

#[test]
fn place_and_item_default_fields_and_kinds_parse_back() {
    assert_eq!(ProfileKind::Place.default_fields(), ["Location"]);
    assert!(ProfileKind::Item.default_fields().is_empty());
    for k in [
        ProfileKind::Character,
        ProfileKind::Place,
        ProfileKind::Item,
    ] {
        assert_eq!(ProfileKind::parse(k.as_str()), Some(k));
    }
}

/// Characters whose NFC form is ASCII, and marks that would join a letter
/// before them, in the places where YAML could be changed by tidying it.
fn risky_values() -> Vec<String> {
    let mut out = Vec::new();
    for c in ['\u{37e}', '\u{1fef}', '\u{212a}'] {
        out.extend([format!("{c}ab"), format!("a{c}b"), format!("ab{c}")]);
        out.push(c.to_string());
        out.push(format!("{c}: a"));
    }
    // YAML writes these breaks and controls as \n, \r, \a, \e, \x0E or \N,
    // so a mark right after them follows a letter in the file.
    for before in ["\n", " \n", "\r", "\u{7}", "\u{1b}", "\u{e}", "\u{85}"] {
        for mark in ['\u{301}', '\u{338}', '\u{327}'] {
            out.extend([
                format!("{before}{mark}ab"),
                format!("a{before}{mark}b"),
                format!("ab{before}{mark}"),
            ]);
        }
    }
    out
}

fn yaml(text: &str) -> serde_norway::Value {
    serde_norway::from_str(text).unwrap()
}

#[test]
fn risky_values_survive_everywhere_in_the_header() {
    use pulp_core::text::normalize_text;
    use serde_norway::{
        Mapping, Value,
        value::{Tag, TaggedValue},
    };

    let mut failed = Vec::new();
    for raw in risky_values() {
        // NFC and nothing else: an escaped \\r in a value is kept.
        let tidy: Vec<_> = raw.split('\r').map(normalize_text).collect();
        let tidy = tidy.join("\r");
        let header = |s: &str| {
            let mut h = parse_markdown_item(SAMPLE).unwrap().header;
            h.title = s.to_string();
            h.status = Some(s.to_string());
            h.labels = vec!["x".to_string(), s.to_string()];
            h.synopsis = s.to_string();
            h.created = s.to_string();
            let mut inner = Mapping::new();
            inner.insert(s.into(), s.into());
            inner.insert("list".into(), Value::Sequence(vec![s.into(), 1.into()]));
            h.extra.insert("nested".to_string(), Value::Mapping(inner));
            h.extra.insert(format!("k{s}"), s.into());
            h
        };
        let out = render_markdown_item(&ItemFile {
            header: header(&raw),
            body: "Cafe\u{301}\r\n".to_string(),
        });
        match parse_markdown_item(&out) {
            Ok(back) if back.header == header(&tidy) && back.body == "Caf\u{e9}\n" => {}
            other => failed.push(format!("{raw:?}: {:?}", other.err())),
        }
        // `!Thing value`.
        let tagged = |s: &str| {
            Value::Tagged(Box::new(TaggedValue {
                tag: Tag::new("Thing"),
                value: s.into(),
            }))
        };
        let mut h = header("x");
        h.extra
            .insert("tagged".to_string(), Value::Sequence(vec![tagged(&raw)]));
        let out = render_markdown_item(&ItemFile {
            header: h,
            body: String::new(),
        });
        // Read as plain YAML: the header itself does not take tagged values from a file.
        let read = serde_norway::from_str::<Value>(out.split("---\n").nth(1).unwrap());
        match read {
            Ok(back) if back["tagged"][0] == tagged(&tidy) => {}
            other => failed.push(format!("tagged {raw:?}: {:?}", other.err())),
        }
    }
    assert!(failed.is_empty(), "{}", failed.join("\n"));
}

#[test]
fn a_file_from_another_app_is_tidied_after_its_header_is_read() {
    let text = SAMPLE.replace(
        "futureKey: keep me",
        "plain: \u{1fef}x\nquoted: \"a\\n\u{301}b\"\nCafe\u{301}: [Cafe\u{301}]",
    );
    for text in [text.clone(), text.replace('\n', "\r\n")] {
        let f = parse_markdown_item(&text).unwrap();
        assert_eq!(f.header.extra["plain"], yaml("'`x'"));
        assert_eq!(f.header.extra["quoted"].as_str(), Some("a\n\u{301}b"));
        assert_eq!(f.header.extra["Caf\u{e9}"], yaml("[Caf\u{e9}]"));
        let keys: Vec<_> = f.header.extra.keys().collect();
        assert_eq!(keys, ["plain", "quoted", "Caf\u{e9}", "anotherKey"]);
        let back = parse_markdown_item(&render_markdown_item(&f)).unwrap();
        assert_eq!(back, f);
    }
}

#[test]
fn keys_that_become_the_same_key_are_refused_not_dropped() {
    for keys in [
        "Caf\u{e9}: 1\nCafe\u{301}: 2",
        "nested:\n  Caf\u{e9}: 1\n  Cafe\u{301}: 2",
        "nested:\n- deep:\n    Caf\u{e9}: 1\n    Cafe\u{301}: 2",
    ] {
        let text = SAMPLE.replace("futureKey: keep me", keys);
        assert!(
            matches!(parse_markdown_item(&text), Err(HeaderError::Invalid(_))),
            "{keys}"
        );
    }
}

#[test]
fn keys_that_would_become_the_same_key_are_both_written() {
    let mut f = parse_markdown_item(SAMPLE).unwrap();
    f.header.extra.insert("Caf\u{e9}".into(), "one".into());
    f.header.extra.insert("Cafe\u{301}".into(), "two".into());
    let out = render_markdown_item(&f);
    assert!(out.contains("one") && out.contains("two"));
}
