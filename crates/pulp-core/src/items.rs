// SPDX-License-Identifier: MPL-2.0
//! Item and folder operations.

use std::collections::HashMap;

use unicode_normalization::UnicodeNormalization;

use crate::brand::MANIFEST_FILE;
use crate::filename::{slugify, unique_name};
use crate::header::{
    DocKind, HeaderError, ItemFile, ItemHeader, ItemType, ProfileKind, parse_markdown_item,
    profile_body, render_markdown_item, replace_body,
};
use crate::id::Id;
use crate::manifest::{FolderNode, Manifest, Node};
use crate::profile::{ProfileField, ProfileNames, profile_facts, set_profile_facts};
use crate::project::{Project, ProjectError};
use crate::storage::{ErrorCause, RelPath, Storage};
use crate::text::normalize_text;
use crate::version::check_readable;

type Moves = Vec<(RelPath, RelPath)>;
pub(crate) type Snapshot = (Manifest, HashMap<Id, RelPath>);

/// The files that can sit next to a document and travel with it:
/// `<stem>.comments.json` and `<file>.meta.json`. Callers keep only those
/// that exist.
pub fn companions_of(path: &RelPath) -> Vec<RelPath> {
    let dir = path.parent().unwrap_or_else(RelPath::root);
    let file = path.file_name();
    let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
    vec![
        dir.join(&format!("{stem}.comments.json")),
        dir.join(&format!("{file}.meta.json")),
    ]
}

/// Case-insensitive, NFC form used to compare names.
fn fold(name: &str) -> String {
    name.nfc().collect::<String>().to_uppercase().to_lowercase()
}

/// True when two paths name the same place once both are in NFC (R65).
/// Names on disk keep their own form; only comparisons normalise.
pub(crate) fn same_path(a: &str, b: &str) -> bool {
    a == b || normalize_text(a) == normalize_text(b)
}

/// What follows `prefix` in `p` when `p` starts with it by whole segments,
/// compared with `same_path` (`""` when `p` is `prefix`). The rest is
/// returned exactly as it is in `p`.
pub(crate) fn path_rest<'a>(p: &'a str, prefix: &str) -> Option<&'a str> {
    let n = prefix.split('/').count();
    let mut slashes = 0;
    let mut cut = p.len();
    for (i, b) in p.bytes().enumerate() {
        if b == b'/' {
            slashes += 1;
            if slashes == n {
                cut = i;
                break;
            }
        }
    }
    if slashes + 1 < n {
        return None;
    }
    let rest = if cut < p.len() { &p[cut + 1..] } else { "" };
    same_path(&p[..cut], prefix).then_some(rest)
}

/// `p` with the whole-segment prefix `old` swapped for `new`, if it has it.
pub(crate) fn reprefix(p: &str, old: &str, new: &str) -> Option<String> {
    match path_rest(p, old)? {
        "" => Some(new.to_string()),
        rest => Some(format!("{new}/{rest}")),
    }
}

pub(crate) fn repath_folders(nodes: &mut [Node], old: &str, new: &str) {
    for n in nodes {
        if let Node::Folder(f) = n {
            if let Some(p) = reprefix(&f.path, old, new) {
                f.path = p;
            }
            repath_folders(&mut f.children, old, new);
        }
    }
}

fn item_text(bytes: &[u8]) -> Result<&str, HeaderError> {
    std::str::from_utf8(bytes)
        .map_err(|_| HeaderError::Invalid("the file is not valid UTF-8".to_string()))
}

/// Parses item file bytes and checks that they hold `id` and can be read by
/// this version.
pub(crate) fn parse_verified(id: &Id, bytes: &[u8]) -> Result<ItemFile, ProjectError> {
    let item = parse_markdown_item(item_text(bytes)?)?;
    if item.header.id != *id {
        return Err(ProjectError::NotFound(id.clone()));
    }
    check_readable(item.header.min_reader)?;
    Ok(item)
}

impl<S: Storage> Project<S> {
    /// Reads the item and checks that the indexed file still holds it.
    pub fn read_item(&self, id: &Id) -> Result<ItemFile, ProjectError> {
        Ok(self.read_verified(id)?.1)
    }

    /// Creates an empty document in `folder`.
    pub fn create_document(
        &mut self,
        folder: &Id,
        title: &str,
        kind: DocKind,
    ) -> Result<Id, ProjectError> {
        self.create_item(folder, ItemHeader::new_document(title, kind), "")
    }

    /// Creates an empty note in `folder`.
    pub fn create_note(&mut self, folder: &Id, title: &str) -> Result<Id, ProjectError> {
        self.create_item(folder, ItemHeader::new_note(title), "")
    }

    /// Creates a profile in `folder` with the default sections of its kind.
    pub fn create_profile(
        &mut self,
        folder: &Id,
        title: &str,
        kind: ProfileKind,
    ) -> Result<Id, ProjectError> {
        let header = ItemHeader::new_profile(title, kind);
        self.create_item(folder, header, &profile_body(kind))
    }

    /// Creates an item in `folder`. The file is named after the title and
    /// never replaces anything already on disk.
    pub fn create_item(
        &mut self,
        folder: &Id,
        mut header: ItemHeader,
        body: &str,
    ) -> Result<Id, ProjectError> {
        let dir = self.disk_dir(Some(folder))?;
        header.title = normalize_text(&header.title);
        let made_dir = !self.storage.exists(&dir);
        if made_dir {
            self.storage.create_dir_all(&dir)?;
        }
        let entries = match self.entries_of(&dir) {
            Ok(e) => e,
            Err(e) => {
                self.drop_dir(&dir, made_dir);
                return Err(e);
            }
        };
        let name = self.pick_name(&dir, &slugify(&header.title), "md", entries, None, true);
        let path = dir.join(&name);
        if self.storage.exists(&path) {
            self.drop_dir(&dir, made_dir);
            return Err(ProjectError::Exists(path));
        }
        let id = header.id.clone();
        let text = render_markdown_item(&ItemFile {
            header,
            body: body.to_string(),
        });
        if let Err(e) = self.storage.write_atomic(&path, text.as_bytes()) {
            self.drop_dir(&dir, made_dir);
            return Err(e.into());
        }
        let snap = self.capture_state();
        let saved = self
            .manifest
            .insert_item(Some(folder), id.clone(), None)
            .map_err(ProjectError::from)
            .and_then(|()| {
                self.index.insert(id.clone(), path.clone());
                self.save_manifest()
            });
        if let Err(e) = saved {
            self.restore(snap);
            let _ = self.storage.remove_file(&path);
            self.drop_dir(&dir, made_dir);
            return Err(e);
        }
        self.sync_content(std::slice::from_ref(&id));
        Ok(id)
    }

