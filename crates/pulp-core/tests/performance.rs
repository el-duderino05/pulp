// SPDX-License-Identifier: MPL-2.0
//! A 300,000-word project of 500 documents should open in under 3 s and search in under 1 s. The test
//! fails at twice that. See the times with `--nocapture`.
use pulp_core::{header::*, project::*, storage::*};
use std::time::{Duration, Instant};

const DOCUMENTS: usize = 500;
const WORDS: usize = 600;
const VOCABULARY: [&str; 16] = [
    "the",
    "last",
    "ferry",
    "left",
    "Inês",
    "watched",
    "harbour",
    "lights",
    "and",
    "a",
    "coração",
    "of",
    "rain",
    "fell",
    "don’t",
    "wait",
];

fn body(doc: usize, link_to: &str) -> String {
    let mut out = format!("# Chapter {doc}\n\nSee [the next one](pulp:{link_to}).\n");
    for i in 0..WORDS {
        if i % 100 == 0 {
            out.push('\n');
        }
        // Steps through the vocabulary differently in every document and sentence.
        out.push_str(VOCABULARY[(i * 7 + i / 12 + doc) % VOCABULARY.len()]);
        out.push_str(match i {
            _ if i % 100 == 99 => ".\n",
            _ if i % 12 == 11 => ". ",
            _ => " ",
        });
    }
    if doc == 250 {
        out.push_str("\nA zeppelin.\n");
    }
    out
}

fn timed<T>(what: &str, limit: Duration, run: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let out = run();
    let took = start.elapsed();
    println!("{what}: {took:.0?}");
    assert!(took < limit, "{what} took {took:?}");
    out
}

#[test]
fn a_long_project_opens_and_searches_quickly() {
    let dir = tempfile::tempdir().unwrap();
    Project::create(FsStorage::new(dir.path()), "Long").unwrap();
    let headers: Vec<_> = (0..DOCUMENTS)
        .map(|i| ItemHeader::new_document(&format!("Document {i}"), DocKind::Prose))
        .collect();
    for (i, header) in headers.iter().enumerate() {
        let file = ItemFile {
            header: header.clone(),
            body: body(i, headers[(i + 1) % DOCUMENTS].id.as_str()),
        };
        let path = dir.path().join(format!("manuscript/document-{i}.md"));
        std::fs::write(path, render_markdown_item(&file)).unwrap();
    }

    let open = || {
        let (project, _) = Project::open(FsStorage::new(dir.path())).unwrap();
        let tree = project.opened_tree();
        (project, tree)
    };
    // The first opening also adds the documents to the manifest.
    timed("first opening", Duration::from_secs(6), open);
    let (project, tree) = timed("opening", Duration::from_secs(6), open);
    assert_eq!(tree[0].children.len(), DOCUMENTS);

    for (what, query, items) in [
        ("a common word", "ferry", DOCUMENTS),
        ("a rare word", "zeppelin", 1),
        ("one letter", "a", DOCUMENTS),
        ("a phrase", "\"last ferry\"", 0),
        ("a phrase that is there", "\"the lights\"", DOCUMENTS),
    ] {
        let found = timed(what, Duration::from_secs(2), || project.search(query));
        assert_eq!(found.len(), items, "{what}");
    }
    assert_eq!(project.links_to(&headers[1].id).len(), 1);
}
