// SPDX-License-Identifier: MPL-2.0
//! A 1a build reads the notes and profiles written today, and writes them back unchanged.
use pulp_core::{header::ProfileKind, manifest::Node, profile::*, project::*, storage::*};

#[allow(dead_code)]
#[path = "frozen/header_1a.rs"]
mod one_a;

#[test]
fn a_1a_build_reads_and_keeps_todays_notes_and_profiles() {
    let dir = tempfile::tempdir().unwrap();
    let mut p = Project::create(FsStorage::new(dir.path()), "X").unwrap();
    let folder = p
        .manifest()
        .tree
        .iter()
        .find_map(|n| match n {
            Node::Folder(f) if f.path == "notes" => Some(f.id.clone()),
            _ => None,
        })
        .unwrap();

    let note = p.create_note(&folder, "Trip").unwrap();
    p.save_body(&note, "- [x] Pack\n- [ ] Leave\n").unwrap();
    let names = ProfileNames {
        first: Some("Ana".into()),
        surname: Some("Reis".into()),
        full: Some("Ana Rita Reis".into()),
        other: vec!["Aninhas".into()],
    };
    let fields = [ProfileField {
        label: "Phone".into(),
        value: "+351912".into(),
    }];
    for (kind, title, names) in [
        (ProfileKind::Character, "Ana", Some(&names)),
        (ProfileKind::Place, "Porto", None),
        (ProfileKind::Item, "Lamp", None),
    ] {
        let id = p.create_profile(&folder, title, kind).unwrap();
        p.save_profile_facts(&id, names, &fields).unwrap();
        p.save_body(&id, "## About\n\nText.\n").unwrap();
    }

    for (file, item_type) in [
        ("trip.md", one_a::ItemType::Note),
        ("ana.md", one_a::ItemType::Profile),
        ("porto.md", one_a::ItemType::Profile),
        ("lamp.md", one_a::ItemType::Profile),
    ] {
        let text = std::fs::read_to_string(dir.path().join("notes").join(file)).unwrap();
        // A higher number would make a 1a build refuse the file.
        assert!(text.contains("\nminReader: 1\n"), "{file}");
        let read = one_a::parse_markdown_item(&text).unwrap();
        assert_eq!(read.header.item_type, item_type, "{file}");
        assert_eq!(one_a::render_markdown_item(&read), text, "{file}");
    }
}
