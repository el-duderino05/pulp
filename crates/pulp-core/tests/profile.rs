// SPDX-License-Identifier: MPL-2.0
use pulp_core::{header::*, id::Id, manifest::Node, profile::*, project::*, storage::*, tree::*};

fn setup() -> (tempfile::TempDir, Project<FsStorage>) {
    let d = tempfile::tempdir().unwrap();
    let p = Project::create(FsStorage::new(d.path()), "X").unwrap();
    (d, p)
}

fn folder(p: &Project<FsStorage>, path: &str) -> Id {
    p.manifest()
        .tree
        .iter()
        .find_map(|n| match n {
            Node::Folder(f) if f.path == path => Some(f.id.clone()),
            _ => None,
        })
        .unwrap()
}

/// A character whose header is hand-edited to hold `yaml` in place of its fields.
fn hand_edited(
    yaml: &str,
) -> (
    tempfile::TempDir,
    Project<FsStorage>,
    Id,
    std::path::PathBuf,
) {
    let (d, mut p) = setup();
    let characters = folder(&p, "characters");
    let id = p
        .create_profile(&characters, "Ana", ProfileKind::Character)
        .unwrap();
    let file = d.path().join("characters/ana.md");
    let mut item = p.read_item(&id).unwrap();
    item.header.extra.shift_remove("fields");
    let text = render_markdown_item(&item).replacen(
        "profileKind: character\n",
        &format!("profileKind: character\n{yaml}\n"),
        1,
    );
    std::fs::write(&file, text).unwrap();
    (d, p, id, file)
}

fn facts_of(yaml: &str) -> ProfileFacts {
    let (_d, p, id, _) = hand_edited(yaml);
    profile_facts(&p.read_item(&id).unwrap().header)
}

fn field(label: &str, value: &str) -> ProfileField {
    ProfileField {
        label: label.to_string(),
        value: value.to_string(),
    }
}

fn keys(m: &serde_norway::Value) -> Vec<&str> {
    let m = m.as_mapping().unwrap();
    m.keys().map(|k| k.as_str().unwrap()).collect()
}

#[test]
fn reads_spec_example() {
    let f = parse_markdown_item(include_str!("fixtures/1b-profile.md")).unwrap();
    let facts = profile_facts(&f.header);
    let names = facts.names.unwrap();
    assert_eq!(names.first.as_deref(), Some("Ana"));
    assert_eq!(names.surname.as_deref(), Some("Ferreira"));
    assert_eq!(names.full.as_deref(), Some("Ana Margarida Ferreira"));
    assert_eq!(names.other, vec!["Aninhas"]);
    assert_eq!(
        facts.fields,
        vec![field("Age", "34"), field("Occupation", "Lighthouse keeper")]
    );
    assert!(facts.editable);
}

#[test]
fn numbers_and_missing_values_become_text() {
    let facts = facts_of("fields: [{label: Age, value: 34}, {label: Eyes}]");
    assert_eq!(facts.fields, vec![field("Age", "34"), field("Eyes", "")]);
    assert!(facts.editable);
    let facts = facts_of("names: {first: true, other: 7, nickname: [a]}");
    let names = facts.names.unwrap();
    assert_eq!(names.first.as_deref(), Some("true"));
    assert_eq!(names.other, vec!["7"]);
    assert!(facts.editable);
}

#[test]
fn nulls_read_as_empty_text() {
    let facts = facts_of(
        "names: {first: null, other: null}\nfields: [{label: Age, value: null}, {label: null, value: x}]",
    );
    let names = facts.names.unwrap();
    assert_eq!(names.first.as_deref(), Some(""));
    assert!(names.other.is_empty());
    assert_eq!(facts.fields, vec![field("Age", ""), field("", "x")]);
    assert!(facts.editable);
    // A null `names` or `fields` is present but not a mapping or sequence.
    assert!(!facts_of("names:").editable);
    assert!(!facts_of("fields:").editable);
}

