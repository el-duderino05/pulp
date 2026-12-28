// SPDX-License-Identifier: MPL-2.0
use pulp_core::{header::*, id::Id, manifest::Node, profile::*, project::*, search::*, storage::*};
use std::cell::Cell;
use std::slice::from_ref;

struct Fixture {
    project: Project<FsStorage>,
    folder: Id,
    _dir: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let project = Project::create(FsStorage::new(dir.path()), "X").unwrap();
        let folder = match &project.manifest().tree[0] {
            Node::Folder(f) => f.id.clone(),
            _ => unreachable!(),
        };
        Fixture {
            project,
            folder,
            _dir: dir,
        }
    }

    fn doc(&mut self, title: &str, body: &str) -> Id {
        let p = &mut self.project;
        let id = p
            .create_document(&self.folder, title, DocKind::Prose)
            .unwrap();
        p.save_body(&id, &format!("{body}\n")).unwrap();
        id
    }

    fn profile(&mut self, title: &str, names: ProfileNames, fields: &[(&str, &str)]) -> Id {
        let p = &mut self.project;
        let id = p
            .create_profile(&self.folder, title, ProfileKind::Character)
            .unwrap();
        p.save_body(&id, "\n").unwrap();
        let fields: Vec<_> = fields
            .iter()
            .map(|(label, value)| ProfileField {
                label: label.to_string(),
                value: value.to_string(),
            })
            .collect();
        p.save_profile_facts(&id, Some(&names), &fields).unwrap();
        id
    }

    fn found(&self, query: &str) -> Vec<Id> {
        let hits = self.project.search(query);
        hits.into_iter().map(|h| h.id).collect()
    }

    /// Every hit of the only item in the project.
    fn all(&self, query: &str) -> ItemHits {
        let id = &self.project.manifest().item_ids()[0];
        self.project.search_item(query, id).unwrap()
    }
}

fn utf16(text: &str, (start, end): (usize, usize)) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    String::from_utf16(&units[start..end]).expect("a mark cuts a character")
}

fn marked(hit: &Hit) -> Vec<String> {
    hit.marks.iter().map(|m| utf16(&hit.text, *m)).collect()
}

fn texts(hits: &ItemHits) -> Vec<&str> {
    hits.hits.iter().map(|h| h.text.as_str()).collect()
}

#[test]
fn all_words_in_any_order_and_any_part() {
    let mut f = Fixture::new();
    let both = f.doc("Inês", "She took the ferry.");
    let one = f.doc("Other", "The ferry left.");
    assert_eq!(f.found("ines ferry"), from_ref(&both));
    assert_eq!(f.found("ferry ines"), from_ref(&both));
    assert_eq!(f.found("ferr"), [both, one.clone()]);
    assert_eq!(f.project.search_item("ines ferry", &one), None);
}

#[test]
fn a_title_alone_is_enough() {
    let mut f = Fixture::new();
    f.doc("The Ferry", "Nothing here.");
    let found = f.project.search("ferry");
    assert_eq!(found[0].title_marks, [(4, 9)]);
    assert_eq!((found[0].hit_count, found[0].hits.len()), (0, 0));
}

#[test]
fn folds_case_accents_and_quotes() {
    for (text, query, mark) in [
        ("Um Capítulo novo", "CAPITULO", "Capítulo"),
        ("I don’t know", "don't", "don’t"),
        ("I don't know", "don’t", "don't"),
        ("μια οδός εδώ", "ΟΔΟΣ", "οδός"),
        ("in İzmir now", "izmir", "İzmir"),
        ("a Straße b", "STRAßE", "Straße"),
        ("um cafe\u{301} bom", "cafe\u{301}", "café"),
        ("an x\u{302} here", "x", "x\u{302}"),
        (
            "the last\u{a0} ferry left",
            "\"last ferry\"",
            "last\u{a0} ferry",
        ),
        ("한 각 글", "가", "각"),
    ] {
        let mut f = Fixture::new();
        f.doc("T", text);
        assert_eq!(marked(&f.all(query).hits[0]), [mark], "{query}");
    }
}

#[test]
fn a_phrase_must_be_together() {
    let mut f = Fixture::new();
    let together = f.doc("A", "the last ferry left");
    f.doc("B", "the ferry was last");
    for query in [
        "\"last ferry\"",
        "“last ferry”",
        "\"last  Ferry",
        "left \"last ferry",
    ] {
        assert_eq!(f.found(query), from_ref(&together), "{query}");
    }
    assert_eq!(f.found("last ferry").len(), 2);
}

