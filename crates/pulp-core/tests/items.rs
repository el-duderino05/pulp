// SPDX-License-Identifier: MPL-2.0
use pulp_core::{header::*, manifest::Node, project::*, storage::*};

fn setup() -> (tempfile::TempDir, Project<FsStorage>, pulp_core::id::Id) {
    let d = tempfile::tempdir().unwrap();
    let p = Project::create(FsStorage::new(d.path()), "X").unwrap();
    let ms = match &p.manifest().tree[0] {
        Node::Folder(f) => f.id.clone(),
        _ => unreachable!(),
    };
    (d, p, ms)
}

#[test]
fn create_document_writes_file_header_and_manifest_entry() {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
    assert_eq!(p.path_of(&id).unwrap().as_str(), "manuscript/arrival.md");
    assert!(d.path().join("manuscript/arrival.md").is_file());
    assert_eq!(p.read_item(&id).unwrap().header.title, "Arrival");
    assert_eq!(p.manifest().item_ids(), vec![id]);
}

#[test]
fn case_and_accent_variants_get_distinct_files() {
    let (_d, mut p, ms) = setup();
    let a = p.create_document(&ms, "Ana", DocKind::Prose).unwrap();
    let b = p.create_document(&ms, "ana", DocKind::Prose).unwrap();
    let c = p.create_document(&ms, "Aná", DocKind::Prose).unwrap();
    let names: Vec<_> = [a, b, c]
        .iter()
        .map(|i| p.path_of(i).unwrap().as_str().to_string())
        .collect();
    assert_eq!(
        names,
        vec![
            "manuscript/ana.md",
            "manuscript/ana-2.md",
            "manuscript/ana-3.md"
        ]
    );
}

#[test]
fn save_body_normalises_text_and_keeps_unknown_header_keys() {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
    let f = d.path().join("manuscript/arrival.md");
    let raw =
        std::fs::read_to_string(&f)
            .unwrap()
            .replacen("---\n", "---\nfutureKey: keep me\n", 1);
    std::fs::write(&f, raw).unwrap();
    p.save_body(&id, "Line 1\r\nAc\u{0327}a\u{0303}o\r\n")
        .unwrap();
    let out = std::fs::read_to_string(&f).unwrap();
    assert!(out.ends_with("---\nLine 1\nAção\n"));
    assert!(out.contains("futureKey: keep me"));
}

/// A document whose file is `make(id)`, as another app might have left it.
fn hand_written(
    make: impl Fn(&str) -> String,
) -> (
    tempfile::TempDir,
    Project<FsStorage>,
    pulp_core::id::Id,
    String,
) {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
    let text = make(id.as_str());
    std::fs::write(d.path().join("manuscript/arrival.md"), &text).unwrap();
    (d, p, id, text)
}

fn on_disk(d: &tempfile::TempDir) -> String {
    String::from_utf8(std::fs::read(d.path().join("manuscript/arrival.md")).unwrap()).unwrap()
}

/// Comments, odd quoting and spacing, numbers YAML would respell, unknown keys
/// between known ones, and decomposed accents (one of them, U+1FEF, becomes a
/// backtick once tidied, which YAML can't start a plain value with).
fn odd_header(id: &str) -> String {
    format!(
        "---\n# Made by hand\ntitle:   \"Arrival\"   # the first one\nversion: 1.10\nformat: 1\nminReader: 1\n\nid: '{id}'\ntype: document\nkind: prose\nlabels: [ 'a',  \"b\" ]\nsynopsis: >-\n  Folded\n  text\ncafe\u{301}: Joa\u{303}o\naccent: \u{1fef}x\nnested: {{ on: yes, hex: 0x1F }}\ncreated: 2026-11-06T17:00:00Z\n---\n"
    )
}

