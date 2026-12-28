// SPDX-License-Identifier: MPL-2.0
//! A 300,000-word project of 500 documents should open in under 3 s and search in under 1 s. The test
//! fails at twice that. See the times with `--nocapture`.
use pulp_core::{header::*, manifest::Node, project::*, storage::*};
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
            // A full stop before a small letter would not end the sentence.
            _ if i % 12 == 11 => "! ",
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

/// What is found must grow with the paragraph, and not with its square.
#[test]
fn a_very_long_paragraph_is_searched_quickly() {
    let dir = tempfile::tempdir().unwrap();
    let mut project = Project::create(FsStorage::new(dir.path()), "Long").unwrap();
    let Node::Folder(folder) = project.manifest().tree[0].clone() else {
        unreachable!()
    };
    let ana = project
        .create_document(&folder.id, "Ana", DocKind::Prose)
        .unwrap();
    let id = project
        .create_document(&folder.id, "Long", DocKind::Prose)
        .unwrap();
    let mut body = String::new();
    for i in 0..40_000 {
        match i % 10 {
            0 => body.push_str(&format!("[Ana](pulp:{ana})")),
            _ => body.push_str(VOCABULARY[i * 7 % VOCABULARY.len()]),
        }
        body.push_str(if i % 12 == 11 { "! " } else { " " });
    }
    project
        .save_body(&id, &format!("{}\n", body.trim()))
        .unwrap();
    let blocks = &project.content(&id).unwrap().body.blocks;
    assert_eq!(blocks.len(), 1);
    let most = 10 * blocks[0].text.len();

    let limit = Duration::from_secs(2);
    let hits = timed("one letter in a long paragraph", limit, || {
        project.search_item("a", &id).unwrap()
    });
    assert!(hits.hits.len() > 3000);
    let size = serde_json::to_vec(&hits).unwrap().len();
    println!("  {size} bytes");
    let links = timed("links in a long paragraph", limit, || {
        project.links_to(&ana)
    });
    let marks: usize = links[0].hits.iter().map(|h| h.marks.len()).sum();
    assert_eq!(marks, 4000);
    let links_size = serde_json::to_vec(&links).unwrap().len();
    println!("  {links_size} bytes");
    assert!(size < most, "{size} bytes for one letter, over {most}");
    assert!(
        links_size < most,
        "{links_size} bytes for links, over {most}"
    );
}