#[test]
fn finds_words_split_by_formatting() {
    let mut f = Fixture::new();
    f.doc("A", "The fer**ry** and H~2~O.");
    assert_eq!(marked(&f.all("ferry").hits[0]), ["ferry"]);
    assert_eq!(marked(&f.all("H2O").hits[0]), ["H2O"]);
}

#[test]
fn ranks_titles_names_headings_then_text() {
    let mut f = Fixture::new();
    let text = f.doc("A", "A lamp.");
    let heading = f.doc("B", "# The lamp");
    let names = ProfileNames {
        full: Some("Lamp".into()),
        ..Default::default()
    };
    let name = f.profile("C", names, &[]);
    let title = f.doc("Lamp", "Nothing.");
    let also_text = f.doc("D", "Another lamp.");
    assert_eq!(f.found("lamp"), [title, name, heading, text, also_text]);
    let kinds: Vec<_> = f
        .project
        .search("lamp")
        .iter()
        .filter_map(|i| i.hits.first().map(|h| h.kind))
        .collect();
    use HitKind::*;
    assert_eq!(kinds, [Detail, Heading, Body, Body]);
}

#[test]
fn best_sentences_first() {
    let mut f = Fixture::new();
    f.doc(
        "A",
        "A ferry came. Rain fell.\n\nThe last one. The last ferry left.",
    );
    let found = f.project.search("last ferry");
    assert_eq!(texts(&found[0]), ["The last ferry left.", "A ferry came."]);
    assert_eq!(found[0].hit_count, 3);
    let all = f.all("last ferry");
    assert_eq!(all.hits.len(), 3);
    // `text` holds the sentence, `place` the whole paragraph.
    let best = &all.hits[0];
    assert_eq!(best.marks, [(4, 8), (9, 14)]);
    let place = best.place.as_ref().unwrap();
    assert_eq!(
        all.blocks[place.block],
        "The last one. The last ferry left."
    );
    assert_eq!((place.start, place.end), (18, 22));
}

#[test]
fn overlapping_words_make_one_mark() {
    let mut f = Fixture::new();
    f.doc("A", "The ferry left.");
    let hit = &f.all("fer ferry erry").hits[0];
    assert_eq!(hit.marks, [(4, 9)]);
    assert_eq!(hit.place.as_ref().unwrap().end, 9);
}

#[test]
fn a_phrase_across_a_line_break_keeps_both_lines() {
    let mut f = Fixture::new();
    f.doc("A", "Zero. The last\\\nferry left. Rain fell.");
    let all = f.all("\"last ferry\"");
    assert_eq!(texts(&all), ["The last\nferry left."]);
    assert_eq!(marked(&all.hits[0]), ["last\nferry"]);
}

#[test]
fn marks_are_utf16() {
    let mut f = Fixture::new();
    f.doc("😀 Inês", "😀 Inês left.");
    let all = f.all("ines");
    assert_eq!(all.title_marks, [(3, 7)]);
    assert_eq!(all.hits[0].marks, [(3, 7)]);
    let place = all.hits[0].place.as_ref().unwrap();
    assert_eq!((place.start, place.end), (3, 7));
}

#[test]
fn title_marks_count_the_white_space_around_it() {
    let mut f = Fixture::new();
    let id = f.doc("  Lamp ", "Nothing.");
    assert_eq!(f.project.content(&id).unwrap().title, "  Lamp ");
    assert_eq!(f.all("lamp").title_marks, [(2, 6)]);
}

#[test]
fn equal_blocks_are_told_apart() {
    let mut f = Fixture::new();
    f.doc("A", "The ferry.\n\nRain.\n\nThe ferry.");
    let all = f.all("ferry");
    let places = all.hits.iter().map(|h| h.place.as_ref().unwrap());
    let nths: Vec<_> = places.map(|p| (p.block, p.nth)).collect();
    assert_eq!(nths, [(0, 0), (0, 1)]);
    assert_eq!(all.blocks, ["The ferry."]);
}

