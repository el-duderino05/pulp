// SPDX-License-Identifier: MPL-2.0
use pulp_core::{
    content::IndexedItem, header::*, history::*, id::Id, manifest::Node, profile::*, project::*,
    storage::*, tree::NodeKind,
};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// `FsStorage` that counts reads, fails chosen calls, and deletes what is
/// discarded, so the tests do not depend on a desktop trash.
struct Rigged {
    inner: FsStorage,
    root: PathBuf,
    reads: RefCell<HashMap<String, usize>>,
    fail_manifest: Cell<bool>,
    /// Which of the coming item writes fail, counted from 0.
    fail_item_writes: RefCell<Range<usize>>,
    item_writes: Cell<usize>,
    /// The last item written, whether it stayed or not.
    last_item: RefCell<Vec<u8>>,
    fail_trash_entry: Cell<bool>,
    /// How many more renames succeed.
    renames_left: Cell<usize>,
}

impl Rigged {
    fn new(root: &Path) -> Rigged {
        Rigged {
            inner: FsStorage::new(root),
            root: root.to_path_buf(),
            reads: RefCell::default(),
            fail_manifest: Cell::new(false),
            fail_item_writes: RefCell::new(0..0),
            item_writes: Cell::new(0),
            last_item: RefCell::default(),
            fail_trash_entry: Cell::new(false),
            renames_left: Cell::new(usize::MAX),
        }
    }

    fn fail_item_writes(&self, which: Range<usize>) {
        self.item_writes.set(0);
        *self.fail_item_writes.borrow_mut() = which;
    }
}

fn injected(p: &RelPath) -> StorageError {
    StorageError::Io(p.clone(), "injected".into())
}

impl Storage for Rigged {
    fn read(&self, p: &RelPath) -> Result<Vec<u8>, StorageError> {
        *self
            .reads
            .borrow_mut()
            .entry(p.as_str().to_string())
            .or_default() += 1;
        self.inner.read(p)
    }
    fn write_atomic(&self, p: &RelPath, data: &[u8]) -> Result<(), StorageError> {
        if self.fail_manifest.get() && p.as_str() == MANIFEST_FILE {
            return Err(injected(p));
        }
        if self.fail_trash_entry.get() && p.file_name() == "entry.json" {
            return Err(injected(p));
        }
        if p.as_str().ends_with(".md") {
            *self.last_item.borrow_mut() = data.to_vec();
            let n = self.item_writes.get();
            self.item_writes.set(n + 1);
            if self.fail_item_writes.borrow().contains(&n) {
                return Err(injected(p));
            }
        }
        self.inner.write_atomic(p, data)
    }
    fn list(&self, dir: &RelPath) -> Result<Vec<Entry>, StorageError> {
        self.inner.list(dir)
    }
    fn create_dir_all(&self, p: &RelPath) -> Result<(), StorageError> {
        self.inner.create_dir_all(p)
    }
    fn rename(&self, from: &RelPath, to: &RelPath) -> Result<(), StorageError> {
        let Some(left) = self.renames_left.get().checked_sub(1) else {
            return Err(injected(from));
        };
        self.renames_left.set(left);
        self.inner.rename(from, to)
    }
    fn remove_file(&self, p: &RelPath) -> Result<(), StorageError> {
        self.inner.remove_file(p)
    }
    fn remove_dir(&self, p: &RelPath) -> Result<(), StorageError> {
        self.inner.remove_dir(p)
    }
    fn exists(&self, p: &RelPath) -> bool {
        self.inner.exists(p)
    }
    fn discard(&self, p: &RelPath) -> Result<(), StorageError> {
        std::fs::remove_dir_all(self.root.join(p.as_str()))
            .map_err(|e| StorageError::Io(p.clone(), e.to_string()))
    }
}

fn setup() -> (tempfile::TempDir, Project<Rigged>, Id) {
    let d = tempfile::tempdir().unwrap();
    let p = Project::create(Rigged::new(d.path()), "X").unwrap();
    let ms = top(&p, 0);
    (d, p, ms)
}

fn top<S: Storage>(p: &Project<S>, i: usize) -> Id {
    match &p.manifest().tree[i] {
        Node::Folder(f) => f.id.clone(),
        _ => unreachable!(),
    }
}