    /// Creates a folder under `parent` (`None` is the top level, at the
    /// project root). Its disk folder never reuses an existing name.
    pub fn create_folder(&mut self, parent: Option<&Id>, title: &str) -> Result<Id, ProjectError> {
        let parent_dir = self.disk_dir(parent)?;
        let title = normalize_text(title);
        let entries = self.entries_of(&parent_dir)?;
        let name = self.pick_name(&parent_dir, &slugify(&title), "", entries, None, false);
        let path = parent_dir.join(&name);
        if self.storage.exists(&path) {
            return Err(ProjectError::Exists(path));
        }
        self.storage.create_dir_all(&path)?;
        let id = Id::new();
        let node = Node::Folder(FolderNode {
            id: id.clone(),
            title,
            path: path.as_str().to_string(),
            synopsis: String::new(),
            children: Vec::new(),
            extra: serde_json::Map::new(),
        });
        let snap = self.capture_state();
        let siblings = match parent {
            None => Some(&mut self.manifest.tree),
            Some(pid) => self.manifest.folder_mut(pid).map(|f| &mut f.children),
        };
        let saved = match siblings {
            Some(list) => {
                list.push(node);
                self.save_manifest()
            }
            None => Err(ProjectError::NotFound(
                parent.cloned().unwrap_or_else(Id::new),
            )),
        };
        if let Err(e) = saved {
            self.restore(snap);
            let _ = self.storage.remove_dir(&path);
            return Err(e);
        }
        Ok(id)
    }

    /// Replaces the body of the item with `body` (normalised), leaving its
    /// header exactly as it was written. Never creates a file, and never
    /// writes to a file that does not hold this item.
    pub fn save_body(&mut self, id: &Id, body: &str) -> Result<(), ProjectError> {
        let (path, bytes, _) = self.read_verified_bytes(id)?;
        let text = replace_body(item_text(&bytes)?, body)?;
        self.storage.write_atomic(&path, text.as_bytes())?;
        self.sync_content(std::slice::from_ref(id));
        Ok(())
    }

    /// Replaces the names and fields of a profile, keeping its body. Refuses,
    /// writing nothing, when the facts in the file are not editable.
    pub fn save_profile_facts(
        &mut self,
        id: &Id,
        names: Option<&ProfileNames>,
        fields: &[ProfileField],
    ) -> Result<(), ProjectError> {
        let (path, mut item) = self.read_verified(id)?;
        if item.header.item_type != ItemType::Profile || !profile_facts(&item.header).editable {
            return Err(HeaderError::Invalid(
                "profile facts are not in a form Pulp can edit".into(),
            )
            .into());
        }
        set_profile_facts(&mut item.header, names, fields);
        let text = render_markdown_item(&item);
        self.storage.write_atomic(&path, text.as_bytes())?;
        self.sync_content(std::slice::from_ref(id));
        Ok(())
    }

    /// Sets the title and renames the file (and the companions next to it) to
    /// match. Returns the item's path afterwards.
    pub fn rename_item(&mut self, id: &Id, title: &str) -> Result<RelPath, ProjectError> {
        let (old, mut item) = self.read_verified(id)?;
        let title = normalize_text(title);
        let dir = old.parent().unwrap_or_else(RelPath::root);
        let own = old.file_name().to_string();
        let mut taken = self.entries_of(&dir)?;
        taken.retain(|n| fold(n) != fold(&own));
        let name = self.pick_name(&dir, &slugify(&title), "md", taken, Some(&own), true);
        let same = fold(&name) == fold(&own);
        let new = if same { old.clone() } else { dir.join(&name) };
        let moves = if same {
            Vec::new()
        } else {
            self.plan_moves(&old, &new)
        };
        self.move_files(&moves)?;
        item.header.title = title;
        let text = render_markdown_item(&item);
        if let Err(e) = self.storage.write_atomic(&new, text.as_bytes()) {
            self.undo_moves(&moves);
            return Err(e.into());
        }
        self.index.insert(id.clone(), new.clone());
        self.sync_content(std::slice::from_ref(id));
        Ok(new)
    }

    /// Sets the folder title and renames its disk folder to match, then
    /// updates the paths of everything inside it.
    pub fn rename_folder(&mut self, id: &Id, title: &str) -> Result<(), ProjectError> {
        let old_str = match self.manifest.folder(id) {
            Some(f) => f.path.clone(),
            None if self.manifest.parent_of(id).is_some() => {
                return Err(ProjectError::NotAFolder(id.clone()));
            }
            None => return Err(ProjectError::NotFound(id.clone())),
        };
        let old = self.on_disk(&RelPath::new(&old_str)?);
        let parent = old.parent().unwrap_or_else(RelPath::root);
        let own = old.file_name().to_string();
        let title = normalize_text(title);
        let mut taken = self.entries_of(&parent)?;
        taken.retain(|n| fold(n) != fold(&own));
        let name = self.pick_name(&parent, &slugify(&title), "", taken, Some(&own), false);
        let same = fold(&name) == fold(&own);
        let new = if same {
            old.clone()
        } else {
            parent.join(&name)
        };
        let moves: Moves = if same {
            Vec::new()
        } else {
            vec![(old.clone(), new.clone())]
        };
        self.move_files(&moves)?;

        let snap = self.capture_state();
        if let Some(f) = self.manifest.folder_mut(id) {
            f.title = title;
        }
        if !same {
            repath_folders(&mut self.manifest.tree, &old_str, new.as_str());
            for path in self.index.values_mut() {
                if let Some(p) = reprefix(path.as_str(), &old_str, new.as_str())
                    && let Ok(p) = RelPath::new(&p)
                {
                    *path = p;
                }
            }
        }
        if let Err(e) = self.save_manifest() {
            self.restore(snap);
            self.undo_moves(&moves);
            return Err(e);
        }
        self.sync_content(&[]);
        Ok(())
    }

