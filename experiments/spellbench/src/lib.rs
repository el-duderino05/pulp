// SPDX-License-Identifier: MPL-2.0
//! Rust spell engine wrapped the same way as the JS one (see `js-engine.ts`).

use spellbook::Dictionary;

pub struct Engine {
    dict: Dictionary,
}

pub fn load(aff: &str, dic: &str) -> Result<Engine, String> {
    let dict = Dictionary::new(aff, dic).map_err(|e| e.to_string())?;
    Ok(Engine { dict })
}

impl Engine {
    pub fn check(&self, word: &str) -> bool {
        self.dict.check(word)
    }

    pub fn suggest(&self, word: &str) -> Vec<String> {
        let mut out = Vec::new();
        self.dict.suggest(word, &mut out);
        out
    }

    /// Indexes of the misspelled words.
    pub fn check_many(&self, words: &[String]) -> Vec<u32> {
        words
            .iter()
            .enumerate()
            .filter(|(_, w)| !self.dict.check(w))
            .map(|(i, _)| i as u32)
            .collect()
    }
}