#[test]
fn details_show_label_and_value() {
    let mut f = Fixture::new();
    let names = ProfileNames {
        first: Some("Ana".into()),
        surname: Some("Reis".into()),
        other: vec!["Aninhas".into()],
        ..Default::default()
    };
    f.profile(
        "The pilot",
        names,
        &[
            ("Occupation", "Harbour pilot, once"),
            ("Age", ""),
            ("", "tall"),
        ],
    );
    let all = f.all("pilot");
    assert_eq!(all.hits.len(), 1);
    assert_eq!(all.hits[0].kind, HitKind::Detail);
    assert_eq!(all.hits[0].text, "Occupation: Harbour pilot, once");
    assert_eq!(all.hits[0].place, None);
    assert_eq!(marked(&all.hits[0]), ["pilot"]);
    assert_eq!(texts(&f.all("tall")), ["tall"]);
    // One name is one hit, not one for each way to say it, and an empty field is none.
    assert_eq!(texts(&f.all("ana")), ["Ana Reis"]);
    assert_eq!(texts(&f.all("aninhas")), ["Aninhas"]);
    assert!(f.found("age").is_empty());
}

#[test]
fn empty_or_blank_queries_find_nothing() {
    let mut f = Fixture::new();
    f.doc("A", "Text \"\" here.");
    for query in ["", "  ", "\"\"", "\"", "“ ”", "\u{301}"] {
        assert!(f.found(query).is_empty(), "{query:?}");
    }
}

#[test]
fn links_to_groups_by_sentence() {
    let mut f = Fixture::new();
    let ana = f.doc("Ana", "Nothing.");
    let to = |text: &str| format!("[{text}](pulp:{ana})");
    let (a, b, c) = (to("Ana"), to("her"), to("Reis"));
    let one = f.doc(
        "One",
        &format!("Rain. I saw {a} and {b}. No link. Then {c}."),
    );
    let table = f.doc("Two", &format!("| {a} | x |\n| --- | --- |\n| y | z |"));
    let gone = f.doc("Three", &a);
    f.doc("Four", "[Web](https://example.com) and Ana.");
    f.project.trash_item(&gone).unwrap();

    let found = f.project.links_to(&ana);
    let ids: Vec<_> = found.iter().map(|i| i.id.clone()).collect();
    assert_eq!(ids, [one, table]);
    assert_eq!(found[0].hit_count, 2);
    assert_eq!(texts(&found[0]), ["I saw Ana and her.", "Then Reis."]);
    assert_eq!(marked(&found[0].hits[0]), ["Ana", "her"]);
    let places: Vec<_> = found[0]
        .hits
        .iter()
        .map(|h| h.place.as_ref().unwrap())
        .map(|p| utf16(&found[0].blocks[p.block], (p.start, p.end)))
        .collect();
    assert_eq!(places, ["Ana", "Reis"]);
    assert_eq!(texts(&found[1]), ["Ana"]);
}

#[test]
fn a_link_across_sentences_keeps_them_together() {
    let mut f = Fixture::new();
    let ana = f.doc("Ana", "Nothing.");
    f.doc(
        "A",
        &format!("Rain. [He left. She stayed](pulp:{ana}) on. End."),
    );
    let found = f.project.links_to(&ana);
    assert_eq!(texts(&found[0]), ["He left. She stayed on."]);
    assert_eq!(marked(&found[0].hits[0]), ["He left. She stayed"]);
}

#[test]
fn titles_like_mr_do_not_end_a_sentence() {
    let titles = "Mr. Mrs. Ms. Dr. St. Prof. Sr. Sra. Dra.";
    for title in titles.split(' ').chain(["Sr. Dr.", "(Mr.", "“Dra."]) {
        let mut f = Fixture::new();
        let ana = f.doc("Ana", "Nothing.");
        f.doc(
            "A",
            &format!("Rain. Then {title} [Reis](pulp:{ana}) left. End."),
        );
        let found = f.project.links_to(&ana);
        assert_eq!(texts(&found[0]), [format!("Then {title} Reis left.")]);
    }
    let mut f = Fixture::new();
    f.doc("A", "He met Amr. Reis left.");
    assert_eq!(texts(&f.all("reis")), ["Reis left."]);
}

#[test]
fn entries_give_names_and_headings_in_tree_order() {
    let mut f = Fixture::new();
    let doc = f.doc("A", "Scene\n\n# Scene\n\n# Other\n\n## Scene");
    let names = ProfileNames {
        first: Some("Ana".into()),
        surname: Some("Reis".into()),
        ..Default::default()
    };
    let ana = f.profile("Ana Reis", names, &[]);
    f.project.move_item(&ana, Some(&f.folder), 0).unwrap();

    let entries = f.project.entries();
    assert_eq!([&entries[0].id, &entries[1].id], [&ana, &doc]);
    assert_eq!(entries[0].names, ["Ana Reis", "Ana", "Reis"]);
    let heading = |text: &str, nth| Heading {
        text: text.into(),
        nth,
    };
    // `nth` counts every kind of block.
    let headings = [
        heading("Scene", 1),
        heading("Other", 0),
        heading("Scene", 2),
    ];
    assert_eq!(entries[1].headings, headings);
}