    /// Puts the item at `index` (clamped, counted after it is taken out) in
    /// `to_folder` (`None` is the top level). When the disk folder changes,
    /// the file and its companions move too.
    pub fn move_item(
        &mut self,
        id: &Id,
        to_folder: Option<&Id>,
        index: usize,
    ) -> Result<(), ProjectError> {
        if self.manifest.parent_of(id).is_none() || self.manifest.folder(id).is_some() {
            return Err(ProjectError::NotFound(id.clone()));
        }
        let dest = self.disk_dir(to_folder)?;
        let (cur, _) = self.read_verified(id)?;
        let cur_dir = cur.parent().unwrap_or_else(RelPath::root);

        let mut new_path = cur.clone();
        let mut moves: Moves = Vec::new();
        let mut made_dir = false;
        if !same_path(dest.as_str(), cur_dir.as_str()) {
            made_dir = !self.storage.exists(&dest);
            if made_dir {
                self.storage.create_dir_all(&dest)?;
            }
            let entries = match self.entries_of(&dest) {
                Ok(e) => e,
                Err(e) => {
                    self.drop_dir(&dest, made_dir);
                    return Err(e);
                }
            };
            // A move never renames the file: keep its current stem and only
            // add a suffix if that clashes in the destination.
            let name = self.keep_name(&dest, cur.file_name(), entries, true);
            new_path = dest.join(&name);
            moves = self.plan_moves(&cur, &new_path);
            if let Err(e) = self.move_files(&moves) {
                self.drop_dir(&dest, made_dir);
                return Err(e);
            }
        }

        let snap = self.capture_state();
        self.manifest.remove_node(id);
        let saved = self
            .manifest
            .insert_item(to_folder, id.clone(), Some(index))
            .map_err(ProjectError::from)
            .and_then(|()| {
                self.index.insert(id.clone(), new_path.clone());
                self.save_manifest()
            });
        if let Err(e) = saved {
            self.restore(snap);
            self.undo_moves(&moves);
            self.drop_dir(&dest, made_dir);
            return Err(e);
        }
        self.sync_content(std::slice::from_ref(id));
        Ok(())
    }

    /// Moves an item or folder to `index` (clamped, counted after it is taken
    /// out) within its current folder. Only the manifest changes.
    pub fn reorder(&mut self, id: &Id, index: usize) -> Result<(), ProjectError> {
        let (parent, _) = self
            .manifest
            .parent_of(id)
            .ok_or_else(|| ProjectError::NotFound(id.clone()))?;
        let snap = self.capture_state();
        let node = self
            .manifest
            .remove_node(id)
            .ok_or_else(|| ProjectError::NotFound(id.clone()))?;
        let saved = self
            .manifest
            .insert_node(parent.as_ref(), node, Some(index))
            .map_err(ProjectError::from)
            .and_then(|()| self.save_manifest());
        if saved.is_err() {
            self.restore(snap);
        }
        saved
    }

    /// Reads the file at the indexed path. It must parse, be readable by this
    /// version, and carry `id`; otherwise nothing may be written to it.
    pub(crate) fn read_verified(&self, id: &Id) -> Result<(RelPath, ItemFile), ProjectError> {
        let (path, _, item) = self.read_verified_bytes(id)?;
        Ok((path, item))
    }

    fn read_verified_bytes(&self, id: &Id) -> Result<(RelPath, Vec<u8>, ItemFile), ProjectError> {
        let path = self
            .index
            .get(id)
            .cloned()
            .ok_or_else(|| ProjectError::NotFound(id.clone()))?;
        let bytes = self.storage.read(&path)?;
        let item = parse_verified(id, &bytes)?;
        Ok((path, bytes, item))
    }

    /// The disk folder of a manifest folder (`None` is the project root),
    /// spelled as on disk when an existing folder differs from the manifest
    /// only in normalisation, so no twin folder is made (R74).
    pub(crate) fn disk_dir(&self, folder: Option<&Id>) -> Result<RelPath, ProjectError> {
        let Some(id) = folder else {
            return Ok(RelPath::root());
        };
        match self.manifest.folder(id) {
            Some(f) => Ok(self.on_disk(&RelPath::new(&f.path)?)),
            None if self.manifest.parent_of(id).is_some() => {
                Err(ProjectError::NotAFolder(id.clone()))
            }
            None => Err(ProjectError::NotFound(id.clone())),
        }
    }

    /// `path` as it is spelled on disk. Each segment is looked up by listing
    /// its parent, never by `exists` (a normalisation-blind filesystem such
    /// as APFS answers `exists` for any spelling): a listed name exactly equal
    /// to the segment wins, else a listed name equal to it in NFC, else the
    /// segment as given. If a parent cannot be listed (for example it does
    /// not exist), that segment and every later one are kept as given.
    pub(crate) fn on_disk(&self, path: &RelPath) -> RelPath {
        let mut out = RelPath::root();
        let mut listable = true;
        for seg in path.as_str().split('/').filter(|s| !s.is_empty()) {
            let mut chosen = seg.to_string();
            if listable {
                match self.storage.list(&out) {
                    Ok(entries) => {
                        let names: Vec<String> = entries.into_iter().map(|e| e.name).collect();
                        let exact = names.iter().any(|n| n == seg);
                        let same = names.into_iter().find(|n| same_path(n, seg));
                        if let (false, Some(n)) = (exact, same) {
                            chosen = n;
                        }
                    }
                    Err(_) => listable = false,
                }
            }
            out = out.join(&chosen);
        }
        out
    }

    /// Names in a disk folder; a missing folder has none.
    pub(crate) fn entries_of(&self, dir: &RelPath) -> Result<Vec<String>, ProjectError> {
        match self.storage.list(dir) {
            Ok(v) => Ok(v.into_iter().map(|e| e.name).collect()),
            Err(e) if e.cause() == ErrorCause::NotFound => Ok(Vec::new()),
            Err(e) => Err(e.into()),
        }
    }

    /// The first unique name whose own path (and, for documents, every
    /// companion path) is free on disk. `own` is the current name when
    /// renaming: choosing it again means no move is needed.
    pub(crate) fn pick_name(
        &self,
        dir: &RelPath,
        slug: &str,
        ext: &str,
        mut taken: Vec<String>,
        own: Option<&str>,
        with_companions: bool,
    ) -> String {
        loop {
            let name = unique_name(slug, ext, &taken);
            if own.is_some_and(|o| fold(o) == fold(&name)) {
                return name;
            }
            let target = dir.join(&name);
            let free = !self.storage.exists(&target)
                && (!with_companions
                    || companions_of(&target)
                        .iter()
                        .all(|c| !self.storage.exists(c)));
            if free {
                return name;
            }
            taken.push(name);
        }
    }

