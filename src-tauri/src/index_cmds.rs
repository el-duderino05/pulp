// SPDX-License-Identifier: MPL-2.0
use crate::error::AppError;
use crate::state::{AppState, run, update_device, with_project};
use pulp_core::id::Id;
use pulp_core::search::{Entry, ItemHits};
use serde::Serialize;
use tauri::AppHandle;

const RECENT_MAX: usize = 20;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectView {
    pub panel_open: bool,
    pub recent: Vec<String>,
}

pub fn project_entries_with(state: &AppState, project: &str) -> Result<Vec<Entry>, AppError> {
    with_project(state, project, |p| Ok(p.entries()))
}

pub fn search_project_with(
    state: &AppState,
    project: &str,
    query: &str,
) -> Result<Vec<ItemHits>, AppError> {
    with_project(state, project, |p| Ok(p.search(query)))
}

pub fn search_item_with(
    state: &AppState,
    project: &str,
    query: &str,
    id: &Id,
) -> Result<Option<ItemHits>, AppError> {
    with_project(state, project, |p| Ok(p.search_item(query, id)))
}

pub fn links_to_with(state: &AppState, project: &str, id: &Id) -> Result<Vec<ItemHits>, AppError> {
    with_project(state, project, |p| Ok(p.links_to(id)))
}

pub fn project_view_with(state: &AppState, project: &str) -> Result<ProjectView, AppError> {
    with_project(state, project, |_| Ok(()))?;
    let device = state.device.lock().expect("device lock");
    Ok(ProjectView {
        panel_open: device.panel_open.get(project).copied().unwrap_or_default(),
        recent: device
            .recent_items
            .get(project)
            .cloned()
            .unwrap_or_default(),
    })
}

pub fn note_opened_with(state: &AppState, project: &str, id: &Id) -> Result<(), AppError> {
    with_project(state, project, |_| Ok(()))?;
    let id = id.to_string();
    // Only a convenience: a failed save must not get in the writer's way.
    let _ = update_device(state, |d| {
        let recent = d.recent_items.entry(project.to_string()).or_default();
        recent.retain(|r| *r != id);
        recent.insert(0, id);
        recent.truncate(RECENT_MAX);
    });
    Ok(())
}

pub fn set_panel_open_with(state: &AppState, project: &str, open: bool) -> Result<(), AppError> {
    with_project(state, project, |_| Ok(()))?;
    // Only a convenience, as above.
    let _ = update_device(state, |d| {
        d.panel_open.insert(project.to_string(), open);
    });
    Ok(())
}

#[tauri::command]
pub async fn project_entries(app: AppHandle, project: String) -> Result<Vec<Entry>, AppError> {
    run(app, move |s| project_entries_with(s, &project)).await
}

#[tauri::command]
pub async fn search_project(
    app: AppHandle,
    project: String,
    query: String,
) -> Result<Vec<ItemHits>, AppError> {
    run(app, move |s| search_project_with(s, &project, &query)).await
}

#[tauri::command]
pub async fn search_item(
    app: AppHandle,
    project: String,
    query: String,
    id: Id,
) -> Result<Option<ItemHits>, AppError> {
    run(app, move |s| search_item_with(s, &project, &query, &id)).await
}

#[tauri::command]
pub async fn links_to(app: AppHandle, project: String, id: Id) -> Result<Vec<ItemHits>, AppError> {
    run(app, move |s| links_to_with(s, &project, &id)).await
}

#[tauri::command]
pub async fn project_view(app: AppHandle, project: String) -> Result<ProjectView, AppError> {
    run(app, move |s| project_view_with(s, &project)).await
}

#[tauri::command]
pub async fn note_opened(app: AppHandle, project: String, id: Id) -> Result<(), AppError> {
    run(app, move |s| note_opened_with(s, &project, &id)).await
}

