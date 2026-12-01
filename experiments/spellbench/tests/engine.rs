// SPDX-License-Identifier: MPL-2.0
use spellbench::load;

const AFF: &str = include_str!("../../spellcheck/fixtures/tiny.aff");
const DIC: &str = include_str!("../../spellcheck/fixtures/tiny.dic");

#[test]
fn base_and_suffixed_forms_are_correct() {
    let e = load(AFF, DIC).unwrap();
    assert!(e.check("cat"));
    assert!(e.check("cats"));
}

#[test]
fn made_up_word_is_wrong() {
    assert!(!load(AFF, DIC).unwrap().check("zzxqv"));
}

#[test]
fn accented_word_is_correct() {
    assert!(load(AFF, DIC).unwrap().check("café"));
}

#[test]
fn suggestions_include_the_right_word() {
    assert!(load(AFF, DIC)
        .unwrap()
        .suggest("cst")
        .contains(&"cat".to_string()));
}

#[test]
fn check_many_returns_misspelled_indexes() {
    let e = load(AFF, DIC).unwrap();
    let words: Vec<String> = ["cat", "zzxqv", "dogs", "qwrty", "café"]
        .map(String::from)
        .to_vec();
    assert_eq!(e.check_many(&words), vec![1, 3]);
}