#[test]
fn save_body_leaves_the_header_exactly_as_written() {
    type Shape = (&'static str, fn(String) -> String);
    let shapes: [Shape; 4] = [
        ("LF", |h| h),
        ("CRLF", |h| h.replace('\n', "\r\n")),
        ("CR", |h| h.replace('\n', "\r")),
        ("BOM", |h| format!("\u{feff}{h}")),
    ];
    for (name, shape) in shapes {
        let (d, mut p, id, text) =
            hand_written(|id| shape(format!("{}Old text.\n", odd_header(id))));
        let head = &text[..text.rfind("Old text.").unwrap()];
        let before = p.read_item(&id).unwrap().header;
        for body in ["New.\n", "---\ntitle: Not a header\n---\n", "", "Last.\n"] {
            p.save_body(&id, body).unwrap();
            assert_eq!(on_disk(&d), format!("{head}{body}"), "{name} {body:?}");
            let item = p.read_item(&id).unwrap();
            assert_eq!(item.header, before, "{name}");
            assert_eq!(item.body, body, "{name}");
        }
    }
}

/// Without a line break after it, the closing line would swallow the text. A
/// lone CR would join a blank first line to make one CRLF, and lose it.
#[test]
fn save_body_never_runs_the_header_into_the_text() {
    for (end, body, want) in [
        ("---", "Text.\n", "---\nText.\n"),
        ("---", "", "---"),
        ("---\r", "\nText.\n", "---\r\n\nText.\n"),
        ("---\r", "Text.\n", "---\rText.\n"),
    ] {
        let (d, mut p, id, text) =
            hand_written(|id| format!("{}{end}", odd_header(id).strip_suffix("---\n").unwrap()));
        let head = text.strip_suffix(end).unwrap();
        for _ in 0..2 {
            p.save_body(&id, body).unwrap();
            assert_eq!(on_disk(&d), format!("{head}{want}"), "{end:?} {body:?}");
            assert_eq!(p.read_item(&id).unwrap().body, body, "{end:?}");
        }
    }
}

#[test]
fn save_body_never_writes_to_a_file_it_cannot_read() {
    let (d, mut p, id, text) = hand_written(|id| format!("{}Text.\n", odd_header(id)));
    let mut not_utf8 = text.clone().into_bytes();
    not_utf8.push(0xff);
    let newer = text.replace("minReader: 1\n", "minReader: 99\n");
    for bytes in [newer.into_bytes(), not_utf8] {
        let f = d.path().join("manuscript/arrival.md");
        std::fs::write(&f, &bytes).unwrap();
        assert!(p.save_body(&id, "New.\n").is_err());
        assert_eq!(std::fs::read(&f).unwrap(), bytes);
    }
}

#[test]
fn a_new_title_still_rewrites_the_header_and_keeps_its_values() {
    let (d, mut p, id, _) = hand_written(|id| format!("{}Text.\n", odd_header(id)));
    p.rename_item(&id, "Arrival!").unwrap();
    let text = on_disk(&d);
    assert!(text.starts_with("---\nformat: 1\nminReader: 1\n"), "{text}");
    assert!(text.ends_with("---\nText.\n"), "{text}");
    let item = p.read_item(&id).unwrap();
    assert_eq!(item.header.title, "Arrival!");
    assert_eq!(item.header.extra["caf\u{e9}"], "Jo\u{e3}o");
}

#[test]
fn rename_item_renames_file_and_carries_companions() {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
    std::fs::write(d.path().join("manuscript/arrival.comments.json"), "[]").unwrap();
    let new_path = p.rename_item(&id, "The Arrival").unwrap();
    assert_eq!(new_path.as_str(), "manuscript/the-arrival.md");
    assert!(!d.path().join("manuscript/arrival.md").exists());
    assert!(
        d.path()
            .join("manuscript/the-arrival.comments.json")
            .is_file()
    );
    assert_eq!(p.read_item(&id).unwrap().header.title, "The Arrival");
}

#[test]
fn folders_create_rename_and_items_move_between_them() {
    let (d, mut p, ms) = setup();
    let part = p.create_folder(Some(&ms), "Part One").unwrap();
    assert!(d.path().join("manuscript/part-one").is_dir());
    let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
    p.move_item(&id, Some(&part), 0).unwrap();
    assert_eq!(
        p.path_of(&id).unwrap().as_str(),
        "manuscript/part-one/arrival.md"
    );
    p.rename_folder(&part, "Part I").unwrap();
    assert_eq!(
        p.path_of(&id).unwrap().as_str(),
        "manuscript/part-i/arrival.md"
    );
    assert!(d.path().join("manuscript/part-i/arrival.md").is_file());
}

#[test]
fn unknown_ids_are_reported() {
    let (_d, p, _ms) = setup();
    assert!(matches!(
        p.read_item(&pulp_core::id::Id::new()),
        Err(ProjectError::NotFound(_))
    ));
}

#[test]
fn create_profile_writes_sections_and_header() {
    let (_d, mut p, ms) = setup();
    let id = p
        .create_profile(&ms, "Untitled place", ProfileKind::Place)
        .unwrap();
    assert_eq!(
        p.path_of(&id).unwrap().as_str(),
        "manuscript/untitled-place.md"
    );
    assert_eq!(
        p.read_item(&id).unwrap().body,
        profile_body(ProfileKind::Place)
    );
    assert!(p.manifest().item_ids().contains(&id));
}

#[test]
fn create_note_is_empty_note() {
    let (_d, mut p, ms) = setup();
    let id = p.create_note(&ms, "Harbour research").unwrap();
    let f = p.read_item(&id).unwrap();
    assert_eq!(f.header.item_type, ItemType::Note);
    assert_eq!(f.header.kind, None);
    assert_eq!(f.body, "");
}

#[test]
fn profiles_and_notes_are_found_on_reopen() {
    let (d, mut p, ms) = setup();
    p.create_note(&ms, "Note").unwrap();
    p.create_profile(&ms, "Ana", ProfileKind::Character)
        .unwrap();
    let (_, report) = Project::open(FsStorage::new(d.path())).unwrap();
    assert!(report.missing.is_empty());
    assert!(report.found.is_empty());
}
