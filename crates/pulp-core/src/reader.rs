// SPDX-License-Identifier: MPL-2.0
//! Reads a Pulp Markdown body as plain text, headings and links, for search and "Links here".
//! It never writes: src/markdown is the only writer. tests/reader.rs checks that both read the same in
//! what Pulp can edit.
//!
//! shortcut: beside a link definition in a quote or list item, the blocks may differ, because
//! pulldown-cmark lets the next line continue the definition's paragraph. `> [x]: /u\nE\n> F` is the
//! paragraphs `E` and `F` in the editor and one here, `E F`. No words or links are lost. Upgrade when
//! something needs the exact blocks there: it takes another block parser.

use std::borrow::Cow;
use std::iter::once;
use std::mem::take;
use std::ops::Range;

use pulldown_cmark::{Event, LinkType, Options, Parser, Tag, TagEnd};
use unicode_normalization::char::canonical_combining_class;
use unicode_normalization::{IsNormalized, UnicodeNormalization, is_nfc_quick};

use crate::id::Id;
use crate::text::nfc;

#[derive(Debug, Clone, PartialEq)]
pub enum BlockKind {
    Paragraph,
    Heading(u8),
    /// Code, HTML, a table cell or link definitions.
    Other,
}

/// A piece of a block's text and where it stands in the body, both as byte ranges.
///
/// To write to the body: a run whose text differs from its source, such as `©` for `&copy;`, can only be
/// replaced whole or not at all. A run may also be protected text although its block is a `Paragraph`:
/// code spans are.
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    pub text: Range<usize>,
    pub source: Range<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    pub kind: BlockKind,
    pub text: String,
    /// In order, and together the whole text.
    pub runs: Vec<Run>,
    pub source: Range<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum LinkTarget {
    Item(Id),
    Web(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct LinkRef {
    pub target: LinkTarget,
    /// Index into `BodyText::blocks`.
    pub block: usize,
    /// Byte range in the block's text.
    pub text: Range<usize>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BodyText {
    /// In source order.
    pub blocks: Vec<Block>,
    pub links: Vec<LinkRef>,
}

// Not ENABLE_SUBSCRIPT or ENABLE_SUPERSCRIPT: pulldown-cmark does not read them inside words.
// Not ENABLE_TASKLISTS: with it, an empty `- [ ]` ends its item, and the next line is no part of it.
const OPTIONS: Options = Options::ENABLE_STRIKETHROUGH.union(Options::ENABLE_TABLES);

/// What follows the closing bracket of underlined and small-caps text.
const SPAN_SUFFIXES: [&str; 2] = ["{.underline}", "{.smallcaps}"];

/// Reads a body as `parse_markdown_item` returns it: LF line endings and NFC.
pub fn read_body(body: &str) -> BodyText {
    let mut parsed = Cow::Borrowed(body);
    lower_closing_tags(&mut parsed);
    hide_other_marks(&mut parsed);
    let mut reader = Reader {
        body,
        parsed: &parsed,
        done: Vec::new(),
        open: None,
        seen: Vec::new(),
        item_starts: false,
        verbatim: false,
        open_links: Vec::new(),
        last_end: 0,
    };
    for (event, range) in Parser::new_ext(reader.parsed, OPTIONS).into_offset_iter() {
        reader.event(event, range);
    }
    reader.close();
    reader.add_definitions();
    reader.done.sort_by_key(|(block, _)| block.source.start);

    let mut out = BodyText {
        blocks: Vec::new(),
        links: Vec::new(),
    };
    for (block, links) in reader.done {
        let at = out.blocks.len();
        out.links
            .extend(links.into_iter().map(|(target, text)| LinkRef {
                target,
                block: at,
                text,
            }));
        out.blocks.push(block);
    }
    out
}

/// pulldown-cmark does not see that `</PRE>` ends a `<PRE>` block, and would take the rest of the body
/// for HTML.
fn lower_closing_tags(parsed: &mut Cow<str>) {
    let found: Vec<Range<usize>> = parsed
        .match_indices("</")
        .filter_map(|(at, _)| {
            let rest = &parsed.as_bytes()[at..];
            let tags = ["</pre>", "</style>", "</script>", "</textarea>"];
            let tag = tags.iter().find(|tag| {
                let written = rest.get(..tag.len());
                written.is_some_and(|w| w.eq_ignore_ascii_case(tag.as_bytes()))
            })?;
            (!rest.starts_with(tag.as_bytes())).then_some(at..at + tag.len())
        })
        .collect();
    for range in found {
        parsed.to_mut()[range].make_ascii_lowercase();
    }
}

/// Puts other punctuation in place of what pulldown-cmark would read as something else than Pulp does:
///
/// - Beside a definition of `b`, the `[b]` of `[b]{.underline}` is a link in CommonMark, and then
///   `[a [b]{.underline}](…)` is none. Pulp reads underlined text there.
/// - Beside a definition of `x`, the box of `- [x] a` is a link.
/// - One `~` is a strikethrough mark, and may pair with a `~` far away.
fn hide_other_marks(parsed: &mut Cow<str>) {
    let mut hidden: Vec<(usize, &str)> = Vec::new();
    // Without strikethrough, every `~` outside code and addresses is in a text event.
    let options = OPTIONS.difference(Options::ENABLE_STRIKETHROUGH);
    let mut item_starts = false;
    // Up to where text is also the address of a link, or the name of its definition.
    let mut address_end = 0;
    for (event, range) in Parser::new_ext(parsed, options).into_offset_iter() {
        let at_item_start = item_starts;
        item_starts = match event {
            Event::Start(Tag::Item) => true,
            Event::Start(Tag::Paragraph) => item_starts,
            _ => false,
        };
        match event {
            Event::Start(Tag::Link {
                link_type: LinkType::Shortcut,
                ..
            }) if starts_with_suffix(parsed, range.end)
                || at_item_start && starts_with_box(&parsed[range.start..]) =>
            {
                hidden.extend([(range.start, "{"), (range.end - 1, "}")]);
            }
            Event::Start(Tag::Link {
                link_type:
                    LinkType::Autolink | LinkType::Email | LinkType::Shortcut | LinkType::Collapsed,
                ..
            }) => address_end = address_end.max(range.end),
            Event::Text(text)
                if range.start >= address_end && parsed.get(range.clone()) == Some(&*text) =>
            {
                hidden.extend(lone_tildes(parsed, range).map(|at| (at, "^")));
            }
            _ => {}
        }
    }
    for (at, mark) in hidden {
        parsed.to_mut().replace_range(at..at + 1, mark);
    }
}

/// Where a `~` stands in `range` that is not part of a longer run.
fn lone_tildes(body: &str, range: Range<usize>) -> impl Iterator<Item = usize> {
    let bytes = body.as_bytes();
    // An escaped `~` before it does not make a run.
    let first = range.start + usize::from(range.start > 0 && bytes[range.start - 1] == b'\\');
    let tilde = move |at: usize| (first..range.end).contains(&at) && bytes[at] == b'~';
    (first..range.end).filter(move |&at| tilde(at) && !tilde(at + 1) && !(at > 0 && tilde(at - 1)))
}

fn starts_with_suffix(body: &str, at: usize) -> bool {
    let rest = &body.as_bytes()[at..];
    SPAN_SUFFIXES.iter().any(|s| rest.starts_with(s.as_bytes()))
}

/// One character of a block's text.
struct Char {
    c: char,
    source: Range<usize>,
    /// Written as itself, outside code and HTML, so that it may be one of Pulp's own markers.
    plain: bool,
    dropped: bool,
}

/// A block being read.
struct Open {
    kind: BlockKind,
    /// Whether it is the first block of a list item, and so may start with a box to tick.
    starts_item: bool,
    source: Range<usize>,
    chars: Vec<Char>,
    /// Each link's target and its range in `chars`.
    links: Vec<(LinkTarget, Range<usize>)>,
}

type Finished = (Block, Vec<(LinkTarget, Range<usize>)>);

struct Reader<'a> {
    body: &'a str,
    /// What pulldown-cmark reads: `body`, with some characters replaced by others of the same length.
    parsed: &'a str,
    done: Vec<Finished>,
    open: Option<Open>,
    /// Source that a block covers, and an empty range where a quote or list item starts.
    seen: Vec<Range<usize>>,
    /// Whether the next block is the first of a list item.
    item_starts: bool,
    /// Whether text is read as written, with none of Pulp's markers: in a code block or an autolink.
    verbatim: bool,
    /// The links being read, outermost first: their index in the block's `links`, or `None` for an
    /// address Pulp makes no link of. An autolink may stand inside another link.
    open_links: Vec<Option<usize>>,
    /// Where the last text ended in the source.
    last_end: usize,
}

impl Reader<'_> {
    fn event(&mut self, event: Event, range: Range<usize>) {
        match event {
            Event::Start(Tag::Paragraph) => self.start(BlockKind::Paragraph, range),
            Event::Start(Tag::Heading { level, .. }) => {
                self.start(BlockKind::Heading(level as u8), range)
            }
            Event::Start(tag @ (Tag::CodeBlock(_) | Tag::HtmlBlock | Tag::TableCell)) => {
                self.start(BlockKind::Other, range);
                self.verbatim = matches!(tag, Tag::CodeBlock(_));
            }
            Event::Start(tag @ (Tag::Item | Tag::BlockQuote(_))) => {
                self.close();
                self.item_starts = tag == Tag::Item;
                self.seen.push(range.start..range.start);
            }
            Event::Start(Tag::Table(_)) | Event::Rule => {
                self.close();
                self.seen.push(range);
            }
            Event::Start(Tag::List(_) | Tag::TableHead | Tag::TableRow)
            | Event::End(
                TagEnd::Paragraph
                | TagEnd::Heading(_)
                | TagEnd::CodeBlock
                | TagEnd::HtmlBlock
                | TagEnd::TableCell
                | TagEnd::Item,
            ) => {
                self.close();
                self.verbatim = false;
                self.item_starts = false;
            }
            Event::Start(Tag::Link {
                link_type,
                dest_url,
                ..
            }) => {
                let block = self.inline(&range);
                let at = block.chars.len();
                let index = link_target(&dest_url).map(|target| {
                    block.links.push((target, at..at));
                    block.links.len() - 1
                });
                self.open_links.push(index);
                self.verbatim = matches!(link_type, LinkType::Autolink | LinkType::Email);
            }
            Event::End(TagEnd::Link) => {
                self.verbatim = false;
                if let Some(index) = self.open_links.pop().flatten()
                    && let Some(block) = &mut self.open
                    && let Some((_, text)) = block.links.get_mut(index)
                {
                    text.end = block.chars.len();
                }
            }
            Event::Text(text) => self.text(&text, range, !self.verbatim),
            Event::Code(code) => self.code(&code, range),
            Event::Html(html) | Event::InlineHtml(html) => self.text(&html, range, false),
            Event::SoftBreak => self.line_break(' ', range),
            Event::HardBreak => self.line_break('\n', range),
            // The start of formatting: the block has begun.
            Event::Start(_) => {
                self.inline(&range);
            }
            // The options turn on no other kind of event that holds text.
            _ => {}
        }
    }

    fn start(&mut self, kind: BlockKind, source: Range<usize>) {
        self.close();
        self.open = Some(Open {
            kind,
            starts_item: take(&mut self.item_starts),
            source,
            chars: Vec::new(),
            links: Vec::new(),
        });
    }

    /// The block that inline content at `range` belongs to. A tight list item has no paragraph
    /// event, so its first inline content starts its block.
    fn inline(&mut self, range: &Range<usize>) -> &mut Open {
        let block = self.open.get_or_insert_with(|| Open {
            kind: BlockKind::Paragraph,
            starts_item: take(&mut self.item_starts),
            source: range.clone(),
            chars: Vec::new(),
            links: Vec::new(),
        });
        block.source.end = block.source.end.max(range.end);
        block
    }

    fn text(&mut self, text: &str, range: Range<usize>, plain: bool) {
        // After a backslash that is not text itself, the first character is escaped.
        let escaped = self.last_end != range.start
            && self.body.as_bytes()[..range.start].last() == Some(&b'\\');
        self.last_end = range.end;
        let (body, same) = (self.body, self.parsed.get(range.clone()) == Some(text));
        let block = self.inline(&range);
        if same && let Some(written) = body.get(range.clone()) {
            block
                .chars
                .extend(written.char_indices().map(|(at, c)| Char {
                    c,
                    source: range.start + at..range.start + at + c.len_utf8(),
                    plain: plain && !(at == 0 && escaped),
                    dropped: false,
                }));
        } else {
            // A character reference: all it stands for comes from all of it.
            block.chars.extend(text.chars().map(|c| Char {
                c,
                source: range.clone(),
                plain: false,
                dropped: false,
            }));
        }
    }

    /// The code in a code span. What the source has and `code` does not is passed over: the backticks, a
    /// space beside them, and the marks of a quote after a line break.
    fn code(&mut self, code: &str, range: Range<usize>) {
        self.last_end = range.end;
        let (body, parsed) = (self.body, self.parsed);
        let written = parsed.get(range.clone()).unwrap_or("");
        let ticks = written.len() - written.trim_start_matches('`').len();
        let mut at = range.start + ticks;
        let inside = written.get(ticks..written.len() - ticks).unwrap_or("");
        let is_space = |c: char| c == ' ' || c == '\n';
        if inside.starts_with(is_space)
            && inside.ends_with(is_space)
            && !inside.chars().all(is_space)
        {
            at += 1;
        }
        let block = self.inline(&range);
        for c in code.chars() {
            let rest = parsed.get(at..range.end).unwrap_or("");
            // A line break is a space in `code`.
            let found = rest.find(|w| w == c || w == '\n' && c == ' ');
            let (c, source) = match found.and_then(|skipped| {
                let start = at + skipped;
                Some((body.get(start..)?.chars().next()?, start))
            }) {
                Some((original, start)) => {
                    let c = if c == ' ' { c } else { original };
                    (c, start..start + c.len_utf8())
                }
                None => (c, range.clone()),
            };
            at = source.end;
            block.chars.push(Char {
                c,
                source,
                plain: false,
                dropped: false,
            });
        }
    }

    fn line_break(&mut self, c: char, range: Range<usize>) {
        self.inline(&range).chars.push(Char {
            c,
            source: range,
            plain: true,
            dropped: false,
        });
    }

    fn close(&mut self) {
        if let Some(block) = self.open.take() {
            self.seen.push(block.source.clone());
            self.done.push(finish(block, self.body));
        }
    }

    /// Link definitions give no event, and `reference_definitions()` leaves out repeated ones, so
    /// they are found as the lines that nothing else covers.
    fn add_definitions(&mut self) {
        self.seen.push(self.body.len()..self.body.len());
        self.seen.sort_by_key(|range| range.start);
        let mut from = 0;
        for i in 0..self.seen.len() {
            let Range { start, end } = self.seen[i].clone();
            // Blank lines stand between two pieces, not inside one.
            let (mut piece, mut at) = (from, from);
            for line in self
                .body
                .get(from..start)
                .unwrap_or("")
                .split_inclusive('\n')
            {
                if line.trim().is_empty() {
                    self.add_definition(piece..at);
                    piece = at + line.len();
                }
                at += line.len();
            }
            self.add_definition(piece..at);
            from = from.max(end);
        }
    }

    fn add_definition(&mut self, range: Range<usize>) {
        let piece = self.body.get(range.clone()).unwrap_or("");
        // What stands before the bracket marks a quote or a list item.
        let Some(open) = piece.find('[').filter(|_| piece.contains("]:")) else {
            return;
        };
        let text = piece[open..].trim_end().to_string();
        let start = range.start + open;
        let source = start..start + text.len();
        let block = Block {
            kind: BlockKind::Other,
            runs: vec![Run {
                text: 0..text.len(),
                source: source.clone(),
            }],
            text,
            source,
        };
        self.done.push((block, Vec::new()));
    }
}

/// Takes out Pulp's own markers and puts the text together.
fn finish(mut block: Open, body: &str) -> Finished {
    if block.starts_item && block.kind == BlockKind::Paragraph {
        drop_box(&mut block.chars);
    }
    // How Pulp writes an empty paragraph.
    let mut kept = block.chars.iter_mut().filter(|char| !char.dropped);
    if let (Some(only), None) = (kept.next(), kept.next())
        && body.get(only.source.clone()) == Some("&nbsp;")
    {
        only.dropped = true;
    }
    let chars = &mut block.chars;
    drop_spans(chars);
    drop_pairs(chars, '~');
    drop_pairs(chars, '^');

    let mut is_edge = vec![false; chars.len() + 1];
    for (_, text) in &block.links {
        is_edge[text.start] = true;
        is_edge[text.end] = true;
    }
    // Where each edge of a link falls in the text.
    let mut edges = vec![0; chars.len() + 1];
    // Characters that may become one in NFC, such as a letter and the accent after a dropped marker.
    let mut group: Vec<&Char> = Vec::new();
    let mut out = Writer {
        body,
        text: String::new(),
        runs: Vec::new(),
        exact: false,
    };
    for (i, char) in chars.iter().enumerate() {
        if is_edge[i] || !char.dropped && stands_alone(char.c) {
            out.write_group(&mut group);
        }
        edges[i] = out.text.len();
        if !char.dropped {
            group.push(char);
        }
    }
    out.write_group(&mut group);
    edges[chars.len()] = out.text.len();

    let links = block.links.into_iter();
    let links = links.map(|(target, text)| (target, edges[text.start]..edges[text.end]));
    let done = Block {
        kind: block.kind,
        text: out.text,
        runs: out.runs,
        source: block.source,
    };
    (done, links.collect())
}

/// Whether `c` never joins the character before it in NFC, nor changes by itself.
fn stands_alone(c: char) -> bool {
    c.is_ascii() || canonical_combining_class(c) == 0 && is_nfc_quick(once(c)) == IsNormalized::Yes
}

/// Puts a block's text and runs together.
struct Writer<'a> {
    body: &'a str,
    text: String,
    runs: Vec<Run>,
    /// Whether the last run is written in the source as it is in the text.
    exact: bool,
}