/// `ids` are all the items ever made, so an entry left behind is seen too.
#[track_caller]
fn assert_fresh(d: &Path, p: &Project<Rigged>, ids: &[&Id]) {
    let (fresh, _) = Project::open(FsStorage::new(d)).unwrap();
    let in_trees = [p.manifest().item_ids(), fresh.manifest().item_ids()].concat();
    for id in ids.iter().copied().chain(&in_trees) {
        assert_eq!(p.content(id), fresh.content(id), "{id}");
        assert_eq!(p.content(id).is_some(), p.path_of(id).is_some(), "{id}");
    }
}

fn body_of(p: &Project<Rigged>, id: &Id) -> String {
    let blocks = &p.content(id).unwrap().body.blocks;
    let texts: Vec<_> = blocks.iter().map(|b| b.text.as_str()).collect();
    texts.join("|")
}

fn names(first: &str, surname: &str, full: &str, other: &[&str]) -> ProfileNames {
    let some = |s: &str| Some(s.to_string());
    ProfileNames {
        first: some(first),
        surname: some(surname),
        full: some(full),
        other: other.iter().map(|s| s.to_string()).collect(),
    }
}

#[test]
fn stays_equal_to_a_fresh_open() {
    let (d, mut p, ms) = setup();
    let d = d.path();
    let (people, notes) = (top(&p, 1), top(&p, 3));

    let doc = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
    assert_fresh(d, &p, &[&doc]);
    let note = p.create_note(&notes, "Idea").unwrap();
    assert_fresh(d, &p, &[&doc, &note]);
    let ana = p
        .create_profile(&people, "Ana", ProfileKind::Character)
        .unwrap();
    let all = [&doc, &note, &ana];
    assert_fresh(d, &p, &all);
    assert_eq!(p.content(&ana).unwrap().item_type, ItemType::Profile);

    p.save_body(&doc, &format!("# One\n\nSee [Ana](pulp:{ana}).\n"))
        .unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(body_of(&p, &doc), "One|See Ana.");
    assert_eq!(p.content(&doc).unwrap().body.links.len(), 1);

    let fields = [ProfileField {
        label: "Age".into(),
        value: "30".into(),
    }];
    p.save_profile_facts(&ana, Some(&names("Ana", "Reis", "", &[])), &fields)
        .unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(p.content(&ana).unwrap().fields, fields);

    p.rename_item(&doc, "The Arrival").unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(p.content(&doc).unwrap().title, "The Arrival");

    let part = p.create_folder(Some(&ms), "Part").unwrap();
    p.move_item(&doc, Some(&part), 0).unwrap();
    assert_fresh(d, &p, &all);
    p.rename_folder(&part, "Part One").unwrap();
    assert_fresh(d, &p, &all);

    let entry = p.trash_item(&note).unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(p.content(&note), None);
    p.restore_from_trash(&entry).unwrap();
    assert_fresh(d, &p, &all);
    assert!(p.content(&note).is_some());

    let entry = p.trash_folder(&part).unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(p.content(&doc), None);
    p.restore_from_trash(&entry).unwrap();
    assert_fresh(d, &p, &all);
    assert!(p.content(&doc).is_some());

    let item = HistoryTarget::Item(doc.clone());
    let snap = p.snapshot(item.clone(), SnapshotReason::Close).unwrap();
    p.save_body(&doc, "later\n").unwrap();
    p.restore_snapshot(&item, &snap).unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(body_of(&p, &doc), "One|See Ana.");
    let snap = p
        .snapshot(HistoryTarget::Manifest, SnapshotReason::Close)
        .unwrap();
    p.restore_snapshot(&HistoryTarget::Manifest, &snap).unwrap();
    assert_fresh(d, &p, &all);

    let group = p
        .begin_operation("Edit", &[doc.clone(), note.clone()])
        .unwrap();
    p.save_body(&doc, "changed\n").unwrap();
    p.rename_item(&note, "Other").unwrap();
    assert_fresh(d, &p, &all);
    p.undo_operation(&group).unwrap();
    assert_fresh(d, &p, &all);
    assert_eq!(body_of(&p, &doc), "One|See Ana.");
    assert_eq!(p.content(&note).unwrap().title, "Idea");

    let entry = p.trash_item(&note).unwrap();
    p.delete_from_trash(&entry).unwrap();
    assert_fresh(d, &p, &all);
    p.trash_item(&ana).unwrap();
    p.empty_trash().unwrap();
    assert_fresh(d, &p, &all);
}