    /// `name` itself when it is not in `taken` (compared like `unique_name`)
    /// and it (and, for documents, every companion path) is free in `dir`, so a hand-made name is never capped or trimmed;
    /// otherwise the first free suffixed name from `pick_name` (R70).
    pub(crate) fn keep_name(
        &self,
        dir: &RelPath,
        name: &str,
        taken: Vec<String>,
        with_companions: bool,
    ) -> String {
        let target = dir.join(name);
        let free = !taken.iter().any(|t| fold(t) == fold(name))
            && !self.storage.exists(&target)
            && (!with_companions
                || companions_of(&target)
                    .iter()
                    .all(|c| !self.storage.exists(c)));
        if free {
            return name.to_string();
        }
        let (stem, ext) = if with_companions {
            name.rsplit_once('.').unwrap_or((name, ""))
        } else {
            (name, "")
        };
        self.pick_name(dir, stem, ext, taken, None, with_companions)
    }

    /// The document first, then each companion that exists.
    pub(crate) fn plan_moves(&self, old: &RelPath, new: &RelPath) -> Moves {
        let mut moves = vec![(old.clone(), new.clone())];
        for (from, to) in companions_of(old).into_iter().zip(companions_of(new)) {
            if self.storage.exists(&from) {
                moves.push((from, to));
            }
        }
        moves
    }

    /// Renames in order, refusing to replace anything. If one fails, the ones
    /// already done are put back.
    pub(crate) fn move_files(&self, moves: &[(RelPath, RelPath)]) -> Result<(), ProjectError> {
        for (i, (from, to)) in moves.iter().enumerate() {
            if self.storage.exists(to) {
                self.undo_moves(&moves[..i]);
                return Err(ProjectError::Exists(to.clone()));
            }
            if let Err(e) = self.storage.rename(from, to) {
                self.undo_moves(&moves[..i]);
                return Err(e.into());
            }
        }
        Ok(())
    }

    /// Best effort: moves each file back, last first, unless something now
    /// sits at the old place.
    pub(crate) fn undo_moves(&self, done: &[(RelPath, RelPath)]) {
        for (from, to) in done.iter().rev() {
            if !self.storage.exists(from) {
                let _ = self.storage.rename(to, from);
            }
        }
    }

    /// Removes a folder this call just made (only if it is still empty).
    pub(crate) fn drop_dir(&self, dir: &RelPath, made: bool) {
        if made {
            let _ = self.storage.remove_dir(dir);
        }
    }

    pub(crate) fn save_manifest(&self) -> Result<(), ProjectError> {
        let path = RelPath::root().join(MANIFEST_FILE);
        self.storage
            .write_atomic(&path, self.manifest.to_json().as_bytes())?;
        Ok(())
    }

    pub(crate) fn capture_state(&self) -> Snapshot {
        (self.manifest.clone(), self.index.clone())
    }

    pub(crate) fn restore(&mut self, (manifest, index): Snapshot) {
        self.manifest = manifest;
        self.index = index;
        self.sync_content(&[]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::header::*;
    use crate::id::Id;
    use crate::manifest::Node;
    use crate::project::*;
    use crate::storage::*;
    use std::cell::Cell;
    use std::path::Path;

    fn setup() -> (tempfile::TempDir, Project<FsStorage>, Id) {
        let d = tempfile::tempdir().unwrap();
        let p = Project::create(FsStorage::new(d.path()), "X").unwrap();
        let ms = top_id(&p);
        (d, p, ms)
    }

    fn top_id<S: Storage>(p: &Project<S>) -> Id {
        match &p.manifest().tree[0] {
            Node::Folder(f) => f.id.clone(),
            _ => unreachable!(),
        }
    }

    fn read(d: &Path, rel: &str) -> Vec<u8> {
        std::fs::read(d.join(rel)).unwrap()
    }

    fn children<S: Storage>(p: &Project<S>, folder: &Id) -> Vec<Id> {
        p.manifest()
            .folder(folder)
            .unwrap()
            .children
            .iter()
            .map(|n| n.id().clone())
            .collect()
    }

    /// Wraps `FsStorage` and fails chosen calls.
    struct Flaky {
        inner: FsStorage,
        renames: Cell<usize>,
        fail_rename_at: Cell<Option<usize>>,
        fail_manifest: Cell<bool>,
    }

    impl Flaky {
        fn new(root: &Path) -> Flaky {
            Flaky {
                inner: FsStorage::new(root),
                renames: Cell::new(0),
                fail_rename_at: Cell::new(None),
                fail_manifest: Cell::new(false),
            }
        }
    }

    impl Storage for Flaky {
        fn read(&self, p: &RelPath) -> Result<Vec<u8>, StorageError> {
            self.inner.read(p)
        }
        fn write_atomic(&self, p: &RelPath, data: &[u8]) -> Result<(), StorageError> {
            if self.fail_manifest.get() && p.as_str() == MANIFEST_FILE {
                return Err(StorageError::Io(p.clone(), "injected".into()));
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
            let n = self.renames.get() + 1;
            self.renames.set(n);
            if self.fail_rename_at.get() == Some(n) {
                return Err(StorageError::Io(from.clone(), "injected".into()));
            }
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
            self.inner.discard(p)
        }
    }

    fn flaky_setup() -> (tempfile::TempDir, Project<Flaky>, Id) {
        let d = tempfile::tempdir().unwrap();
        let p = Project::create(Flaky::new(d.path()), "X").unwrap();
        let ms = top_id(&p);
        (d, p, ms)
    }

    #[test]
    fn renaming_to_an_existing_title_gets_a_suffix_and_leaves_the_other_file_alone() {
        let (d, mut p, ms) = setup();
        let a = p.create_document(&ms, "Alpha", DocKind::Prose).unwrap();
        let b = p.create_document(&ms, "Beta", DocKind::Prose).unwrap();
        p.save_body(&a, "alpha text\n").unwrap();
        let before = read(d.path(), "manuscript/alpha.md");
        let new_path = p.rename_item(&b, "Alpha").unwrap();
        assert_eq!(new_path.as_str(), "manuscript/alpha-2.md");
        assert_eq!(read(d.path(), "manuscript/alpha.md"), before);
        assert_eq!(p.path_of(&a).unwrap().as_str(), "manuscript/alpha.md");
        assert!(!d.path().join("manuscript/beta.md").exists());
    }

    #[test]
    fn a_stray_companion_at_the_target_makes_rename_pick_another_name() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        std::fs::write(d.path().join("manuscript/arrival.comments.json"), "[1]").unwrap();
        std::fs::write(
            d.path().join("manuscript/the-arrival.comments.json"),
            "stray",
        )
        .unwrap();
        let new_path = p.rename_item(&id, "The Arrival").unwrap();
        assert_eq!(new_path.as_str(), "manuscript/the-arrival-2.md");
        assert_eq!(
            read(d.path(), "manuscript/the-arrival-2.comments.json"),
            b"[1]"
        );
        assert_eq!(
            read(d.path(), "manuscript/the-arrival.comments.json"),
            b"stray"
        );
        assert!(!d.path().join("manuscript/arrival.comments.json").exists());
    }

    #[test]
    fn a_title_with_the_same_slug_only_changes_the_header() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        let new_path = p.rename_item(&id, "ARRIVAL!").unwrap();
        assert_eq!(new_path.as_str(), "manuscript/arrival.md");
        assert_eq!(p.path_of(&id).unwrap().as_str(), "manuscript/arrival.md");
        assert_eq!(p.read_item(&id).unwrap().header.title, "ARRIVAL!");
        let names: Vec<_> = std::fs::read_dir(d.path().join("manuscript"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["arrival.md".to_string()]);
    }

    #[test]
    fn rename_keeps_unknown_header_keys() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        let f = d.path().join("manuscript/arrival.md");
        let raw =
            std::fs::read_to_string(&f)
                .unwrap()
                .replacen("---\n", "---\nfutureKey: keep me\n", 1);
        std::fs::write(&f, raw).unwrap();
        p.rename_item(&id, "Departure").unwrap();
        let out = std::fs::read_to_string(d.path().join("manuscript/departure.md")).unwrap();
        assert!(out.contains("futureKey: keep me"));
        assert!(out.contains("title: Departure"));
    }

    #[test]
    fn save_body_refuses_a_file_that_now_holds_a_different_item() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        let other = render_markdown_item(&ItemFile {
            header: ItemHeader::new_document("Other", DocKind::Prose),
            body: "other work\n".into(),
        });
        std::fs::write(d.path().join("manuscript/arrival.md"), &other).unwrap();
        assert!(matches!(
            p.save_body(&id, "mine"),
            Err(ProjectError::NotFound(ref i)) if *i == id
        ));
        assert!(matches!(p.read_item(&id), Err(ProjectError::NotFound(_))));
        assert!(matches!(
            p.rename_item(&id, "Z"),
            Err(ProjectError::NotFound(_))
        ));
        assert_eq!(read(d.path(), "manuscript/arrival.md"), other.as_bytes());
    }

