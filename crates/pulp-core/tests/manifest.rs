// SPDX-License-Identifier: MPL-2.0
use pulp_core::{
    brand::MANIFEST_FILE, id::Id, manifest::*, project::Project, schema::*, storage::FsStorage,
};

#[test]
fn new_manifest_has_defaults() {
    let m = Manifest::new("The Storm");
    assert_eq!(m.statuses, vec!["Idea", "Draft", "Revised", "Final"]);
    match &m.tree[0] {
        Node::Folder(f) => {
            assert_eq!(f.title, "Manuscript");
            assert_eq!(f.path, "manuscript");
        }
        _ => panic!("first node must be the Manuscript folder"),
    }
}

#[test]
fn json_is_pretty_with_trailing_newline_and_round_trips() {
    let m = Manifest::new("The Storm");
    let j = m.to_json();
    assert!(j.ends_with("}\n"));
    assert!(j.contains("\n  \"format\": 1"));
    assert!(j.contains("\"minReader\": 1"));
    assert_eq!(Manifest::load(&j).unwrap().to_json(), j);
}

#[test]
fn unknown_keys_survive_load_and_save() {
    let mut v: serde_json::Value = serde_json::from_str(&Manifest::new("X").to_json()).unwrap();
    v["futureTopKey"] = serde_json::json!({"a": 1});
    v["tree"][0]["futureFolderKey"] = serde_json::json!(true);
    let out = Manifest::load(&serde_json::to_string(&v).unwrap())
        .unwrap()
        .to_json();
    assert!(out.contains("futureTopKey"));
    assert!(out.contains("futureFolderKey"));
}

#[test]
fn insert_find_and_remove_items() {
    let mut m = Manifest::new("X");
    let folder = match &m.tree[0] {
        Node::Folder(f) => f.id.clone(),
        _ => unreachable!(),
    };
    let (a, b) = (Id::new(), Id::new());
    m.insert_item(Some(&folder), a.clone(), None).unwrap();
    m.insert_item(Some(&folder), b.clone(), Some(0)).unwrap();
    assert_eq!(m.item_ids(), vec![b.clone(), a.clone()]);
    assert_eq!(m.parent_of(&a), Some((Some(folder.clone()), 1)));
    assert!(m.remove_node(&b).is_some());
    assert_eq!(m.item_ids(), vec![a]);
}

#[test]
fn schemas_accept_valid_and_reject_invalid() {
    let good: serde_json::Value = serde_json::from_str(&Manifest::new("X").to_json()).unwrap();
    assert!(validate(SchemaKind::Manifest, &good).is_ok());
    let mut bad = good.clone();
    bad.as_object_mut().unwrap().remove("id");
    assert!(validate(SchemaKind::Manifest, &bad).is_err());
}

#[test]
fn too_new_manifest_is_refused() {
    let mut v: serde_json::Value = serde_json::from_str(&Manifest::new("X").to_json()).unwrap();
    v["minReader"] = serde_json::json!(2);
    assert!(Manifest::load(&serde_json::to_string(&v).unwrap()).is_err());
}

#[test]
fn new_manifest_has_four_folders() {
    let (titles, paths): (Vec<_>, Vec<_>) = Manifest::new("X")
        .tree
        .iter()
        .map(|n| match n {
            Node::Folder(f) => (f.title.clone(), f.path.clone()),
            _ => panic!("only folders at the top level"),
        })
        .unzip();
    assert_eq!(titles, ["Manuscript", "Characters", "Places", "Notes"]);
    assert_eq!(paths, ["manuscript", "characters", "places", "notes"]);
}

#[test]
fn create_makes_the_folders_on_disk() {
    let d = tempfile::tempdir().unwrap();
    Project::create(FsStorage::new(d.path()), "X").unwrap();
    assert!(d.path().join("characters").is_dir());
    assert!(d.path().join("places").is_dir());
}

#[test]
fn open_does_not_add_folders_to_old_projects() {
    let d = tempfile::tempdir().unwrap();
    let mut old = Manifest::new("X");
    old.tree.truncate(1);
    let bytes = old.to_json().into_bytes();
    std::fs::write(d.path().join(MANIFEST_FILE), &bytes).unwrap();
    for dir in ["manuscript", ".history", ".trash", ".templates"] {
        std::fs::create_dir(d.path().join(dir)).unwrap();
    }
    let (p, report) = Project::open(FsStorage::new(d.path())).unwrap();
    assert_eq!(p.manifest().tree.len(), 1);
    assert_eq!(std::fs::read(d.path().join(MANIFEST_FILE)).unwrap(), bytes);
    assert!(!d.path().join("characters").exists());
    assert!(!d.path().join("places").exists());
    assert!(report.recreated_dirs.is_empty());
}