/// The file of an item in the tree goes missing and its trashed copy comes back.
#[test]
fn an_item_put_back_in_place_of_a_missing_file_is_read_again() {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "A", DocKind::Prose).unwrap();
    p.save_body(&id, "old\n").unwrap();
    let live = d.path().join("manuscript/a.md");
    let old = std::fs::read(&live).unwrap();
    let entry = p.trash_item(&id).unwrap();
    std::fs::write(&live, &old).unwrap();
    let (mut p, _) = Project::open(Rigged::new(d.path())).unwrap();
    p.save_body(&id, "new\n").unwrap();
    std::fs::remove_file(&live).unwrap();
    p.restore_from_trash(&entry).unwrap();
    assert_eq!(body_of(&p, &id), "old");
    assert_fresh(d.path(), &p, &[&id]);
}

#[test]
fn a_failed_change_leaves_the_index_as_it_was() {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "A", DocKind::Prose).unwrap();
    p.save_body(&id, "text\n").unwrap();
    let before = p.content(&id).cloned();
    assert!(before.is_some());
    let entries = p.entries();
    p.storage().fail_manifest.set(true);
    assert!(p.create_note(&ms, "B").is_err());
    // All of it: the note is in no tree, so only its own id can show that it was left behind.
    let written = String::from_utf8(p.storage().last_item.borrow().clone()).unwrap();
    let note = written.lines().find_map(|l| l.strip_prefix("id: "));
    let note = Id::parse(note.unwrap()).unwrap();
    assert_ne!(note, id);
    assert_eq!(p.content(&note), None);
    assert_eq!(p.entries(), entries);
    assert_eq!(p.content(&id).cloned(), before);
    assert!(p.trash_item(&id).is_err());
    assert_eq!(p.content(&id).cloned(), before);
    p.storage().fail_manifest.set(false);
    assert_fresh(d.path(), &p, &[&id]);
}

/// The manifest cannot be saved, and then the files cannot be put back.
#[test]
fn a_file_stuck_in_the_trash_is_not_in_the_index() {
    for whole_folder in [false, true] {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let id = p.create_document(&part, "A", DocKind::Prose).unwrap();
        p.storage().fail_manifest.set(true);
        p.storage().renames_left.set(1);
        let r = if whole_folder {
            p.trash_folder(&part)
        } else {
            p.trash_item(&id)
        };
        assert!(r.is_err());
        let (fresh, _) = Project::open(FsStorage::new(d.path())).unwrap();
        assert_eq!(fresh.content(&id), None);
        assert_eq!(p.content(&id), None);
    }
}

/// The trash cannot take the files in, and then they cannot be put back.
#[test]
fn a_file_left_half_way_to_the_trash_is_not_in_the_index() {
    for whole_folder in [false, true] {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let id = p.create_document(&part, "A", DocKind::Prose).unwrap();
        p.storage().fail_trash_entry.set(true);
        p.storage().renames_left.set(1);
        let r = if whole_folder {
            p.trash_folder(&part)
        } else {
            p.trash_item(&id)
        };
        assert!(r.is_err());
        let (fresh, _) = Project::open(FsStorage::new(d.path())).unwrap();
        assert_eq!(fresh.content(&id), None);
        assert_eq!(p.content(&id), None);
    }
}

fn two_edited_items() -> (tempfile::TempDir, Project<Rigged>, [Id; 2], Id) {
    let (d, mut p, ms) = setup();
    let a = p.create_document(&ms, "A", DocKind::Prose).unwrap();
    let b = p.create_document(&ms, "B", DocKind::Prose).unwrap();
    let group = p.begin_operation("Edit", &[a.clone(), b.clone()]).unwrap();
    p.save_body(&a, "a2\n").unwrap();
    p.save_body(&b, "b2\n").unwrap();
    (d, p, [a, b], group)
}

#[test]
fn a_failed_undo_leaves_the_index_matching_the_files() {
    let (d, mut p, [a, b], group) = two_edited_items();
    p.storage().fail_item_writes(1..2);
    assert!(p.undo_operation(&group).is_err());
    assert_eq!(body_of(&p, &a), "a2");
    assert_fresh(d.path(), &p, &[&a, &b]);
}