    #[test]
    fn save_body_after_the_file_was_deleted_errors_and_does_not_recreate_it() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        std::fs::remove_file(d.path().join("manuscript/arrival.md")).unwrap();
        assert!(p.save_body(&id, "text").is_err());
        assert!(!d.path().join("manuscript/arrival.md").exists());
    }

    #[test]
    fn a_broken_header_on_disk_is_reported_and_the_file_is_left_alone() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        let broken = b"---\nid: [unclosed\n---\nprecious words\n";
        std::fs::write(d.path().join("manuscript/arrival.md"), broken).unwrap();
        assert!(matches!(
            p.save_body(&id, "x"),
            Err(ProjectError::Header(_))
        ));
        assert!(matches!(
            p.rename_item(&id, "Y"),
            Err(ProjectError::Header(_))
        ));
        assert_eq!(read(d.path(), "manuscript/arrival.md"), broken);
    }

    #[test]
    fn create_folder_never_reuses_an_existing_disk_folder() {
        let (d, mut p, _ms) = setup();
        std::fs::write(d.path().join("notes/keep.txt"), "mine").unwrap();
        let id = p.create_folder(None, "Notes").unwrap();
        assert!(d.path().join("notes-2").is_dir());
        assert_eq!(p.manifest().folder(&id).unwrap().path, "notes-2");
        assert_eq!(read(d.path(), "notes/keep.txt"), b"mine");
        assert_eq!(p.manifest().tree.len(), 5);
        let (reopened, _) = Project::open(FsStorage::new(d.path())).unwrap();
        assert_eq!(reopened.manifest().folder(&id).unwrap().title, "Notes");
    }

    #[test]
    fn create_document_recreates_a_deleted_disk_folder() {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        std::fs::remove_dir(d.path().join("manuscript/part")).unwrap();
        let id = p.create_document(&part, "Arrival", DocKind::Prose).unwrap();
        assert_eq!(
            p.path_of(&id).unwrap().as_str(),
            "manuscript/part/arrival.md"
        );
        assert!(d.path().join("manuscript/part/arrival.md").is_file());
    }

    #[test]
    fn create_document_needs_a_folder() {
        let (_d, mut p, ms) = setup();
        let doc = p.create_document(&ms, "A", DocKind::Prose).unwrap();
        assert!(matches!(
            p.create_document(&doc, "B", DocKind::Prose),
            Err(ProjectError::NotAFolder(_))
        ));
        assert!(matches!(
            p.create_document(&Id::new(), "B", DocKind::Prose),
            Err(ProjectError::NotFound(_))
        ));
    }

    #[test]
    fn move_item_reorders_within_a_folder() {
        let (d, mut p, ms) = setup();
        let a = p.create_document(&ms, "A", DocKind::Prose).unwrap();
        let b = p.create_document(&ms, "B", DocKind::Prose).unwrap();
        let c = p.create_document(&ms, "C", DocKind::Prose).unwrap();
        p.move_item(&a, Some(&ms), 2).unwrap();
        assert_eq!(children(&p, &ms), vec![b, c.clone(), a.clone()]);
        assert_eq!(p.path_of(&a).unwrap().as_str(), "manuscript/a.md");
        p.move_item(&c, Some(&ms), 99).unwrap();
        assert_eq!(children(&p, &ms).last(), Some(&c));
        assert!(d.path().join("manuscript/a.md").is_file());
        let (reopened, _) = Project::open(FsStorage::new(d.path())).unwrap();
        assert_eq!(children(&reopened, &ms).last(), Some(&c));
    }

    #[test]
    fn move_item_to_the_top_level_lands_in_the_project_root() {
        let (d, mut p, ms) = setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        p.move_item(&id, None, 0).unwrap();
        assert_eq!(p.path_of(&id).unwrap().as_str(), "arrival.md");
        assert!(d.path().join("arrival.md").is_file());
        assert!(!d.path().join("manuscript/arrival.md").exists());
        assert_eq!(p.manifest().parent_of(&id), Some((None, 0)));
    }

    #[test]
    fn move_item_carries_companions_and_avoids_name_clashes() {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let a = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        let other = p.create_document(&part, "Arrival", DocKind::Prose).unwrap();
        std::fs::write(d.path().join("manuscript/arrival.comments.json"), "[a]").unwrap();
        std::fs::write(d.path().join("manuscript/arrival.md.meta.json"), "{a}").unwrap();
        p.move_item(&a, Some(&part), 0).unwrap();
        assert_eq!(
            p.path_of(&a).unwrap().as_str(),
            "manuscript/part/arrival-2.md"
        );
        assert_eq!(
            read(d.path(), "manuscript/part/arrival-2.comments.json"),
            b"[a]"
        );
        assert_eq!(
            read(d.path(), "manuscript/part/arrival-2.md.meta.json"),
            b"{a}"
        );
        assert!(!d.path().join("manuscript/arrival.comments.json").exists());
        assert!(!d.path().join("manuscript/arrival.md.meta.json").exists());
        assert_eq!(
            p.path_of(&other).unwrap().as_str(),
            "manuscript/part/arrival.md"
        );
    }

    /// A project holding a document titled "Arrival" whose file was named
    /// `chapter-01-arrival.md` by hand, plus an empty folder `part`.
    fn hand_named() -> (tempfile::TempDir, Project<FsStorage>, Id, Id) {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        drop(p);
        std::fs::rename(
            d.path().join("manuscript/arrival.md"),
            d.path().join("manuscript/chapter-01-arrival.md"),
        )
        .unwrap();
        let (p, _) = Project::open(FsStorage::new(d.path())).unwrap();
        (d, p, id, part)
    }

    #[test]
    fn move_item_keeps_the_current_file_name() {
        let (d, mut p, id, part) = hand_named();
        p.move_item(&id, Some(&part), 0).unwrap();
        assert_eq!(
            p.path_of(&id).unwrap().as_str(),
            "manuscript/part/chapter-01-arrival.md"
        );
        assert!(
            d.path()
                .join("manuscript/part/chapter-01-arrival.md")
                .is_file()
        );
        assert!(!d.path().join("manuscript/chapter-01-arrival.md").exists());
    }

    #[test]
    fn move_item_suffixes_the_current_name_on_a_clash() {
        let (d, mut p, id, part) = hand_named();
        std::fs::write(
            d.path().join("manuscript/part/chapter-01-arrival.md"),
            "theirs",
        )
        .unwrap();
        p.move_item(&id, Some(&part), 0).unwrap();
        assert_eq!(
            p.path_of(&id).unwrap().as_str(),
            "manuscript/part/chapter-01-arrival-2.md"
        );
        assert_eq!(
            read(d.path(), "manuscript/part/chapter-01-arrival.md"),
            b"theirs"
        );
    }

    #[test]
    fn move_item_reports_bad_ids() {
        let (_d, mut p, ms) = setup();
        let a = p.create_document(&ms, "A", DocKind::Prose).unwrap();
        let b = p.create_document(&ms, "B", DocKind::Prose).unwrap();
        assert!(matches!(
            p.move_item(&a, Some(&b), 0),
            Err(ProjectError::NotAFolder(_))
        ));
        assert!(matches!(
            p.move_item(&Id::new(), Some(&ms), 0),
            Err(ProjectError::NotFound(_))
        ));
        assert!(matches!(
            p.move_item(&a, Some(&Id::new()), 0),
            Err(ProjectError::NotFound(_))
        ));
        assert!(matches!(
            p.move_item(&ms, None, 0),
            Err(ProjectError::NotFound(_))
        ));
        assert_eq!(p.path_of(&a).unwrap().as_str(), "manuscript/a.md");
    }

    #[test]
    fn rename_folder_matches_whole_path_segments_and_updates_nested_folders() {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let two = p.create_folder(Some(&ms), "Part Two").unwrap();
        let inner = p.create_folder(Some(&part), "Inner").unwrap();
        let in_part = p.create_document(&part, "One", DocKind::Prose).unwrap();
        let in_inner = p.create_document(&inner, "Deep", DocKind::Prose).unwrap();
        let in_two = p.create_document(&two, "Two", DocKind::Prose).unwrap();
        p.rename_folder(&part, "Chapter").unwrap();
        assert_eq!(
            p.manifest().folder(&part).unwrap().path,
            "manuscript/chapter"
        );
        assert_eq!(p.manifest().folder(&part).unwrap().title, "Chapter");
        assert_eq!(
            p.manifest().folder(&inner).unwrap().path,
            "manuscript/chapter/inner"
        );
        assert_eq!(
            p.manifest().folder(&two).unwrap().path,
            "manuscript/part-two"
        );
        assert_eq!(
            p.path_of(&in_part).unwrap().as_str(),
            "manuscript/chapter/one.md"
        );
        assert_eq!(
            p.path_of(&in_inner).unwrap().as_str(),
            "manuscript/chapter/inner/deep.md"
        );
        assert_eq!(
            p.path_of(&in_two).unwrap().as_str(),
            "manuscript/part-two/two.md"
        );
        assert!(d.path().join("manuscript/chapter/inner/deep.md").is_file());
        assert!(d.path().join("manuscript/part-two/two.md").is_file());
        let (reopened, _) = Project::open(FsStorage::new(d.path())).unwrap();
        assert_eq!(
            reopened.manifest().folder(&inner).unwrap().path,
            "manuscript/chapter/inner"
        );
    }

    #[test]
    fn rename_folder_never_takes_an_existing_name() {
        let (d, mut p, ms) = setup();
        let a = p.create_folder(Some(&ms), "Alpha").unwrap();
        p.create_folder(Some(&ms), "Beta").unwrap();
        std::fs::write(d.path().join("manuscript/beta/keep.txt"), "mine").unwrap();
        p.rename_folder(&a, "Beta").unwrap();
        assert_eq!(p.manifest().folder(&a).unwrap().path, "manuscript/beta-2");
        assert_eq!(read(d.path(), "manuscript/beta/keep.txt"), b"mine");
    }

    #[test]
    fn rename_folder_with_the_same_slug_keeps_the_path() {
        let (_d, mut p, ms) = setup();
        let a = p.create_folder(Some(&ms), "Alpha").unwrap();
        p.rename_folder(&a, "ALPHA").unwrap();
        let f = p.manifest().folder(&a).unwrap();
        assert_eq!(f.path, "manuscript/alpha");
        assert_eq!(f.title, "ALPHA");
    }

    #[test]
    fn a_failing_companion_rename_puts_the_main_file_back() {
        let (d, mut p, ms) = flaky_setup();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        std::fs::write(d.path().join("manuscript/arrival.comments.json"), "[]").unwrap();
        let before = read(d.path(), "manuscript/arrival.md");
        p.storage().fail_rename_at.set(Some(2));
        let r = p.rename_item(&id, "The Arrival");
        assert!(matches!(r, Err(ProjectError::Storage(_))), "{r:?}");
        assert_eq!(read(d.path(), "manuscript/arrival.md"), before);
        assert_eq!(read(d.path(), "manuscript/arrival.comments.json"), b"[]");
        assert!(!d.path().join("manuscript/the-arrival.md").exists());
        assert_eq!(p.path_of(&id).unwrap().as_str(), "manuscript/arrival.md");
    }

    #[test]
    fn a_failed_manifest_save_undoes_create_folder_and_create_document() {
        let (d, mut p, ms) = flaky_setup();
        let before = p.manifest().clone();
        p.storage().fail_manifest.set(true);
        assert!(p.create_folder(Some(&ms), "Part").is_err());
        assert!(!d.path().join("manuscript/part").exists());
        assert_eq!(p.manifest(), &before);

        assert!(p.create_document(&ms, "Arrival", DocKind::Prose).is_err());
        assert!(!d.path().join("manuscript/arrival.md").exists());
        assert_eq!(p.manifest(), &before);
    }

    #[test]
    fn a_failed_manifest_save_undoes_move_and_folder_rename() {
        let (d, mut p, ms) = flaky_setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        std::fs::write(d.path().join("manuscript/arrival.comments.json"), "[]").unwrap();
        let before = p.manifest().clone();
        let bytes = read(d.path(), "manuscript/arrival.md");
        p.storage().fail_manifest.set(true);

        assert!(p.move_item(&id, Some(&part), 0).is_err());
        assert_eq!(read(d.path(), "manuscript/arrival.md"), bytes);
        assert!(d.path().join("manuscript/arrival.comments.json").is_file());
        assert!(!d.path().join("manuscript/part/arrival.md").exists());
        assert_eq!(p.manifest(), &before);
        assert_eq!(p.path_of(&id).unwrap().as_str(), "manuscript/arrival.md");

        assert!(p.rename_folder(&part, "Chapter").is_err());
        assert!(d.path().join("manuscript/part").is_dir());
        assert!(!d.path().join("manuscript/chapter").exists());
        assert_eq!(p.manifest(), &before);
    }

    /// Folder names directly under `rel`, exactly as listed.
    fn dirs_in(d: &Path, rel: &str) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(d.join(rel))
            .unwrap()
            .map(|e| e.unwrap())
            .filter(|e| e.file_type().unwrap().is_dir())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    /// A folder "Λόγος" holding documents A and B, whose disk folder was
    /// renamed to its NFD spelling before the project was reopened.
    fn nfd_folder() -> (tempfile::TempDir, Project<FsStorage>, Id, Id, Id) {
        let (d, mut p, ms) = setup();
        let f = p
            .create_folder(Some(&ms), "\u{39b}\u{3cc}\u{3b3}\u{3bf}\u{3c2}")
            .unwrap();
        let a = p.create_document(&f, "A", DocKind::Prose).unwrap();
        let b = p.create_document(&f, "B", DocKind::Prose).unwrap();
        let nfc = p.manifest().folder(&f).unwrap().path.clone();
        drop(p);
        let nfd: String = nfc.nfd().collect();
        assert_ne!(nfc, nfd);
        std::fs::rename(d.path().join(&nfc), d.path().join(&nfd)).unwrap();
        let (p, _) = Project::open(FsStorage::new(d.path())).unwrap();
        (d, p, f, a, b)
    }

    #[test]
    fn same_path_and_reprefix_compare_in_nfc_by_whole_segments() {
        assert!(same_path("a/caf\u{e9}", "a/cafe\u{301}"));
        assert!(!same_path("a/cafe", "a/caf\u{e9}"));
        assert_eq!(
            reprefix("m/cafe\u{301}/x.md", "m/caf\u{e9}", "m/new").as_deref(),
            Some("m/new/x.md")
        );
        assert_eq!(
            reprefix("m/cafe\u{301}", "m/caf\u{e9}", "m/new").as_deref(),
            Some("m/new")
        );
        assert_eq!(reprefix("m/caf\u{e9}s/x.md", "m/caf\u{e9}", "m/new"), None);
        assert_eq!(reprefix("m", "m/caf\u{e9}", "m/new"), None);
    }

    #[test]
    fn a_reorder_in_an_nfd_named_folder_moves_nothing_and_makes_no_twin() {
        let (d, mut p, f, a, b) = nfd_folder();
        let before = p.path_of(&a).cloned().unwrap();
        let dirs = dirs_in(d.path(), "manuscript");
        let disk_dir = d.path().join(before.parent().unwrap().as_str());
        let count = || std::fs::read_dir(&disk_dir).unwrap().count();
        let files = count();
        p.move_item(&a, Some(&f), 1).unwrap();
        assert_eq!(children(&p, &f), vec![b, a.clone()]);
        assert_eq!(dirs_in(d.path(), "manuscript"), dirs);
        assert_eq!(dirs.len(), 1, "{dirs:?}");
        assert_eq!(p.path_of(&a), Some(&before));
        assert!(p.read_item(&a).is_ok());
        assert_eq!(count(), files);
    }

    #[test]
    fn create_document_in_an_nfd_named_folder_reuses_its_disk_folder() {
        let (d, mut p, f, a, _b) = nfd_folder();
        let dirs = dirs_in(d.path(), "manuscript");
        let c = p.create_document(&f, "C", DocKind::Prose).unwrap();
        assert_eq!(dirs_in(d.path(), "manuscript"), dirs);
        assert_eq!(dirs.len(), 1, "{dirs:?}");
        assert_eq!(
            p.path_of(&c).unwrap().parent(),
            p.path_of(&a).unwrap().parent()
        );
        assert!(p.read_item(&c).is_ok());
    }

    /// Wraps `FsStorage` and answers `exists` as APFS does: true when any
    /// entry of the parent is the same name in NFC, whatever its spelling.
    struct ApfsLike(FsStorage);

    impl Storage for ApfsLike {
        fn read(&self, p: &RelPath) -> Result<Vec<u8>, StorageError> {
            self.0.read(p)
        }
        fn write_atomic(&self, p: &RelPath, data: &[u8]) -> Result<(), StorageError> {
            self.0.write_atomic(p, data)
        }
        fn list(&self, dir: &RelPath) -> Result<Vec<Entry>, StorageError> {
            self.0.list(dir)
        }
        fn create_dir_all(&self, p: &RelPath) -> Result<(), StorageError> {
            self.0.create_dir_all(p)
        }
        fn rename(&self, from: &RelPath, to: &RelPath) -> Result<(), StorageError> {
            self.0.rename(from, to)
        }
        fn remove_file(&self, p: &RelPath) -> Result<(), StorageError> {
            self.0.remove_file(p)
        }
        fn remove_dir(&self, p: &RelPath) -> Result<(), StorageError> {
            self.0.remove_dir(p)
        }
        fn exists(&self, p: &RelPath) -> bool {
            let parent = p.parent().unwrap_or_else(RelPath::root);
            let last = p.as_str().rsplit('/').next().unwrap_or("");
            self.0
                .list(&parent)
                .map(|v| v.iter().any(|e| same_path(&e.name, last)))
                .unwrap_or(false)
        }
        fn discard(&self, p: &RelPath) -> Result<(), StorageError> {
            self.0.discard(p)
        }
    }

    #[test]
    fn create_document_on_a_normalisation_blind_filesystem_keeps_the_disk_spelling() {
        let (d, p, f, a, _b) = nfd_folder();
        drop(p);
        let (mut p, _) = Project::open(ApfsLike(FsStorage::new(d.path()))).unwrap();
        let before = dirs_in(d.path(), "manuscript");
        let c = p.create_document(&f, "C", DocKind::Prose).unwrap();
        assert_eq!(
            p.path_of(&c).unwrap().parent(),
            p.path_of(&a).unwrap().parent()
        );
        assert_eq!(dirs_in(d.path(), "manuscript"), before);
        assert!(p.read_item(&c).is_ok());
    }

    #[test]
    fn create_folder_in_an_nfd_named_folder_reuses_its_disk_folder() {
        let (d, mut p, f, a, _b) = nfd_folder();
        let dirs = dirs_in(d.path(), "manuscript");
        let inner = p.create_folder(Some(&f), "Inner").unwrap();
        assert_eq!(dirs_in(d.path(), "manuscript"), dirs);
        assert_eq!(dirs.len(), 1, "{dirs:?}");
        let parent = p.path_of(&a).unwrap().parent().unwrap();
        assert_eq!(
            dirs_in(d.path(), parent.as_str()),
            vec!["inner".to_string()]
        );
        let x = p.create_document(&inner, "X", DocKind::Prose).unwrap();
        assert!(p.read_item(&x).is_ok());
    }

    #[test]
    fn move_item_into_an_nfd_named_folder_reuses_its_disk_folder() {
        let (d, mut p, f, a, _b) = nfd_folder();
        let ms = top_id(&p);
        let x = p.create_document(&ms, "X", DocKind::Prose).unwrap();
        let dirs = dirs_in(d.path(), "manuscript");
        p.move_item(&x, Some(&f), 0).unwrap();
        assert_eq!(dirs_in(d.path(), "manuscript"), dirs);
        assert_eq!(dirs.len(), 1, "{dirs:?}");
        assert_eq!(
            p.path_of(&x).unwrap().parent(),
            p.path_of(&a).unwrap().parent()
        );
        assert!(p.read_item(&x).is_ok());
    }

    #[test]
    fn rename_folder_carries_the_items_of_an_nfd_named_disk_folder() {
        let (d, mut p, f, a, b) = nfd_folder();
        p.rename_folder(&f, "Words").unwrap();
        assert_eq!(p.manifest().folder(&f).unwrap().path, "manuscript/words");
        assert_eq!(p.path_of(&a).unwrap().as_str(), "manuscript/words/a.md");
        assert_eq!(p.path_of(&b).unwrap().as_str(), "manuscript/words/b.md");
        assert!(p.read_item(&a).is_ok() && p.read_item(&b).is_ok());
        assert_eq!(dirs_in(d.path(), "manuscript"), vec!["words".to_string()]);
    }

    #[test]
    fn a_backslash_folder_path_loads_with_slashes_and_rename_carries_its_items() {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let a = p.create_document(&part, "A", DocKind::Prose).unwrap();
        drop(p);
        let mp = d.path().join(MANIFEST_FILE);
        let text = std::fs::read_to_string(&mp).unwrap();
        assert!(text.contains("\"manuscript/part\""));
        std::fs::write(
            &mp,
            text.replace("\"manuscript/part\"", "\"manuscript\\\\part\""),
        )
        .unwrap();
        let (mut p, _) = Project::open(FsStorage::new(d.path())).unwrap();
        assert_eq!(p.manifest().folder(&part).unwrap().path, "manuscript/part");
        p.rename_folder(&part, "Chapter").unwrap();
        assert_eq!(p.path_of(&a).unwrap().as_str(), "manuscript/chapter/a.md");
        assert!(p.read_item(&a).is_ok());
    }

    #[test]
    fn a_move_keeps_a_hand_named_stem_longer_than_the_slug_limit() {
        let (d, mut p, ms) = setup();
        let part = p.create_folder(Some(&ms), "Part").unwrap();
        let id = p.create_document(&ms, "Arrival", DocKind::Prose).unwrap();
        drop(p);
        let long = format!("chapter-{}.md", "x".repeat(62));
        std::fs::rename(
            d.path().join("manuscript/arrival.md"),
            d.path().join("manuscript").join(&long),
        )
        .unwrap();
        let (mut p, _) = Project::open(FsStorage::new(d.path())).unwrap();
        p.move_item(&id, Some(&part), 0).unwrap();
        assert_eq!(
            p.path_of(&id).unwrap().as_str(),
            format!("manuscript/part/{long}")
        );
        assert!(d.path().join("manuscript/part").join(&long).is_file());
    }

    #[test]
    fn companions_of_lists_the_candidate_paths() {
        let p = RelPath::new("manuscript/arrival.md").unwrap();
        let c: Vec<_> = companions_of(&p)
            .iter()
            .map(|c| c.as_str().to_string())
            .collect();
        assert_eq!(
            c,
            vec![
                "manuscript/arrival.comments.json",
                "manuscript/arrival.md.meta.json"
            ]
        );
    }
}
