// SPDX-License-Identifier: MPL-2.0
//! Spike only (Plan 4 Part A), compiled with `--features spell-spike`: lets the
//! benchmark page call the Rust spell engine through Tauri commands.

use spellbench::Engine;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tauri::State;

/// The loaded engine; one dictionary at a time.
#[derive(Default)]
pub struct SpellState(Mutex<Option<Engine>>);

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

/// Relative paths are taken from the repository root, so the page can pass
/// `experiments/spellcheck/dicts/en-US.aff`.
fn read(path: &str) -> Result<String, String> {
    std::fs::read_to_string(repo_root().join(path)).map_err(|e| format!("{path}: {e}"))
}

fn load_strings(state: &SpellState, aff: &str, dic: &str) -> Result<u64, String> {
    let t = Instant::now();
    let engine = spellbench::load(aff, dic)?;
    let ms = t.elapsed().as_millis() as u64;
    *state.0.lock().map_err(|e| e.to_string())? = Some(engine);
    Ok(ms)
}

fn with_engine<T>(state: &SpellState, f: impl FnOnce(&Engine) -> T) -> Result<T, String> {
    let guard = state.0.lock().map_err(|e| e.to_string())?;
    guard
        .as_ref()
        .map(f)
        .ok_or_else(|| "no dictionary loaded".to_string())
}

fn check_words(state: &SpellState, words: &[String]) -> Result<Vec<u32>, String> {
    with_engine(state, |e| e.check_many(words))
}

fn suggest_word(state: &SpellState, word: &str) -> Result<Vec<String>, String> {
    with_engine(state, |e| e.suggest(word))
}

/// Returns the load time in milliseconds (file reading is not counted).
#[tauri::command]
pub fn spike_spell_load(
    state: State<SpellState>,
    aff_path: String,
    dic_path: String,
) -> Result<u64, String> {
    load_strings(&state, &read(&aff_path)?, &read(&dic_path)?)
}

/// Indexes of the misspelled words. An error (not an empty list, which would
/// mean "all correct") when no dictionary is loaded.
#[tauri::command]
pub fn spike_spell_check(state: State<SpellState>, words: Vec<String>) -> Result<Vec<u32>, String> {
    check_words(&state, &words)
}

#[tauri::command]
pub fn spike_spell_suggest(state: State<SpellState>, word: String) -> Result<Vec<String>, String> {
    suggest_word(&state, &word)
}

/// Writes the benchmark's JSON to `experiments/spellcheck/results/<timestamp>.json`
/// and returns the path.
#[tauri::command]
pub fn spike_write_results(json: String) -> Result<String, String> {
    let dir = repo_root().join("experiments/spellcheck/results");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!(
        "{}.json",
        chrono::Local::now().format("%Y%m%dT%H%M%S")
    ));
    std::fs::write(&file, json).map_err(|e| e.to_string())?;
    Ok(file.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny(name: &str) -> String {
        let p = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../experiments/spellcheck/fixtures/"
        );
        std::fs::read_to_string(format!("{p}{name}")).unwrap()
    }

    #[test]
    fn checks_words_with_the_tiny_fixture() {
        let state = SpellState::default();
        load_strings(&state, &tiny("tiny.aff"), &tiny("tiny.dic")).unwrap();
        let bad = check_words(&state, &["writer".into(), "wrnog".into()]);
        assert_eq!(bad, Ok(vec![1]));
    }

    #[test]
    fn checking_and_suggesting_without_an_engine_is_an_error() {
        let state = SpellState::default();
        assert!(check_words(&state, &["writer".into()]).is_err());
        assert!(suggest_word(&state, "writer").is_err());
    }
}
