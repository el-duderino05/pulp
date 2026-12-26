// SPDX-License-Identifier: MPL-2.0
use crate::error::{AppError, ErrorCode};
use crate::state::{AppState, run, update_device, with_project};
use crate::sync::sync_service;
use pulp_core::header::{DocKind, ItemType, ProfileKind, parse_markdown_item};
use pulp_core::history::{HistoryTarget, SnapshotReason};
use pulp_core::id::Id;
use pulp_core::manifest::Node;
use pulp_core::profile::{ProfileFacts, ProfileField, ProfileNames, profile_facts};
use pulp_core::project::{MANIFEST_FILE, Project, ReconcileReport};
use pulp_core::storage::{FsStorage, RelPath, Storage};
use pulp_core::tree::{NodeKind, TreeNode};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, State};

/// What the interface shows about the files found or fixed while opening.
#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct ReportView {
    pub found: Vec<String>,
    pub missing: Vec<String>,
    pub duplicates: Vec<String>,
    pub copies: Vec<String>,
    pub conflicts: Vec<String>,
    pub recreated: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedProject {
    pub id: String,
    pub name: String,
    pub path: String,
    pub sync: Option<String>,
    pub tree: Vec<TreeNode>,
    pub report: ReportView,
    pub first_document: Option<Id>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashRow {
    pub entry_id: Id,
    pub title: String,
    pub is_folder: bool,
    pub item_count: usize,
    pub from: Option<String>,
    pub deleted_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentView {
    pub title: String,
    pub body: String,
    pub item_type: ItemType,
    /// A profile's `profileKind` as written, including kinds Pulp does not know.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_kind: Option<String>,
    /// Set for profiles only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub facts: Option<ProfileFacts>,
}

fn title_of<S: Storage>(p: &Project<S>, id: &Id) -> String {
    if let Some(item) = p.content(id) {
        return item.title.clone();
    }
    p.read_item(id).map_or_else(
        |_| format!("Untitled item (…{})", id.short()),
        |i| i.header.title,
    )
}

fn view_of(p: &Project<FsStorage>, r: &ReconcileReport) -> ReportView {
    let path = |x: &RelPath| x.as_str().to_string();
    ReportView {
        found: r.found.iter().map(|id| title_of(p, id)).collect(),
        missing: r
            .missing
            .iter()
            .map(|id| format!("Missing item (…{})", id.short()))
            .collect(),
        duplicates: r.duplicates_trashed.iter().map(path).collect(),
        copies: r.copies_reassigned.iter().map(|(x, _)| path(x)).collect(),
        conflicts: r
            .conflicts
            .iter()
            .map(|(_, ps)| {
                ps.iter()
                    .map(RelPath::as_str)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .collect(),
        recreated: r.recreated_dirs.clone(),
    }
}

pub fn first_document(tree: &[TreeNode]) -> Option<Id> {
    tree.iter().find_map(|n| match n.kind {
        NodeKind::Document => Some(n.id.clone()),
        NodeKind::Folder => first_document(&n.children),
        NodeKind::Missing => None,
    })
}

fn describe(
    path: &Path,
    project: &Project<FsStorage>,
    tree: Vec<TreeNode>,
    report: ReportView,
) -> OpenedProject {
    OpenedProject {
        id: project.manifest().id.to_string(),
        name: project.manifest().name.clone(),
        path: path.to_string_lossy().into_owned(),
        sync: sync_service(path).map(str::to_string),
        first_document: first_document(&tree),
        report,
        tree,
    }
}

/// The id in the project's manifest, read without reconciling anything.
fn manifest_id(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path.join(MANIFEST_FILE)).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    v.get("id")?.as_str().map(str::to_string)
}

/// Opens the project in `path`, keeps it for the session and records when it
/// was opened. A project that needs a newer Pulp is refused. A project that
/// is already open keeps its session (and its lock): reopening returns its
/// current state with an empty report and never reconciles a second time.
pub fn open_project_with(state: &AppState, path: &Path) -> Result<OpenedProject, AppError> {
    // One open at a time, so two opens of the same path cannot both reconcile.
    let _opening = state.opening.lock().expect("opening lock");
    let existing = manifest_id(path).and_then(|id| {
        state
            .projects
            .lock()
            .expect("projects lock")
            .get(&id)
            .cloned()
    });
    let (id, opened) = match existing {
        Some(session) => {
            let p = session.lock().expect("project lock");
            (
                p.manifest().id.to_string(),
                describe(path, &p, p.tree(), ReportView::default()),
            )
        }
        None => {
            let (mut project, report) = Project::open(FsStorage::new(path))?;
            // Housekeeping only: a failed thinning must never stop the project opening.
            let _ = project.thin_history(chrono::Utc::now());
            let id = project.manifest().id.to_string();
            let opened = describe(
                path,
                &project,
                project.opened_tree(),
                view_of(&project, &report),
            );
            state
                .projects
                .lock()
                .expect("projects lock")
                .insert(id.clone(), Arc::new(Mutex::new(project)));
            (id, opened)
        }
    };
    // The project is open either way; a failed save only loses "last opened".
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let _ = update_device(state, |d| {
        d.last_opened.insert(id, now);
    });
    Ok(opened)
}

pub fn close_with(state: &AppState, project: &str) {
    state
        .projects
        .lock()
        .expect("projects lock")
        .remove(project);
}

pub fn create_document_with(
    state: &AppState,
    project: &str,
    folder: &Id,
    title: &str,
) -> Result<Id, AppError> {
    with_project(state, project, |p| {
        p.create_document(folder, title, DocKind::Prose)
    })
}

pub fn create_note_with(
    state: &AppState,
    project: &str,
    folder: &Id,
    title: &str,
) -> Result<Id, AppError> {
    with_project(state, project, |p| p.create_note(folder, title))
}

pub fn create_profile_with(
    state: &AppState,
    project: &str,
    folder: &Id,
    title: &str,
    profile_kind: &str,
) -> Result<Id, AppError> {
    let kind = ProfileKind::parse(profile_kind).ok_or_else(|| AppError {
        code: ErrorCode::Invalid,
        detail: format!("unknown profile kind: {profile_kind}"),
    })?;
    with_project(state, project, |p| p.create_profile(folder, title, kind))
}

pub fn create_folder_with(
    state: &AppState,
    project: &str,
    parent: Option<&Id>,
    title: &str,
) -> Result<Id, AppError> {
    with_project(state, project, |p| p.create_folder(parent, title))
}

pub fn rename_node_with(
    state: &AppState,
    project: &str,
    id: &Id,
    title: &str,
) -> Result<(), AppError> {
    with_project(state, project, |p| {
        if p.manifest().folder(id).is_some() {
            p.rename_folder(id, title)
        } else {
            p.rename_item(id, title).map(|_| ())
        }
    })
}

pub fn trash_node_with(state: &AppState, project: &str, id: &Id) -> Result<Id, AppError> {
    with_project(state, project, |p| {
        if p.manifest().folder(id).is_some() {
            p.trash_folder(id)
        } else {
            p.trash_item(id)
        }
    })
}

/// Documents only; a folder id is refused and nothing changes (D2).
pub fn move_document_with(
    state: &AppState,
    project: &str,
    id: &Id,
    folder: Option<&Id>,
    index: usize,
) -> Result<(), AppError> {
    let is_folder = with_project(state, project, |p| Ok(p.manifest().folder(id).is_some()))?;
    if is_folder {
        return Err(AppError {
            code: ErrorCode::Invalid,
            detail: "folders can be reordered but not moved".into(),
        });
    }
    with_project(state, project, |p| p.move_item(id, folder, index))
}

fn count_items(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .map(|n| match n {
            Node::Item { .. } => 1,
            Node::Folder(f) => count_items(&f.children),
        })
        .sum()
}

pub fn list_trash_with(state: &AppState, project: &str) -> Result<Vec<TrashRow>, AppError> {
    with_project(state, project, |p| {
        let mut rows = Vec::new();
        for e in p.list_trash()? {
            let (title, item_count) = match &e.folder_node {
                Some(f) => (f.title.clone(), count_items(&f.children)),
                None => {
                    let file = e.files.first().cloned().unwrap_or_default();
                    let path = RelPath::root()
                        .join(".trash")
                        .join(e.entry_id.as_str())
                        .join(&file);
                    let title = p
                        .storage()
                        .read(&path)
                        .ok()
                        .and_then(|b| String::from_utf8(b).ok())
                        .and_then(|t| parse_markdown_item(&t).ok())
                        .map_or(file, |i| i.header.title);
                    (title, 1)
                }
            };
            let from = e
                .original_folder
                .as_ref()
                .and_then(|f| p.manifest().folder(f))
                .map(|f| f.title.clone());
            rows.push(TrashRow {
                entry_id: e.entry_id,
                title,
                is_folder: e.folder_node.is_some(),
                item_count,
                from,
                deleted_at: e.deleted_at,
            });
        }
        Ok(rows)
    })
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SnapshotKind {
    Timer,
    Close,
    Named { name: String },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotRow {
    pub id: String,
    pub taken_at: String,
    pub reason: &'static str,
    pub name: Option<String>,
}

pub fn save_document_with(
    state: &AppState,
    project: &str,
    id: &Id,
    body: &str,
) -> Result<(), AppError> {
    with_project(state, project, |p| p.save_body(id, body))
}

pub fn save_profile_facts_with(
    state: &AppState,
    project: &str,
    id: &Id,
    names: Option<&ProfileNames>,
    fields: &[ProfileField],
) -> Result<(), AppError> {
    with_project(state, project, |p| p.save_profile_facts(id, names, fields))
}

pub fn read_document_with(
    state: &AppState,
    project: &str,
    id: &Id,
) -> Result<DocumentView, AppError> {
    with_project(state, project, |p| {
        let i = p.read_item(id)?;
        let is_profile = i.header.item_type == ItemType::Profile;
        let facts = is_profile.then(|| profile_facts(&i.header));
        let profile_kind = is_profile
            .then(|| i.header.extra.get("profileKind")?.as_str())
            .flatten()
            .map(str::to_string);
        Ok(DocumentView {
            title: i.header.title,
            body: i.body,
            item_type: i.header.item_type,
            profile_kind,
            facts,
        })
    })
}

pub fn take_snapshot_with(
    state: &AppState,
    project: &str,
    id: &Id,
    kind: SnapshotKind,
) -> Result<Id, AppError> {
    let reason = match kind {
        SnapshotKind::Timer => SnapshotReason::Timer,
        SnapshotKind::Close => SnapshotReason::Close,
        SnapshotKind::Named { name } if name.trim().is_empty() => {
            return Err(AppError {
                code: ErrorCode::Invalid,
                detail: "a named version needs a name".into(),
            });
        }
        SnapshotKind::Named { name } => SnapshotReason::Named(name.trim().to_string()),
    };
    with_project(state, project, |p| {
        p.snapshot(HistoryTarget::Item(id.clone()), reason)
    })
}

pub fn list_snapshots_with(
    state: &AppState,
    project: &str,
    id: &Id,
) -> Result<Vec<SnapshotRow>, AppError> {
    with_project(state, project, |p| {
        let rows = p.list_snapshots(&HistoryTarget::Item(id.clone()))?;
        Ok(rows
            .into_iter()
            .map(|s| {
                let (reason, name) = match s.reason {
                    SnapshotReason::Timer => ("timer", None),
                    SnapshotReason::Close => ("close", None),
                    SnapshotReason::Named(n) => ("named", Some(n)),
                    SnapshotReason::Operation(_) => ("operation", None),
                };
                SnapshotRow {
                    id: s.id.to_string(),
                    taken_at: s
                        .taken_at
                        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
                    reason,
                    name,
                }
            })
            .collect())
    })
}

pub fn restore_snapshot_with(
    state: &AppState,
    project: &str,
    id: &Id,
    snapshot: &Id,
) -> Result<(), AppError> {
    with_project(state, project, |p| {
        p.restore_snapshot(&HistoryTarget::Item(id.clone()), snapshot)
    })
}

#[tauri::command]
pub async fn save_document(
    app: AppHandle,
    project: String,
    id: Id,
    body: String,
) -> Result<(), AppError> {
    run(app, move |s| save_document_with(s, &project, &id, &body)).await
}

#[tauri::command]
pub async fn take_snapshot(
    app: AppHandle,
    project: String,
    id: Id,
    kind: SnapshotKind,
) -> Result<Id, AppError> {
    run(app, move |s| take_snapshot_with(s, &project, &id, kind)).await
}

#[tauri::command]
pub async fn list_snapshots(
    app: AppHandle,
    project: String,
    id: Id,
) -> Result<Vec<SnapshotRow>, AppError> {
    run(app, move |s| list_snapshots_with(s, &project, &id)).await
}

#[tauri::command]
pub async fn restore_snapshot(
    app: AppHandle,
    project: String,
    id: Id,
    snapshot: Id,
) -> Result<(), AppError> {
    run(app, move |s| {
        restore_snapshot_with(s, &project, &id, &snapshot)
    })
    .await
}

#[tauri::command]
pub async fn open_project(app: AppHandle, path: String) -> Result<OpenedProject, AppError> {
    run(app, move |s| open_project_with(s, Path::new(&path))).await
}

#[tauri::command]
pub fn close_project(state: State<'_, AppState>, project: String) {
    close_with(&state, &project);
}

#[tauri::command]
pub async fn project_tree(app: AppHandle, project: String) -> Result<Vec<TreeNode>, AppError> {
    run(app, move |s| with_project(s, &project, |p| Ok(p.tree()))).await
}

#[tauri::command]
pub async fn create_document(
    app: AppHandle,
    project: String,
    folder: Id,
    title: String,
) -> Result<Id, AppError> {
    run(app, move |s| {
        create_document_with(s, &project, &folder, &title)
    })
    .await
}

#[tauri::command]
pub async fn create_note(
    app: AppHandle,
    project: String,
    folder: Id,
    title: String,
) -> Result<Id, AppError> {
    run(app, move |s| create_note_with(s, &project, &folder, &title)).await
}

#[tauri::command]
pub async fn create_profile(
    app: AppHandle,
    project: String,
    folder: Id,
    title: String,
    profile_kind: String,
) -> Result<Id, AppError> {
    run(app, move |s| {
        create_profile_with(s, &project, &folder, &title, &profile_kind)
    })
    .await
}

#[tauri::command]
pub async fn save_profile_facts(
    app: AppHandle,
    project: String,
    id: Id,
    names: Option<ProfileNames>,
    fields: Vec<ProfileField>,
) -> Result<(), AppError> {
    run(app, move |s| {
        save_profile_facts_with(s, &project, &id, names.as_ref(), &fields)
    })
    .await
}

#[tauri::command]
pub async fn create_folder(
    app: AppHandle,
    project: String,
    parent: Option<Id>,
    title: String,
) -> Result<Id, AppError> {
    run(app, move |s| {
        create_folder_with(s, &project, parent.as_ref(), &title)
    })
    .await
}

#[tauri::command]
pub async fn rename_node(
    app: AppHandle,
    project: String,
    id: Id,
    title: String,
) -> Result<(), AppError> {
    run(app, move |s| rename_node_with(s, &project, &id, &title)).await
}

#[tauri::command]
pub async fn reorder_node(
    app: AppHandle,
    project: String,
    id: Id,
    index: usize,
) -> Result<(), AppError> {
    run(app, move |s| {
        with_project(s, &project, |p| p.reorder(&id, index))
    })
    .await
}

/// Documents only; folders reorder but never move (D2).
#[tauri::command]
pub async fn move_document(
    app: AppHandle,
    project: String,
    id: Id,
    folder: Option<Id>,
    index: usize,
) -> Result<(), AppError> {
    run(app, move |s| {
        move_document_with(s, &project, &id, folder.as_ref(), index)
    })
    .await
}

#[tauri::command]
pub async fn trash_node(app: AppHandle, project: String, id: Id) -> Result<Id, AppError> {
    run(app, move |s| trash_node_with(s, &project, &id)).await
}

#[tauri::command]
pub async fn list_project_trash(
    app: AppHandle,
    project: String,
) -> Result<Vec<TrashRow>, AppError> {
    run(app, move |s| list_trash_with(s, &project)).await
}

#[tauri::command]
pub async fn restore_trash_entry(
    app: AppHandle,
    project: String,
    entry: Id,
) -> Result<(), AppError> {
    run(app, move |s| {
        with_project(s, &project, |p| p.restore_from_trash(&entry))
    })
    .await
}

#[tauri::command]
pub async fn delete_trash_entry(
    app: AppHandle,
    project: String,
    entry: Id,
) -> Result<(), AppError> {
    run(app, move |s| {
        with_project(s, &project, |p| p.delete_from_trash(&entry))
    })
    .await
}

#[tauri::command]
pub async fn empty_project_trash(app: AppHandle, project: String) -> Result<usize, AppError> {
    run(app, move |s| with_project(s, &project, |p| p.empty_trash())).await
}

#[tauri::command]
pub async fn read_document(
    app: AppHandle,
    project: String,
    id: Id,
) -> Result<DocumentView, AppError> {
    run(app, move |s| read_document_with(s, &project, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;
    use crate::library_cmds::create_project_with;
    use crate::state::test_state;
    use pulp_core::tree::{FolderRole, NodeKind};

    fn titles(nodes: &[TreeNode]) -> Vec<&str> {
        nodes.iter().map(|n| n.title.as_str()).collect()
    }

    #[test]
    fn create_project_opens_on_chapter_1() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        assert_eq!(o.tree.len(), 4);
        assert_eq!(o.tree[0].title, "Manuscript");
        assert_eq!(o.tree[0].children.len(), 1);
        assert_eq!(o.tree[0].children[0].title, "Chapter 1");
        assert_eq!(o.first_document, Some(o.tree[0].children[0].id.clone()));
    }

    #[test]
    fn create_project_has_four_folders() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        assert_eq!(
            titles(&o.tree),
            ["Manuscript", "Characters", "Places", "Notes"]
        );
        let first = o.first_document.unwrap();
        assert_eq!(
            read_document_with(&state, &o.id, &first).unwrap().title,
            "Chapter 1"
        );
    }

    #[test]
    fn profile_round_trip_through_commands() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = create_profile_with(
            &state,
            &o.id,
            &o.tree[1].id,
            "Untitled character",
            "character",
        )
        .unwrap();
        let read =
            || serde_json::to_value(read_document_with(&state, &o.id, &id).unwrap()).unwrap();
        let view = read();
        assert_eq!(view["itemType"], "profile");
        assert_eq!(view["profileKind"], "character");
        assert_eq!(view["facts"]["fields"][0]["label"], "Age");
        assert_eq!(view["facts"]["fields"][1]["label"], "Occupation");
        assert_eq!(view["facts"]["editable"], true);

        let names = ProfileNames {
            first: Some("Ana".into()),
            ..ProfileNames::default()
        };
        let fields = read_document_with(&state, &o.id, &id)
            .unwrap()
            .facts
            .unwrap()
            .fields;
        save_profile_facts_with(&state, &o.id, &id, Some(&names), &fields).unwrap();
        assert_eq!(read()["facts"]["names"]["first"], "Ana");

        // `None` leaves the names as they are.
        save_profile_facts_with(&state, &o.id, &id, None, &fields).unwrap();
        assert_eq!(read()["facts"]["names"]["first"], "Ana");
    }

    #[test]
    fn create_note_makes_a_note() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = create_note_with(&state, &o.id, &o.tree[3].id, "Idea").unwrap();
        let view = serde_json::to_value(read_document_with(&state, &o.id, &id).unwrap()).unwrap();
        assert_eq!(
            view,
            serde_json::json!({"title": "Idea", "body": "", "itemType": "note"})
        );
    }

    #[test]
    fn unknown_kind_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let err = create_profile_with(&state, &o.id, &o.tree[1].id, "x", "dragon").unwrap_err();
        assert_eq!(err.code, ErrorCode::Invalid);
        let characters = Path::new(&o.path).join("characters");
        assert_eq!(std::fs::read_dir(characters).unwrap().count(), 0);
    }

    #[test]
    fn document_view_json_shape() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let view = read_document_with(&state, &o.id, &o.first_document.unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(view).unwrap(),
            serde_json::json!({"title": "Chapter 1", "body": "", "itemType": "document"})
        );
    }

    #[test]
    fn parallel_creates_are_serialised() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let folder = o.tree[0].id.clone();
        std::thread::scope(|s| {
            for _ in 0..2 {
                s.spawn(|| {
                    for _ in 0..20 {
                        create_document_with(&state, &o.id, &folder, "Scene").unwrap();
                    }
                });
            }
        });
        let (p, _) = Project::open(FsStorage::new(&o.path)).unwrap();
        let scenes: Vec<_> = p.tree()[0]
            .children
            .iter()
            .filter(|n| n.title == "Scene")
            .map(|n| n.id.clone())
            .collect();
        assert_eq!(scenes.len(), 40);
        assert!(scenes.iter().all(|n| {
            p.tree()[0]
                .children
                .iter()
                .any(|c| &c.id == n && c.kind == NodeKind::Document)
        }));
        let disk = Path::new(&o.path).join(&p.manifest().folder(&folder).unwrap().path);
        let files = std::fs::read_dir(disk)
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .path()
                    .extension()
                    .is_some_and(|x| x == "md")
            })
            .count();
        assert_eq!(files, 41); // 40 scenes and Chapter 1: nothing overwritten
    }

    #[test]
    fn trash_row_titles_come_from_headers() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        trash_node_with(&state, &o.id, &o.first_document.unwrap()).unwrap();
        let rows = list_trash_with(&state, &o.id).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].title, "Chapter 1");
        assert_eq!(rows[0].from.as_deref(), Some("Manuscript"));
        assert!(!rows[0].is_folder);
        assert_eq!(rows[0].item_count, 1);
    }

    #[test]
    fn too_new_open_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        close_with(&state, &o.id);
        let manifest = Path::new(&o.path).join(MANIFEST_FILE);
        let text = std::fs::read_to_string(&manifest).unwrap();
        let text = text.replace("\"minReader\": 1", "\"minReader\": 99");
        std::fs::write(&manifest, &text).unwrap();
        let err = open_project_with(&state, Path::new(&o.path)).unwrap_err();
        assert_eq!(err.code, ErrorCode::TooNew);
        assert_eq!(std::fs::read_to_string(&manifest).unwrap(), text);
    }

    #[test]
    fn report_view_names_found_items() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let a = create_project_with(&state, "A").unwrap();
        let folder = a.tree[0].id.clone();
        let id = create_document_with(&state, &a.id, &folder, "Stray").unwrap();
        let src = with_project(&state, &a.id, |p| {
            let rel = p.path_of(&id).unwrap().clone();
            Ok((p.storage().read(&rel)?, rel))
        })
        .unwrap();

        let b = create_project_with(&state, "B").unwrap();
        let name = src.1.file_name();
        let dest = Path::new(&b.path).join("manuscript");
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::write(dest.join(name), &src.0).unwrap();
        close_with(&state, &b.id);

        let o = open_project_with(&state, Path::new(&b.path)).unwrap();
        assert_eq!(o.report.found, vec!["Stray".to_string()]);
        assert!(titles(&o.tree[0].children).contains(&"Stray"));
    }

    #[test]
    fn json_shapes_are_pinned() {
        use crate::library_cmds::Startup;
        fn v(x: impl Serialize) -> serde_json::Value {
            serde_json::to_value(x).unwrap()
        }
        assert_eq!(
            v(Startup::FirstLaunch {
                default_path: "/d".into()
            }),
            serde_json::json!({"state": "firstLaunch", "defaultPath": "/d"})
        );
        assert_eq!(
            v(Startup::LibraryMissing { path: "/p".into() }),
            serde_json::json!({"state": "libraryMissing", "path": "/p"})
        );
        assert_eq!(
            v(AppError {
                code: ErrorCode::TooNew,
                detail: "d".into()
            }),
            serde_json::json!({"code": "TooNew", "detail": "d"})
        );
        let row = crate::library_cmds::ProjectRow {
            id: "i".into(),
            name: "n".into(),
            path: "p".into(),
            too_new: false,
            last_opened: None,
            external: true,
            missing: false,
            unreadable: true,
        };
        assert_eq!(
            v(row),
            serde_json::json!({"id":"i","name":"n","path":"p","tooNew":false,"lastOpened":null,"external":true,"missing":false,"unreadable":true})
        );
        let report = ReportView::default();
        assert_eq!(
            v(&report),
            serde_json::json!({"found":[],"missing":[],"duplicates":[],"copies":[],"conflicts":[],"recreated":[]})
        );
        let (fid, did, mid) = (Id::new(), Id::new(), Id::new());
        let tree = vec![TreeNode {
            id: fid.clone(),
            title: "Manuscript".into(),
            kind: NodeKind::Folder,
            item_type: None,
            profile_kind: None,
            role: Some(FolderRole::Manuscript),
            children: vec![
                TreeNode {
                    id: did.clone(),
                    title: "Chapter 1".into(),
                    kind: NodeKind::Document,
                    item_type: Some(ItemType::Document),
                    profile_kind: None,
                    role: None,
                    children: Vec::new(),
                },
                TreeNode {
                    id: mid.clone(),
                    title: String::new(),
                    kind: NodeKind::Missing,
                    item_type: None,
                    profile_kind: None,
                    role: None,
                    children: Vec::new(),
                },
            ],
        }];
        let opened = OpenedProject {
            id: "i".into(),
            name: "n".into(),
            path: "p".into(),
            sync: None,
            tree,
            report,
            first_document: Some(did.clone()),
        };
        assert_eq!(
            v(opened),
            serde_json::json!({
                "id": "i", "name": "n", "path": "p", "sync": null,
                "tree": [{"id": fid.as_str(), "title": "Manuscript", "kind": "folder", "role": "manuscript", "children": [
                    {"id": did.as_str(), "title": "Chapter 1", "kind": "document", "itemType": "document", "children": []},
                    {"id": mid.as_str(), "title": "", "kind": "missing", "children": []}
                ]}],
                "report": v(ReportView::default()),
                "firstDocument": did.as_str()
            })
        );
        let eid = Id::new();
        let t = TrashRow {
            entry_id: eid.clone(),
            title: "t".into(),
            is_folder: true,
            item_count: 3,
            from: Some("Manuscript".into()),
            deleted_at: "2026-01-01T00:00:00Z".into(),
        };
        assert_eq!(
            v(t),
            serde_json::json!({"entryId": eid.as_str(), "title": "t", "isFolder": true,
                "itemCount": 3, "from": "Manuscript", "deletedAt": "2026-01-01T00:00:00Z"})
        );
        assert_eq!(
            v(DocumentView {
                title: "t".into(),
                body: "b".into(),
                item_type: ItemType::Document,
                profile_kind: None,
                facts: None,
            }),
            serde_json::json!({"title": "t", "body": "b", "itemType": "document"})
        );
        let info = crate::library_cmds::LibraryInfo {
            root: "/r".into(),
            author: "Ana".into(),
            sync: None,
            recreated: vec!["Inbox".into()],
        };
        assert_eq!(
            v(Startup::Ready { library: info }),
            serde_json::json!({"state": "ready", "library": {
                "root": "/r", "author": "Ana", "sync": null, "recreated": ["Inbox"]}})
        );
        let error = AppError {
            code: ErrorCode::NotALibrary,
            detail: "d".into(),
        };
        assert_eq!(
            v(Startup::Failed { error }),
            serde_json::json!({"state": "failed", "error": {"code": "NotALibrary", "detail": "d"}})
        );
    }

    #[test]
    fn reopening_keeps_the_same_session() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let first = state.projects.lock().unwrap().get(&o.id).cloned().unwrap();
        let folder = o.tree[0].id.clone();
        create_document_with(&state, &o.id, &folder, "Scene").unwrap();

        let again = open_project_with(&state, Path::new(&o.path)).unwrap();
        let second = state.projects.lock().unwrap().get(&o.id).cloned().unwrap();
        assert!(Arc::ptr_eq(&first, &second));
        assert_eq!(again.tree[0].children.len(), 2);
        assert_eq!(again.report, ReportView::default());

        // Concurrent opens of the same path still end with one session.
        std::thread::scope(|s| {
            for _ in 0..4 {
                s.spawn(|| open_project_with(&state, Path::new(&o.path)).unwrap());
            }
        });
        let third = state.projects.lock().unwrap().get(&o.id).cloned().unwrap();
        assert!(Arc::ptr_eq(&first, &third));
        assert_eq!(state.projects.lock().unwrap().len(), 1);
    }

    #[test]
    fn moving_a_folder_is_refused_and_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let sub = create_folder_with(&state, &o.id, Some(&o.tree[0].id), "Part").unwrap();
        let before = with_project(&state, &o.id, |p| Ok(p.tree())).unwrap();
        let err = move_document_with(&state, &o.id, &sub, None, 0).unwrap_err();
        assert_eq!(err.code, ErrorCode::Invalid);
        assert_eq!(
            with_project(&state, &o.id, |p| Ok(p.tree())).unwrap(),
            before
        );
    }

    fn read_doc(state: &AppState, project: &str, id: &Id) -> (String, String) {
        with_project(state, project, |p| {
            let i = p.read_item(id)?;
            Ok((i.header.title, i.body))
        })
        .unwrap()
    }

    #[test]
    fn save_document_writes_body_and_keeps_header() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = o.first_document.unwrap();
        save_document_with(&state, &o.id, &id, "Hello\n").unwrap();
        let (title, body) = read_doc(&state, &o.id, &id);
        assert_eq!(title, "Chapter 1");
        assert_eq!(body, "Hello\n");
    }

    #[test]
    fn save_document_unknown_id_is_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let err = save_document_with(&state, &o.id, &Id::new(), "x").unwrap_err();
        assert_eq!(err.code, ErrorCode::NotFound);
    }

    #[test]
    fn named_snapshot_lists_with_name() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = o.first_document.unwrap();
        let kind = SnapshotKind::Named {
            name: "Draft 1".into(),
        };
        take_snapshot_with(&state, &o.id, &id, kind).unwrap();
        let rows = list_snapshots_with(&state, &o.id, &id).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].reason, "named");
        assert_eq!(rows[0].name.as_deref(), Some("Draft 1"));
    }

    #[test]
    fn blank_snapshot_name_is_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = o.first_document.unwrap();
        let kind = SnapshotKind::Named { name: "   ".into() };
        let err = take_snapshot_with(&state, &o.id, &id, kind).unwrap_err();
        assert_eq!(err.code, ErrorCode::Invalid);
        assert!(list_snapshots_with(&state, &o.id, &id).unwrap().is_empty());
    }

    #[test]
    fn restore_puts_text_back_and_keeps_current_as_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = o.first_document.unwrap();
        save_document_with(&state, &o.id, &id, "A\n").unwrap();
        let snap = take_snapshot_with(&state, &o.id, &id, SnapshotKind::Close).unwrap();
        save_document_with(&state, &o.id, &id, "B\n").unwrap();
        // Snapshot times are whole seconds; keep the restore's own snapshot newest.
        std::thread::sleep(std::time::Duration::from_millis(1100));
        restore_snapshot_with(&state, &o.id, &id, &snap).unwrap();
        assert_eq!(read_doc(&state, &o.id, &id).1, "A\n");
        let rows = list_snapshots_with(&state, &o.id, &id).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].reason, "timer");
    }

    #[test]
    fn open_project_thins_old_history() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let id = o.first_document.clone().unwrap();
        let snaps = with_project(&state, &o.id, |p| {
            let t = HistoryTarget::Item(id.clone());
            Ok(vec![
                p.snapshot(t.clone(), SnapshotReason::Timer)?,
                p.snapshot(t, SnapshotReason::Timer)?,
            ])
        })
        .unwrap();
        close_with(&state, &o.id);
        let day = (chrono::Utc::now() - chrono::Duration::days(40))
            .date_naive()
            .and_hms_opt(12, 0, 0)
            .unwrap()
            .and_utc();
        for (n, s) in snaps.iter().enumerate() {
            let meta = Path::new(&o.path)
                .join(".history")
                .join(id.as_str())
                .join(format!("{s}.json"));
            let mut v: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&meta).unwrap()).unwrap();
            let at = day + chrono::Duration::minutes(n as i64);
            v["takenAt"] = at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true).into();
            std::fs::write(&meta, serde_json::to_vec_pretty(&v).unwrap()).unwrap();
        }
        let o = open_project_with(&state, Path::new(&o.path)).unwrap();
        let rows = list_snapshots_with(&state, &o.id, &id).unwrap();
        assert_eq!(rows.len(), 1);
    }

    #[test]
    fn missing_items_read_as_text() {
        let r = ReconcileReport {
            missing: vec![Id::new()],
            ..Default::default()
        };
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "N").unwrap();
        let v = with_project(&state, &o.id, |p| Ok(view_of(p, &r))).unwrap();
        assert!(v.missing[0].starts_with("Missing item (…"));
    }
}