impl Writer<'_> {
    fn write_group(&mut self, group: &mut Vec<&Char>) {
        let chars = || group.iter().map(|char| char.c);
        if chars().all(stands_alone) || chars().eq(chars().nfc()) {
            for char in group.iter() {
                self.write(char.c.encode_utf8(&mut [0; 4]), char.source.clone());
            }
        } else {
            let source = group[0].source.start..group[group.len() - 1].source.end;
            self.write(&chars().nfc().collect::<String>(), source);
        }
        group.clear();
    }

    /// Adds text, to the last run if the two stand together in the source as they do here.
    fn write(&mut self, text: &str, source: Range<usize>) {
        let start = self.text.len();
        self.text.push_str(text);
        let end = self.text.len();
        let exact = self.body.get(source.clone()) == Some(text);
        if let Some(last) = self.runs.last_mut()
            && (last.source == source || self.exact && exact && last.source.end == source.start)
        {
            last.text.end = end;
            last.source.end = source.end;
            return;
        }
        self.exact = exact;
        self.runs.push(Run {
            text: start..end,
            source,
        });
    }
}

/// Whether `text` starts with the `[ ] ` or `[x] ` of a checklist item.
fn starts_with_box(text: &str) -> bool {
    let after = ["[ ]", "[x]", "[X]"]
        .iter()
        .find_map(|b| text.strip_prefix(b));
    after.is_some_and(|rest| rest.chars().next().is_none_or(is_js_space))
}