#[test]
fn odd_shapes_are_read_only() {
    for yaml in [
        "fields: Age 34",
        "fields: [Age]",
        "names: Ana",
        "fields: [{label: Age, value: 34, note: x}]",
        "fields: [{label: Age, value: 34, 1: x}]",
        "fields: [{label: [Age], value: 34}]",
        "fields: [{label: Age, value: {years: 34}}]",
        "names: {first: [Ana]}",
        "names: {surname: {a: b}}",
        "names: {full: [Ana]}",
        "names: {other: {a: b}}",
        "names: {other: [Aninhas, [Nina]]}",
    ] {
        let (_d, mut p, id, file) = hand_edited(yaml);
        assert!(
            !profile_facts(&p.read_item(&id).unwrap().header).editable,
            "{yaml}"
        );
        let before = std::fs::read(&file).unwrap();
        let err = p
            .save_profile_facts(&id, None, &[field("Age", "1")])
            .unwrap_err();
        assert_eq!(
            err.to_string(),
            "invalid header: profile facts are not in a form Pulp can edit",
            "{yaml}"
        );
        assert_eq!(std::fs::read(&file).unwrap(), before, "{yaml}");
    }
}

/// Pulp edits names and fields in one-line boxes, which drop line breaks and so join words.
#[test]
fn line_breaks_make_facts_read_only() {
    let mut cases = vec!["fields:\n- label: Looks\n  value: |\n    Tall\n".to_string()];
    for text in ["Tall\\nGrey", "Tall\\r\\nGrey", "Tall\\rGrey", "Tall\\n"] {
        cases.extend([
            format!("names: {{first: \"{text}\"}}"),
            format!("names: {{surname: \"{text}\"}}"),
            format!("names: {{full: \"{text}\"}}"),
            format!("names: {{other: \"{text}\"}}"),
            format!("names: {{other: [Nina, \"{text}\"]}}"),
            format!("fields: [{{label: \"{text}\", value: x}}]"),
            format!("fields: [{{label: Looks, value: \"{text}\"}}]"),
        ]);
    }
    for yaml in cases {
        let (_d, mut p, id, file) = hand_edited(&yaml);
        let facts = profile_facts(&p.read_item(&id).unwrap().header);
        assert!(!facts.editable, "{yaml}");
        // Still there to be shown, breaks and all.
        let shown = serde_norway::to_string(&facts).unwrap();
        assert!(shown.contains("Tall"), "{yaml}");
        let before = std::fs::read(&file).unwrap();
        assert!(
            p.save_profile_facts(&id, None, &[field("Age", "1")])
                .is_err(),
            "{yaml}"
        );
        assert_eq!(std::fs::read(&file).unwrap(), before, "{yaml}");
    }
    let facts = facts_of("fields: [{label: Looks, value: \"Tall\\r\\nGrey\\rEyes\\n\"}]");
    assert_eq!(facts.fields, vec![field("Looks", "Tall\r\nGrey\rEyes\n")]);
}

#[test]
fn a_read_only_profile_still_shows_what_it_can() {
    let facts = facts_of(
        "names: {first: Ana, surname: [x], other: [Aninhas, [y]]}\nfields: [Age, {label: Eyes, value: green, note: x}]",
    );
    let names = facts.names.unwrap();
    assert_eq!(names.first.as_deref(), Some("Ana"));
    assert_eq!(names.surname, None);
    assert_eq!(names.other, vec!["Aninhas"]);
    assert_eq!(facts.fields, vec![field("Eyes", "green")]);
    assert!(!facts.editable);
}

#[test]
fn only_profiles_take_facts() {
    let (d, mut p) = setup();
    let notes = folder(&p, "notes");
    let id = p.create_note(&notes, "N").unwrap();
    let before = std::fs::read(d.path().join("notes/n.md")).unwrap();
    assert!(p.save_profile_facts(&id, None, &[field("a", "b")]).is_err());
    assert_eq!(std::fs::read(d.path().join("notes/n.md")).unwrap(), before);
}