#[test]
fn json_is_camel_case() {
    let mut f = Fixture::new();
    f.doc("Lamp", "A lamp.");
    let json = serde_json::to_value(f.project.search("lamp")).unwrap();
    assert_eq!(json[0]["titleMarks"], serde_json::json!([[0, 4]]));
    assert_eq!(json[0]["hitCount"], 1);
    assert_eq!(json[0]["hits"][0]["kind"], "body");
    assert_eq!(json[0]["blocks"], serde_json::json!(["A lamp."]));
    let place = serde_json::json!({ "block": 0, "nth": 0, "start": 2, "end": 6 });
    assert_eq!(json[0]["hits"][0]["place"], place);
}

#[test]
fn odd_queries_and_texts_never_cut_a_character() {
    let long = "ação".repeat(5000);
    let odd = [
        "😀",
        "👩‍👩‍👧 family 🇵🇹. 👍🏽 ok",
        "e\u{301}\u{327}\u{302} x\u{302}\u{302}",
        "\u{301}\u{301}",
        "a\u{301}b \u{301} c",
        "Straße ẞ SS",
        "İstanbul Iı i",
        "ﬁn ﬂy fi",
        "각가 한국어. 가",
        "\u{1100}\u{1161}\u{11a8}",
        "\"\"\"",
        "“”„‟",
        "'‘’",
        "“ferry",
        "ΟΔΟΣ ΐ ᾳ",
        "\u{85}\u{a0}\u{2003}\u{3000}x",
        "क्षि நி",
        "Mr.",
        "Mr. Mr.",
        ". . .",
        "?!",
        "\u{200b}\u{feff}\u{ad}x",
        "aaa aa a",
        "𝔸𝕓 \u{1d15e}",
        long.as_str(),
    ];
    let mut f = Fixture::new();
    let target = f.doc("Target", "x");
    for text in odd {
        let link = format!("[{}](pulp:{target})", text.replace('"', "\\\""));
        let body = format!("{text}\n\n# {text}\n\n{text} {link}{link} {text}\\\n{text}");
        f.doc(text, &body);
        f.doc(&format!(" \u{3000}{text} "), &body);
        f.doc(
            "Empty",
            &format!("[](pulp:{target})\n\nHi. [ ](pulp:{target}) [ a. ](pulp:{target})"),
        );
    }
    let compared = Cell::new(0);
    let check = |item: &ItemHits, of_words: bool| {
        let content = f.project.content(&item.id).unwrap();
        let title = &content.title;
        for mark in &item.title_marks {
            assert!(!utf16(title, *mark).is_empty());
        }
        assert!(item.title_marks.windows(2).all(|m| m[0].1 <= m[1].0));
        // The same words in a heading have the same marks, but for the white space before them.
        let heading = item.hits.iter().find(|h| h.kind == HitKind::Heading);
        if let Some(heading) = heading.filter(|h| h.text == title.trim()) {
            let before = title.chars().take_while(|c| c.is_whitespace()).count();
            let marks: Vec<_> = heading
                .marks
                .iter()
                .map(|(start, end)| (start + before, end + before))
                .collect();
            if of_words {
                assert_eq!(item.title_marks, marks, "{title:?}");
                compared.set(compared.get() + 1);
            }
        }
        assert_eq!(item.hit_count, item.hits.len());
        for hit in &item.hits {
            assert!(marked(hit).iter().all(|m| !m.is_empty()));
            assert!(hit.marks.windows(2).all(|m| m[0].1 <= m[1].0));
            let place = hit.place.as_ref().unwrap();
            let first = utf16(&item.blocks[place.block], (place.start, place.end));
            if of_words {
                assert_eq!(marked(hit)[0], first);
            }
        }
    };
    let ids = f.project.manifest().item_ids();
    let mut found = 0;
    for query in odd.iter().flat_map(|q| [q.to_string(), format!("\"{q}\"")]) {
        f.project.search(&query);
        for id in &ids {
            if let Some(item) = f.project.search_item(&query, id) {
                check(&item, true);
                found += 1;
            }
        }
    }
    assert!(found > odd.len());
    assert!(compared.get() > odd.len());
    let links = f.project.links_to(&target);
    assert!(links.len() > odd.len());
    links.iter().for_each(|item| check(item, false));
}