fn drop_box(chars: &mut [Char]) {
    let written: String = chars.iter().take(4).map(|char| char.c).collect();
    if starts_with_box(&written) && chars[0].plain {
        for char in chars.iter_mut().take(4) {
            char.dropped = true;
        }
    }
}

/// Drops the brackets and suffix of `[x]{.underline}` and `[x]{.smallcaps}`.
fn drop_spans(chars: &mut [Char]) {
    let is = |char: Option<&Char>, c: char| char.is_some_and(|char| char.plain && char.c == c);
    let mut open = Vec::new();
    for i in 0..chars.len() {
        if is(chars.get(i), '[') {
            open.push(i);
        } else if is(chars.get(i), ']')
            && let Some(start) = open.pop()
            && let Some(suffix) = SPAN_SUFFIXES.iter().find(|suffix| {
                let mut suffix = suffix.chars().zip(i + 1..);
                suffix.all(|(c, at)| is(chars.get(at), c))
            })
        {
            chars[start].dropped = true;
            for char in &mut chars[i..=i + suffix.len()] {
                char.dropped = true;
            }
        }
    }
}

/// Drops the markers of subscript (`~`) or superscript (`^`), which never hold white space.
fn drop_pairs(chars: &mut [Char], marker: char) {
    let mut open: Option<usize> = None;
    for i in 0..chars.len() {
        if chars[i].dropped || !chars[i].plain {
            continue;
        }
        if is_js_space(chars[i].c) {
            open = None;
        } else if chars[i].c == marker {
            match open.take() {
                Some(start) => {
                    chars[start].dropped = true;
                    chars[i].dropped = true;
                }
                None => open = Some(i),
            }
        }
    }
}

