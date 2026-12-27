// SPDX-License-Identifier: MPL-2.0
use std::ops::Range;
use std::time::{Duration, Instant};

use pulp_core::id::Id;
use pulp_core::reader::{Block, BlockKind, BodyText, LinkTarget, read_body};
use serde::Deserialize;
use unicode_normalization::UnicodeNormalization;

const ID: &str = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

/// Written by `src/markdown/agreement.test.ts`.
#[derive(Deserialize)]
struct Row {
    md: String,
    blocks: Vec<Expected>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Expected {
    Protected {
        protected: String,
    },
    Text {
        text: String,
        level: Option<u8>,
        links: Vec<ExpectedLink>,
    },
}

#[derive(Deserialize)]
struct ExpectedLink {
    href: String,
    text: String,
}

fn nfc(s: &str) -> String {
    s.nfc().collect()
}

fn item() -> LinkTarget {
    LinkTarget::Item(Id::parse(ID).unwrap())
}

fn href(target: &LinkTarget) -> String {
    match target {
        LinkTarget::Item(id) => format!("pulp:{id}"),
        LinkTarget::Web(address) => address.clone(),
    }
}

fn links_of(read: &BodyText, block: usize) -> Vec<(String, String)> {
    let links = read.links.iter().filter(|l| l.block == block);
    links
        .map(|l| {
            (
                href(&l.target),
                nfc(&read.blocks[block].text[l.text.clone()]),
            )
        })
        .collect()
}

fn check_row(row: &Row) -> Result<(), String> {
    let read = read_body(&row.md);
    let (mut next, mut pos) = (0, 0);
    for expected in &row.blocks {
        match expected {
            Expected::Protected { protected } => {
                let found = row.md[pos..].find(protected.as_str());
                let start = pos + found.ok_or(format!("{protected:?} is not in the body"))?;
                pos = start + protected.len();
                let inside = |b: &&Block| (start..pos).contains(&b.source.start);
                let count = read.blocks[next..].iter().take_while(inside).count();
                if count == 0 && protected.contains(char::is_alphabetic) {
                    return Err(format!("nothing read in {protected:?}"));
                }
                next += count;
            }
            Expected::Text { text, level, links } => {
                let block = read.blocks.get(next).ok_or(format!("no {text:?}"))?;
                let kind = level.map_or(BlockKind::Paragraph, BlockKind::Heading);
                if (&block.kind, nfc(&block.text)) != (&kind, nfc(text)) {
                    return Err(format!("expected {kind:?} {text:?}, got {block:?}"));
                }
                let links: Vec<_> = links
                    .iter()
                    .map(|l| (l.href.clone(), nfc(&l.text)))
                    .collect();
                let got = links_of(&read, next);
                if got != links {
                    return Err(format!("expected {links:?}, got {got:?}"));
                }
                pos = block.source.end;
                next += 1;
            }
        }
    }
    match read.blocks.get(next) {
        Some(extra) => Err(format!("left over: {extra:?}")),
        None => Ok(()),
    }
}

#[test]
fn agrees_with_the_typescript_reader() {
    let rows: Vec<Row> = serde_json::from_str(include_str!("fixtures/agreement.json")).unwrap();
    assert!(rows.len() > 1500);
    let wrong: Vec<String> = rows
        .iter()
        .filter_map(|row| Some(format!("{:?}\n  {}", row.md, check_row(row).err()?)))
        .collect();
    let first = wrong.iter().take(8).cloned().collect::<Vec<_>>().join("\n");
    assert!(
        wrong.is_empty(),
        "{} of {} rows:\n{first}",
        wrong.len(),
        rows.len()
    );
}

/// What must hold for any body: every range can be sliced, and the runs join up to the text.
fn check_ranges(body: &str) -> BodyText {
    let read = read_body(body);
    let mut last = 0;
    for block in &read.blocks {
        assert!(block.source.start >= last, "{body:?}");
        last = block.source.start;
        assert!(body.get(block.source.clone()).is_some(), "{body:?}");
        let mut end = 0;
        for run in &block.runs {
            assert_eq!(run.text.start, end, "{body:?}");
            end = run.text.end;
            assert!(block.text.get(run.text.clone()).is_some(), "{body:?}");
            assert!(body.get(run.source.clone()).is_some(), "{body:?}");
        }
        assert_eq!(end, block.text.len(), "{body:?}");
    }
    for link in &read.links {
        assert!(
            read.blocks[link.block]
                .text
                .get(link.text.clone())
                .is_some()
        );
    }
    read
}

#[test]
fn ranges_hold_for_every_row() {
    let rows: Vec<Row> = serde_json::from_str(include_str!("fixtures/agreement.json")).unwrap();
    for row in &rows {
        check_ranges(&row.md);
    }
}

#[test]
fn runs_point_at_their_source() {
    let body = format!("a \\*b\\* [c](pulp:{ID}) &#110;");
    let read = check_ranges(&body);
    let block = &read.blocks[0];
    assert_eq!(block.text, "a *b* c n");
    let runs: Vec<(&str, &str)> = block
        .runs
        .iter()
        .map(|r| (&block.text[r.text.clone()], &body[r.source.clone()]))
        .collect();
    assert_eq!(
        runs,
        [
            ("a ", "a "),
            ("*b", "*b"),
            ("* ", "* "),
            ("c", "c"),
            (" ", " "),
            ("n", "&#110;"),
        ]
    );
}

#[test]
fn finds_links_in_protected_text() {
    for (body, text) in [
        (format!("| a |\n|---|\n| [b](pulp:{ID}) |\n"), "b"),
        (format!("> - x\n>   - [b](pulp:{ID})\n"), "b"),
        (format!("[a][r]\n\n[r]: pulp:{ID}\n"), "a"),
        (format!("- [a] b\n\n[a]: pulp:{ID}\n"), "a"),
        (format!("- [x], b\n\n[x]: pulp:{ID}\n"), "x"),
        (format!("[H~2~O]\n\n[H~2~O]: pulp:{ID}\n"), "H2O"),
    ] {
        let read = check_ranges(&body);
        assert_eq!(read.links.len(), 1, "{body}");
        let link = &read.links[0];
        assert_eq!(link.target, item(), "{body}");
        assert_eq!(&read.blocks[link.block].text[link.text.clone()], text);
    }
}

#[test]
fn ignores_other_addresses() {
    for address in [
        "file:///x",
        "javascript:x",
        "/wiki/x",
        "pulp:123",
        "https://",
        "PULP:01ARZ3NDEKTSV4RRFFQ69G5FAV",
        "pulp:01arz3ndektsv4rrffq69g5fav",
        "pulp:81ARZ3NDEKTSV4RRFFQ69G5FAV",
        "pulp:01ARZ3NDEKTSV4RRFFQ69G5FAI",
    ] {
        let read = check_ranges(&format!("see [the map]({address}) now"));
        assert_eq!(read.links, [], "{address}");
        assert_eq!(read.blocks[0].text, "see the map now", "{address}");
    }
}

#[test]
fn web_addresses_are_read_in_their_saved_form() {
    for (written, address) in [
        ("HTTPS://e.org/Olá", "HTTPS://e.org/Olá"),
        ("mailto:a@e.org", "mailto:a@e.org"),
        ("<https://e.org/a b>", "https://e.org/a%20b"),
        ("https://e.org/a\"b\\\\c", "https://e.org/a%22b%5Cc"),
        (
            "<https://e.org/\u{85}\u{FEFF}é>",
            "https://e.org/%C2%85%EF%BB%BFé",
        ),
        ("https://e.org/x\\)y?a\\&copy;", "https://e.org/x)y?a&copy;"),
    ] {
        let read = check_ranges(&format!("[a]({written})"));
        assert_eq!(read.links.len(), 1, "{written}");
        assert_eq!(read.links[0].target, LinkTarget::Web(address.into()));
    }
    let tilde = check_ranges("<https://e.org/~ana>");
    let address = "https://e.org/~ana";
    assert_eq!(tilde.links[0].target, LinkTarget::Web(address.into()));
    assert_eq!(tilde.blocks[0].text, address);
}

#[test]
fn definitions_code_and_html_are_searchable() {
    for (body, word) in [
        ("[r]: https://e.org/tides\n", "tides"),
        ("a\n\n> [r]: /x\n\n> [r]: /tides\n", "tides"),
        ("```\nlamp\n```\n", "lamp"),
        ("<div>lamp</div>\n", "lamp"),
    ] {
        let read = check_ranges(body);
        let found = |b: &Block| b.kind == BlockKind::Other && b.text.contains(word);
        assert!(read.blocks.iter().any(found), "{body}: {read:?}");
    }
    let read = check_ranges("[r]: /x\nText.\n");
    let texts: Vec<&str> = read.blocks.iter().map(|b| b.text.as_str()).collect();
    assert_eq!(texts, ["[r]: /x", "Text."]);
}

#[test]
fn pulp_markers_are_no_text_except_in_code() {
    for (body, text) in [
        ("| [lamp]{.underline} H~2~O |\n|---|\n", "lamp H2O"),
        ("a `</PRE>` `~b~`\n", "a </PRE> ~b~"),
        ("```\n[a]{.underline} ~b~\n```\n", "[a]{.underline} ~b~\n"),
        ("- [x] a\n", "a"),
    ] {
        assert_eq!(check_ranges(body).blocks[0].text, text);
    }
    // The box is no box outside a list item.
    let read = check_ranges("-\n\n[x] a\n");
    assert_eq!(read.blocks.last().unwrap().text, "[x] a");
}

#[test]
fn a_link_inside_a_link_ends_where_it_is_written() {
    for (body, links) in [
        (
            "[<https://x.org>](https://e.org)",
            &[
                ("https://e.org", "https://x.org"),
                ("https://x.org", "https://x.org"),
            ][..],
        ),
        (
            "[a <https://x.org> b](https://e.org)",
            &[
                ("https://e.org", "a https://x.org b"),
                ("https://x.org", "https://x.org"),
            ],
        ),
        (
            "[a <foo:bar> b](https://e.org)",
            &[("https://e.org", "a foo:bar b")],
        ),
        (
            "[a <https://x.org> b](foo:bar)",
            &[("https://x.org", "https://x.org")],
        ),
    ] {
        let read = check_ranges(body);
        let links = links.iter().map(|(h, t)| (h.to_string(), t.to_string()));
        assert_eq!(links_of(&read, 0), links.collect::<Vec<_>>(), "{body}");
    }
}

#[test]
fn autolinks_are_read_as_written() {
    for (body, text) in [
        ("<https://e.org/~a~b>", "https://e.org/~a~b"),
        ("<https://e.org/^a^b> x^2^", "https://e.org/^a^b x2"),
    ] {
        assert_eq!(check_ranges(body).blocks[0].text, text);
    }
    let named = format!("[<https://e.org> H~2~O]\n\n[<https://e.org> H~2~O]: pulp:{ID}\n");
    assert!(
        check_ranges(&named)
            .links
            .iter()
            .any(|l| l.target == item())
    );
}

#[test]
fn code_spans_point_at_the_code() {
    type Runs = &'static [(&'static str, Range<usize>)];
    let cases: [(&str, Runs); 9] = [
        ("`a`", &[("a", 1..2)]),
        ("`` ` ``", &[("`", 3..4)]),
        ("`` ` ` ``", &[("` `", 3..6)]),
        ("x `` ` `` y", &[("x ", 0..2), ("`", 5..6), (" y", 9..11)]),
        ("`  a `", &[(" a", 2..4)]),
        ("`  `", &[("  ", 1..3)]),
        // A no-break space is code, so the plain ones around it are taken off.
        ("`  \u{a0} `", &[(" \u{a0}", 2..5)]),
        ("`a\n</PRE>`", &[("a", 1..2), (" ", 2..3), ("</PRE>", 3..9)]),
        (
            "> `a\n> </PRE>`",
            &[("a", 3..4), (" ", 4..5), ("</PRE>", 7..13)],
        ),
    ];
    for (body, expected) in cases {
        let read = check_ranges(body);
        let block = &read.blocks[0];
        let runs = block.runs.iter();
        let runs: Vec<_> = runs
            .map(|r| (&block.text[r.text.clone()], r.source.clone()))
            .collect();
        assert_eq!(runs, expected, "{body:?}");
    }
}