#[test]
fn unknown_name_keys_survive() {
    let mut header = ItemHeader::new_profile("Ana", ProfileKind::Character);
    let mut old = serde_norway::Mapping::new();
    old.insert("first".into(), "Ana".into());
    old.insert("nickname".into(), "Nina".into());
    header.extra.insert("names".into(), old.into());
    let names = ProfileNames {
        first: Some("Ana".into()),
        surname: Some("Reis".into()),
        ..ProfileNames::default()
    };
    set_profile_facts(&mut header, Some(&names), &[]);
    assert_eq!(
        keys(&header.extra["names"]),
        ["first", "nickname", "surname"]
    );
    assert_eq!(header.extra["names"]["nickname"].as_str(), Some("Nina"));

    // Removing a name keeps the order of the others.
    let names = ProfileNames {
        first: Some("  ".into()),
        surname: Some("Reis".into()),
        other: vec!["".into()],
        ..ProfileNames::default()
    };
    set_profile_facts(&mut header, Some(&names), &[]);
    assert_eq!(keys(&header.extra["names"]), ["nickname", "surname"]);

    // `None` leaves the names alone.
    let before = header.extra["names"].clone();
    set_profile_facts(&mut header, None, &[]);
    assert_eq!(header.extra["names"], before);
}

#[test]
fn new_names_go_before_fields_and_blank_rows_are_dropped() {
    let mut header = ItemHeader::new_profile("Ana", ProfileKind::Character);
    let names = ProfileNames {
        full: Some("Ana".into()),
        other: vec!["Nina".into(), " ".into()],
        ..ProfileNames::default()
    };
    let fields = [field("Age", ""), field(" ", ""), field("", "x")];
    set_profile_facts(&mut header, Some(&names), &fields);
    let order: Vec<_> = header.extra.keys().map(String::as_str).collect();
    assert_eq!(order, ["profileKind", "names", "fields"]);
    let facts = profile_facts(&header);
    assert_eq!(facts.fields, vec![field("Age", ""), field("", "x")]);
    assert_eq!(facts.names.unwrap().other, vec!["Nina"]);
}

#[test]
fn clearing_all_names_removes_the_key() {
    let f = parse_markdown_item(include_str!("fixtures/1b-profile.md")).unwrap();
    let mut header = f.header;
    set_profile_facts(&mut header, Some(&ProfileNames::default()), &[]);
    assert!(!header.extra.contains_key("names"));
}

#[test]
fn unknown_profile_kind_is_kept() {
    let (d, mut p) = setup();
    let characters = folder(&p, "characters");
    let mut header = ItemHeader::new_profile("Ana", ProfileKind::Character);
    header.extra.insert("profileKind".into(), "contact".into());
    let id = p.create_item(&characters, header, "").unwrap();
    p.save_profile_facts(&id, None, &[field("Age", "34")])
        .unwrap();
    p.save_body(&id, "Text.\n").unwrap();
    let text = std::fs::read_to_string(d.path().join("characters/ana.md")).unwrap();
    assert!(text.contains("profileKind: contact\n"));
    let tree = p.tree();
    let node = tree.iter().flat_map(|f| &f.children).find(|n| n.id == id);
    assert_eq!(node.unwrap().profile_kind.as_deref(), Some("contact"));
}

#[test]
fn facts_and_body_saves_keep_each_other() {
    let (_d, mut p) = setup();
    let characters = folder(&p, "characters");
    let id = p
        .create_profile(&characters, "Ana", ProfileKind::Character)
        .unwrap();
    p.save_profile_facts(&id, None, &[field("Age", "34")])
        .unwrap();
    p.save_body(&id, "## About\n\nText.\n").unwrap();
    p.save_profile_facts(&id, None, &[field("Age", "35")])
        .unwrap();
    let item = p.read_item(&id).unwrap();
    assert_eq!(profile_facts(&item.header).fields, vec![field("Age", "35")]);
    assert_eq!(item.body, "## About\n\nText.\n");
}