#[test]
fn an_undo_that_cannot_be_rolled_back_leaves_the_index_matching_the_files() {
    let (d, mut p, [a, b], group) = two_edited_items();
    p.storage().fail_item_writes(1..usize::MAX);
    assert!(p.undo_operation(&group).is_err());
    assert_eq!(body_of(&p, &a), "");
    assert_eq!(body_of(&p, &b), "b2");
    assert_fresh(d.path(), &p, &[&a, &b]);
}

#[test]
fn opening_reads_no_item_twice() {
    let (d, mut p, ms) = setup();
    let part = p.create_folder(Some(&ms), "Part").unwrap();
    p.create_document(&ms, "A", DocKind::Prose).unwrap();
    p.create_document(&part, "B", DocKind::Prose).unwrap();
    p.create_note(&top(&p, 3), "C").unwrap();
    let (p, _) = Project::open(Rigged::new(d.path())).unwrap();
    p.opened_tree();
    let reads = p.storage().reads.borrow();
    let items: Vec<_> = reads.iter().filter(|(k, _)| k.ends_with(".md")).collect();
    assert_eq!(items.len(), 3);
    assert!(items.iter().all(|(_, n)| **n == 1), "{items:?}");
}

#[test]
fn a_copy_given_a_new_id_is_indexed_under_it() {
    let (d, mut p, ms) = setup();
    let id = p.create_document(&ms, "A", DocKind::Prose).unwrap();
    p.save_body(&id, "first\n").unwrap();
    let (a, b) = (
        d.path().join("manuscript/a.md"),
        d.path().join("notes/b.md"),
    );
    let text = std::fs::read_to_string(&a).unwrap();
    std::fs::write(&b, text.replace("first", "second")).unwrap();
    for (path, secs) in [(&a, 1_700_000_000), (&b, 1_700_000_100)] {
        let f = std::fs::OpenOptions::new().write(true).open(path).unwrap();
        f.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(secs))
            .unwrap();
    }
    let (p, report) = Project::open(Rigged::new(d.path())).unwrap();
    let copy = &report.copies_reassigned[0].1;
    assert_eq!(p.content(&id).unwrap().title, "A");
    assert_eq!(body_of(&p, &id), "first");
    assert_eq!(p.content(copy).unwrap().title, "A (copy)");
    assert_eq!(body_of(&p, copy), "second");
}

#[test]
fn opened_tree_matches_tree() {
    let (d, mut p, ms) = setup();
    let part = p.create_folder(Some(&ms), "Part").unwrap();
    p.create_document(&part, "Scene", DocKind::Prose).unwrap();
    let gone = p.create_document(&ms, "Gone", DocKind::Prose).unwrap();
    let people = top(&p, 1);
    p.create_profile(&people, "Ana", ProfileKind::Character)
        .unwrap();
    let mut header = ItemHeader::new_profile("Ship", ProfileKind::Character);
    let kind = header.extra.get_mut("profileKind").unwrap();
    *kind = "vessel".into();
    p.create_item(&people, header, "").unwrap();
    std::fs::remove_file(d.path().join(p.path_of(&gone).unwrap().as_str())).unwrap();

    let (p, _) = Project::open(FsStorage::new(d.path())).unwrap();
    let tree = p.opened_tree();
    assert_eq!(tree, p.tree());
    let kinds: Vec<_> = tree[0].children.iter().map(|n| n.kind).collect();
    assert!(kinds.contains(&NodeKind::Missing) && kinds.contains(&NodeKind::Folder));
    let ship = &tree[1].children[1];
    assert_eq!(ship.profile_kind.as_deref(), Some("vessel"));
}

#[test]
fn names_are_listed_in_order_without_repeats_or_blanks() {
    let of = |n: &ProfileNames| {
        let mut header = ItemHeader::new_profile("Ana", ProfileKind::Character);
        set_profile_facts(&mut header, Some(n), &[]);
        let body = String::new();
        IndexedItem::new(&ItemFile { header, body }).names
    };
    assert_eq!(
        of(&names("Ana", "Reis", "Ana Maria Reis", &["Nita", "Ana"])),
        ["Ana Maria Reis", "Ana Reis", "Ana", "Reis", "Nita"]
    );
    assert_eq!(of(&names("Ana", " ", "", &[])), ["Ana"]);
    assert!(of(&names("", "", "", &[])).is_empty());
}