#[test]
fn accents_join_the_letter_before_them_but_not_across_a_link() {
    let body = "e&#769; **e**&#769; [e](https://e.org)&#769;";
    let read = check_ranges(body);
    assert_eq!(read.blocks[0].text, "é é e\u{301}");
    assert_eq!(&body[read.blocks[0].runs[0].source.clone()], "e&#769;");
    assert_eq!(&read.blocks[0].text[read.links[0].text.clone()], "e");
}

#[test]
fn odd_text_never_panics() {
    let pieces = [
        "",
        " ",
        "\n",
        "\t",
        "\u{A0}",
        "\0",
        "\r",
        "[",
        "]",
        "](",
        "](https://e.org)",
        "{.underline}",
        "]{.smallcaps}",
        "[a]: /x",
        "~",
        "^",
        "\\",
        "`",
        "|",
        "- ",
        "> ",
        "- [x] ",
        "&nbsp;",
        "&#769;",
        "😀",
        "👩‍👩‍👧",
        "e\u{301}",
        "\u{301}",
        "<b",
        "```",
        "![",
        "<https://x.org>",
        "<foo:bar>",
        "[a <https://x.org/~b~> ",
        "`` ` ``",
    ];
    for a in pieces {
        for b in pieces {
            for c in pieces {
                check_ranges(&format!("{a}{b}{c}"));
                check_ranges(&format!("{a}\n{b}\n\n{c}{a}"));
            }
        }
    }
    assert_eq!(read_body("").blocks, []);
    assert_eq!(read_body(" \n\t\n").blocks, []);
}

#[test]
fn long_runs_take_no_quadratic_time() {
    let n = 10_000;
    let nested = "[".repeat(n) + "a" + &"]{.underline}".repeat(n);
    let spans = "[b]{.underline}".repeat(n) + "\n\n[b]: /x";
    let started = Instant::now();
    for body in [
        "[".repeat(n),
        "]".repeat(n),
        "[".repeat(10 * n),
        "\\".repeat(10 * n),
        "~a".repeat(10 * n),
        "[a](".repeat(n),
        "&#769;".repeat(n),
        "[x]: /u\n\n".repeat(n),
        spans,
    ] {
        check_ranges(&body);
    }
    assert_eq!(check_ranges(&nested).blocks[0].text, "a");
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "{:?}",
        started.elapsed()
    );
}