#[test]
fn tree_carries_types_and_roles() {
    let (_d, mut p) = setup();
    let notes = folder(&p, "notes");
    let characters = folder(&p, "characters");
    let note = p.create_note(&notes, "N").unwrap();
    let ana = p
        .create_profile(&characters, "Ana", ProfileKind::Character)
        .unwrap();
    let nested = p.create_folder(Some(&characters), "Notes").unwrap();
    let tree = p.tree();
    let roles: Vec<_> = tree.iter().map(|n| n.role).collect();
    assert_eq!(
        roles,
        [
            Some(FolderRole::Manuscript),
            Some(FolderRole::Characters),
            Some(FolderRole::Places),
            Some(FolderRole::Notes)
        ]
    );
    let all: Vec<&TreeNode> = tree.iter().flat_map(|f| &f.children).collect();
    let by = |id: &Id| *all.iter().find(|n| n.id == *id).unwrap();
    assert_eq!(by(&note).item_type, Some(ItemType::Note));
    assert_eq!(by(&note).profile_kind, None);
    assert_eq!(by(&ana).item_type, Some(ItemType::Profile));
    assert_eq!(by(&ana).profile_kind.as_deref(), Some("character"));
    assert_eq!(by(&nested).role, None);
    assert_eq!(by(&nested).item_type, None);
}

#[test]
fn saved_names_are_read_back_from_the_file() {
    let (d, mut p) = setup();
    let characters = folder(&p, "characters");
    let id = p
        .create_profile(&characters, "Ana", ProfileKind::Character)
        .unwrap();
    let names = ProfileNames {
        first: Some("Ana".into()),
        surname: Some("Reis".into()),
        full: None,
        other: vec!["Aninhas".into()],
    };
    p.save_profile_facts(&id, Some(&names), &[field("Age", "34")])
        .unwrap();
    let text = std::fs::read_to_string(d.path().join("characters/ana.md")).unwrap();
    let item = parse_markdown_item(&text).unwrap();
    assert_eq!(profile_facts(&item.header).names, Some(names));
}

#[test]
fn a_body_save_keeps_read_only_facts() {
    let (_d, mut p, id, _) =
        hand_edited("names: Ana Reis\nfields: [Age, {label: Eyes, value: green, note: x}]");
    let before = p.read_item(&id).unwrap().header;
    assert!(!profile_facts(&before).editable);
    p.save_body(&id, "## About\n\nText.\n").unwrap();
    let item = p.read_item(&id).unwrap();
    assert_eq!(item.header.extra["names"], before.extra["names"]);
    assert_eq!(item.header.extra["fields"], before.extra["fields"]);
    assert_eq!(item.body, "## About\n\nText.\n");
}

/// U+1FEF becomes a backtick once tidied, which YAML can't start a plain value with.
#[test]
fn a_greek_accent_in_a_detail_or_name_never_breaks_the_profile() {
    let (_d, mut p) = setup();
    let characters = folder(&p, "characters");
    let id = p
        .create_profile(&characters, "Ana", ProfileKind::Character)
        .unwrap();
    for c in ['\u{37e}', '\u{1fef}', '\u{212a}'] {
        let tidy = pulp_core::text::normalize_text(&c.to_string());
        for (raw, want) in [
            (format!("{c}ab"), format!("{tidy}ab")),
            (format!("a{c}b"), format!("a{tidy}b")),
            (format!("ab{c}"), format!("ab{tidy}")),
        ] {
            let names = |s: &str| ProfileNames {
                first: Some(s.into()),
                surname: Some(s.into()),
                full: Some(s.into()),
                other: vec![s.into(), "Nina".into()],
            };
            p.save_profile_facts(
                &id,
                Some(&names(&raw)),
                &[field(&raw, "x"), field("y", &raw)],
            )
            .unwrap();
            p.save_body(&id, "Text.\n").unwrap(); // later saves still work
            let facts = profile_facts(&p.read_item(&id).unwrap().header);
            assert_eq!(facts.names, Some(names(&want)));
            assert_eq!(facts.fields, vec![field(&want, "x"), field("y", &want)]);
            assert!(facts.editable);
        }
    }
}