/// `\s` in JavaScript, which src/markdown uses.
fn is_js_space(c: char) -> bool {
    c == '\u{FEFF}' || c.is_whitespace() && c != '\u{85}'
}

/// What an address links to, or `None` if Pulp makes no link of it: `cleanHref` and `itemIdOf` in
/// src/markdown/href.ts.
fn link_target(raw: &str) -> Option<LinkTarget> {
    let mut clean = String::new();
    for c in nfc(raw.trim_matches(is_js_space)).chars() {
        if is_js_space(c) || c.is_control() || "<>\"\\".contains(c) {
            for byte in c.encode_utf8(&mut [0; 4]).bytes() {
                clean.push_str(&format!("%{byte:02X}"));
            }
        } else {
            clean.push(c);
        }
    }
    let clean = nfc(&clean);
    if let Some(id) = clean.strip_prefix("pulp:") {
        // `Id::parse` also reads small letters and look-alikes, which are not the saved form.
        return Id::parse(id)
            .ok()
            .filter(|parsed| parsed.as_str() == id)
            .map(LinkTarget::Item);
    }
    let web = ["https://", "http://", "mailto:"].iter().any(|scheme| {
        clean.len() > scheme.len()
            && clean.as_bytes()[..scheme.len()].eq_ignore_ascii_case(scheme.as_bytes())
    });
    web.then_some(LinkTarget::Web(clean))
}