#[tauri::command]
pub async fn set_panel_open(app: AppHandle, project: String, open: bool) -> Result<(), AppError> {
    run(app, move |s| set_panel_open_with(s, &project, open)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library_cmds::create_project_with;
    use crate::project_cmds::save_document_with;
    use crate::state::test_state;
    use pulp_core::search::{Heading, Hit, HitKind, ItemHits, Place};
    use std::collections::BTreeMap;
    use std::path::{Path, PathBuf};

    fn open_two(dir: &Path) -> (AppState, String, String) {
        let state = test_state(dir);
        let a = create_project_with(&state, "A").unwrap().id;
        let b = create_project_with(&state, "B").unwrap().id;
        (state, a, b)
    }

    fn id(n: usize) -> Id {
        Id::parse(&format!("01ARZ3NDEKTSV4RRFFQ69G5F{n:02}")).unwrap()
    }

    fn files(dir: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                out.insert(path.clone(), Vec::new());
                files(&path, out);
            } else {
                let bytes = std::fs::read(&path).unwrap();
                out.insert(path, bytes);
            }
        }
    }

    #[test]
    fn recent_items_are_newest_first_without_repeats() {
        let dir = tempfile::tempdir().unwrap();
        let (state, p, other) = open_two(dir.path());
        for n in [1, 2, 1] {
            note_opened_with(&state, &p, &id(n)).unwrap();
        }
        let recent = |p: &str| project_view_with(&state, p).unwrap().recent;
        assert_eq!(recent(&p), [id(1).to_string(), id(2).to_string()]);
        assert!(recent(&other).is_empty());

        for n in 0..25 {
            note_opened_with(&state, &p, &id(n)).unwrap();
        }
        let got = recent(&p);
        assert_eq!(got.len(), 20);
        assert_eq!(got[0], id(24).to_string());
        assert_eq!(got[19], id(5).to_string());
    }

    #[test]
    fn panel_state_is_per_project() {
        let dir = tempfile::tempdir().unwrap();
        let (state, a, b) = open_two(dir.path());
        let open = |p: &str| project_view_with(&state, p).unwrap().panel_open;
        assert!(!open(&a));
        set_panel_open_with(&state, &a, true).unwrap();
        assert!(open(&a));
        assert!(!open(&b));
        set_panel_open_with(&state, &a, false).unwrap();
        assert!(!open(&a));
    }

    #[test]
    fn nothing_is_written_in_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let snapshot = || {
            let mut out = BTreeMap::new();
            files(Path::new(&o.path), &mut out);
            out
        };
        let before = snapshot();
        let config = std::fs::read(&state.config_path).unwrap();
        note_opened_with(&state, &o.id, &id(1)).unwrap();
        set_panel_open_with(&state, &o.id, true).unwrap();
        assert_eq!(snapshot(), before);
        assert_ne!(std::fs::read(&state.config_path).unwrap(), config);
    }

    #[test]
    fn an_unwritable_device_file_is_not_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let blocker = dir.path().join("blocker");
        std::fs::write(&blocker, b"a file, not a folder").unwrap();
        state.config_path = blocker.join("device.json");
        note_opened_with(&state, &o.id, &id(1)).unwrap();
        set_panel_open_with(&state, &o.id, true).unwrap();
    }

    #[test]
    fn a_project_that_is_not_open_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        assert!(project_view_with(&state, "nope").is_err());
        assert!(note_opened_with(&state, "nope", &id(1)).is_err());
        assert!(set_panel_open_with(&state, "nope", true).is_err());
        assert!(state.device.lock().unwrap().recent_items.is_empty());
    }

    #[test]
    fn search_uses_the_saved_text() {
        let dir = tempfile::tempdir().unwrap();
        let state = test_state(dir.path());
        let o = create_project_with(&state, "Novel").unwrap();
        let doc = o.first_document.unwrap();
        assert!(
            search_project_with(&state, &o.id, "lighthouse")
                .unwrap()
                .is_empty()
        );
        save_document_with(&state, &o.id, &doc, "The lighthouse.\n").unwrap();
        let found = search_project_with(&state, &o.id, "lighthouse").unwrap();
        assert_eq!(found[0].id, doc);
        let one = search_item_with(&state, &o.id, "lighthouse", &doc).unwrap();
        assert_eq!(one.unwrap().hit_count, 1);
        assert!(links_to_with(&state, &o.id, &doc).unwrap().is_empty());
        let entries = project_entries_with(&state, &o.id).unwrap();
        assert!(entries.iter().any(|e| e.id == doc));
    }

    #[test]
    fn json_matches_core_ts() {
        let hits = ItemHits {
            id: id(1),
            title_marks: vec![(0, 2)],
            hit_count: 2,
            hits: vec![
                Hit {
                    kind: HitKind::Body,
                    text: "a word".into(),
                    marks: vec![(2, 6)],
                    place: Some(Place {
                        block: 0,
                        nth: 1,
                        start: 2,
                        end: 6,
                    }),
                },
                Hit {
                    kind: HitKind::Detail,
                    text: "Age: 34".into(),
                    marks: vec![],
                    place: None,
                },
            ],
            blocks: vec!["a word".into()],
        };
        assert_eq!(
            serde_json::to_string(&hits).unwrap(),
            concat!(
                r#"{"id":"01ARZ3NDEKTSV4RRFFQ69G5F01","titleMarks":[[0,2]],"hitCount":2,"hits":["#,
                r#"{"kind":"body","text":"a word","marks":[[2,6]],"place":{"block":0,"nth":1,"start":2,"end":6}},"#,
                r#"{"kind":"detail","text":"Age: 34","marks":[],"place":null}],"blocks":["a word"]}"#
            )
        );
        let entry = Entry {
            id: id(1),
            names: vec!["Ana".into()],
            headings: vec![Heading {
                text: "One".into(),
                nth: 2,
            }],
        };
        assert_eq!(
            serde_json::to_string(&entry).unwrap(),
            r#"{"id":"01ARZ3NDEKTSV4RRFFQ69G5F01","names":["Ana"],"headings":[{"text":"One","nth":2}]}"#
        );
        let view = ProjectView {
            panel_open: true,
            recent: vec![],
        };
        assert_eq!(
            serde_json::to_string(&view).unwrap(),
            r#"{"panelOpen":true,"recent":[]}"#
        );
    }
}
