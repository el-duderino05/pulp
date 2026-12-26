// SPDX-License-Identifier: MPL-2.0
//! Finds words and links in what `Project::content` holds. Every position it gives is in UTF-16 units,
//! because JavaScript uses them.

use std::cmp::Reverse;
use std::collections::HashMap;
use std::ops::Range;

use indexmap::IndexSet;
use serde::Serialize;
use unicode_normalization::char::decompose_canonical;
use unicode_segmentation::UnicodeSegmentation;

use crate::content::IndexedItem;
use crate::id::Id;
use crate::profile::ProfileField;
use crate::project::Project;
use crate::reader::{Block, BlockKind, BodyText, LinkTarget};
use crate::storage::Storage;
use crate::text::nfc;

/// A range in a block of the item's body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// Index into `ItemHits::blocks`, which holds the block's text.
    pub block: usize,
    /// Which one it is, from 0, of the item's blocks with exactly this text.
    pub nth: usize,
    pub start: usize,
    pub end: usize,
}

/// In the order that equally good hits are shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HitKind {
    /// A profile's name or field.
    Detail,
    Heading,
    Body,
}

/// A sentence, a heading or a detail with what was looked for in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub kind: HitKind,
    pub text: String,
    /// Ranges in `text`, in order and never overlapping.
    pub marks: Vec<(usize, usize)>,
    /// Where the first mark stands in the body. `None` for a detail.
    pub place: Option<Place>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemHits {
    pub id: Id,
    pub title_marks: Vec<(usize, usize)>,
    /// How many there are, also when `hits` holds only the best.
    pub hit_count: usize,
    pub hits: Vec<Hit>,
    /// The text of each block that `hits` stand in, once: a long paragraph can have thousands.
    pub blocks: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    pub text: String,
    /// As `Place::nth`.
    pub nth: usize,
}

/// What can be typed to reach an item, besides its title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: Id,
    pub names: Vec<String>,
    pub headings: Vec<Heading>,
}

/// An item's text as `search` compares it, made once.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Folded {
    title: String,
    /// Names and fields as shown, and folded.
    details: Vec<(String, String)>,
    /// One for each block of the body, as the next.
    blocks: Vec<String>,
    /// `Place::nth` of each block.
    nth: Vec<usize>,
}

impl Folded {
    pub(crate) fn new(
        title: &str,
        names: &[String],
        fields: &[ProfileField],
        body: &BodyText,
    ) -> Folded {
        let mut details: Vec<(String, String)> = Vec::new();
        for name in names {
            let folded = fold(name);
            // `Ana` finds `Ana Reis` already.
            if !details.iter().any(|(_, longer)| longer.contains(&folded)) {
                details.push((name.clone(), folded));
            }
        }
        for field in fields.iter().filter(|f| !f.value.trim().is_empty()) {
            let text = match field.label.trim() {
                "" => field.value.clone(),
                label => format!("{label}: {}", field.value),
            };
            let folded = fold(&text);
            details.push((text, folded));
        }
        let mut seen: HashMap<&str, usize> = HashMap::new();
        let nth = body.blocks.iter().map(|block| {
            let count = seen.entry(&block.text).or_default();
            *count += 1;
            *count - 1
        });
        Folded {
            title: fold(title),
            details,
            nth: nth.collect(),
            blocks: body.blocks.iter().map(|b| fold(&b.text)).collect(),
        }
    }
}

/// Adds `c` to `out` without case or accents. A run of white space becomes one space.
fn fold_char(c: char, out: &mut String) {
    if c.is_whitespace() {
        if !out.ends_with(' ') {
            out.push(' ');
        }
    } else if c.is_ascii() {
        out.push(c.to_ascii_lowercase());
    } else {
        decompose_canonical(c, |part| {
            if !matches!(part, '\u{300}'..='\u{36F}') {
                out.extend(part.to_lowercase().map(|c| match c {
                    'ς' => 'σ',
                    '‘' | '’' | '‚' | '‛' => '\'',
                    '“' | '”' | '„' | '‟' => '"',
                    c => c,
                }));
            }
        });
    }
}

fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    text.chars().for_each(|c| fold_char(c, &mut out));
    out
}

/// The folded words and quoted phrases of a query. An unclosed quote runs to the end.
fn terms(query: &str) -> IndexSet<String> {
    let mut out = IndexSet::new();
    let mut add = |part: &str| {
        let term = fold(part).trim().to_string();
        if !term.is_empty() {
            out.insert(term);
        }
    };
    let query = nfc(query);
    for (i, part) in query.split(['"', '“', '”', '„', '‟']).enumerate() {
        if i % 2 == 1 {
            add(part);
        } else {
            part.split_whitespace().for_each(&mut add);
        }
    }
    out
}

fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// Something found in a text, in UTF-16 units. `term` tells the query's words apart.
struct Span {
    units: Range<usize>,
    term: usize,
}

/// Every place where `text` has one of the terms, in order, widened to whole characters with their accents.
fn spans(text: &str, folded: &str, terms: &IndexSet<String>) -> Vec<Span> {
    let mut found: Vec<(Range<usize>, usize)> = Vec::new();
    for (term, word) in terms.iter().enumerate() {
        let places = folded.match_indices(word.as_str());
        found.extend(places.map(|(at, _)| (at..at + word.len(), term)));
    }
    if found.is_empty() {
        return Vec::new();
    }
    // Where each character begins, folded and in UTF-16. Those that fold to nothing have no entry, and so
    // belong to the one before.
    let mut starts: Vec<(usize, usize)> = Vec::new();
    let (mut refolded, mut unit) = (String::with_capacity(folded.len()), 0);
    for c in text.chars() {
        let at = refolded.len();
        fold_char(c, &mut refolded);
        if refolded.len() > at {
            starts.push((at, unit));
        }
        unit += c.len_utf16();
    }
    starts.push((refolded.len(), unit));
    let mut out: Vec<Span> = found
        .into_iter()
        .map(|(range, term)| {
            let first = starts.partition_point(|(at, _)| *at <= range.start) - 1;
            let after = starts.partition_point(|(at, _)| *at < range.end);
            Span {
                units: starts[first].1..starts[after].1,
                term,
            }
        })
        .collect();
    out.sort_by_key(|s| (s.units.start, s.units.end));
    out
}

/// A piece of a text, as bytes and as UTF-16 units.
#[derive(Default)]
struct Piece {
    bytes: Range<usize>,
    units: Range<usize>,
}

/// The sentences of `text`, which together are the whole of it. Those that a span crosses stay joined.
/// `spans` are in order.
fn sentences(text: &str, spans: &[Span]) -> Vec<Piece> {
    let mut out: Vec<Piece> = Vec::new();
    let (mut byte, mut unit) = (0, 0);
    let mut spans = spans.iter().peekable();
    let mut reach = 0;
    for sentence in text.split_sentence_bounds() {
        while let Some(span) = spans.next_if(|s| s.units.start < unit) {
            reach = reach.max(span.units.end);
        }
        let (byte_end, unit_end) = (byte + sentence.len(), unit + utf16_len(sentence));
        match out.last_mut() {
            Some(last) if reach > unit || ends_in_title(&text[last.bytes.clone()]) => {
                last.bytes.end = byte_end;
                last.units.end = unit_end;
            }
            _ => out.push(Piece {
                bytes: byte..byte_end,
                units: unit..unit_end,
            }),
        }
        (byte, unit) = (byte_end, unit_end);
    }
    if out.is_empty() {
        out.push(Piece::default());
    }
    out
}

/// True for `Then Mr. `, whose full stop ends no sentence.
fn ends_in_title(text: &str) -> bool {
    const TITLES: [&str; 9] = ["Mr", "Mrs", "Ms", "Dr", "St", "Prof", "Sr", "Sra", "Dra"];
    let word = text
        .trim_end()
        .strip_suffix('.')
        .and_then(|t| t.rsplit(|c: char| !c.is_alphanumeric()).next());
    word.is_some_and(|w| TITLES.contains(&w))
}

/// A hit before its texts are copied: a one-letter search finds tens of thousands and shows few.
struct Found {
    kind: HitKind,
    /// Index into the blocks, or into the details.
    at: usize,
    /// How many of the query's words it has.
    words: usize,
    /// The bytes of the block or detail to show.
    shown: Range<usize>,
    /// Ranges in what is shown.
    marks: Vec<(usize, usize)>,
    /// The first mark's range in the whole block.
    first: Range<usize>,
}

/// The ranges of spans in order, with those that overlap made one.
fn joined(spans: &[Span]) -> Vec<Range<usize>> {
    let mut out: Vec<Range<usize>> = Vec::new();
    for span in spans {
        match out.last_mut() {
            Some(m) if span.units.start < m.end => m.end = m.end.max(span.units.end),
            _ => out.push(span.units.clone()),
        }
    }
    out
}

/// Puts the spans in `text` together by sentence, or all in one for a heading or detail.
fn group(text: &str, kind: HitKind, at: usize, spans: &[Span], out: &mut Vec<Found>) {
    if spans.is_empty() {
        return;
    }
    let pieces = match kind {
        HitKind::Body => sentences(text, spans),
        HitKind::Detail | HitKind::Heading => vec![Piece {
            bytes: 0..text.len(),
            units: 0..utf16_len(text),
        }],
    };
    let last = pieces.len() - 1;
    let mut rest = spans;
    for (i, piece) in pieces.into_iter().enumerate() {
        // An empty link can stand after everything.
        let count = rest.partition_point(|s| i == last || s.units.start < piece.units.end);
        let (own, after) = rest.split_at(count);
        rest = after;
        let joined = joined(own);
        let Some(first) = joined.first().cloned() else {
            continue;
        };
        let mut words: Vec<usize> = own.iter().map(|s| s.term).collect();
        words.sort_unstable();
        words.dedup();

        let whole = &text[piece.bytes.clone()];
        let start = whole.len() - whole.trim_start().len();
        let shown = whole.trim();
        let from = piece.units.start + utf16_len(&whole[..start]);
        let to = from + utf16_len(shown);
        let marks = joined
            .iter()
            .map(|m| (m.start.clamp(from, to) - from, m.end.clamp(from, to) - from))
            .filter(|(start, end)| start < end)
            .collect();
        let start = piece.bytes.start + start;
        out.push(Found {
            kind,
            at,
            words: words.len(),
            shown: start..start + shown.len(),
            marks,
            first,
        });
    }
}

fn kind_of(block: &Block) -> HitKind {
    match block.kind {
        BlockKind::Heading(_) => HitKind::Heading,
        BlockKind::Paragraph | BlockKind::Other => HitKind::Body,
    }
}

impl IndexedItem {
    /// With the first `most` of what was found.
    fn item_hits(
        &self,
        id: Id,
        title_marks: Vec<(usize, usize)>,
        found: Vec<Found>,
        most: usize,
    ) -> ItemHits {
        let mut blocks: IndexSet<&str> = IndexSet::new();
        // Where each block's text is in `blocks`, so that it is not hashed for every hit.
        let mut listed: HashMap<usize, usize> = HashMap::new();
        let hit_count = found.len();
        let hits = found.into_iter().take(most).map(|found| {
            let (text, place) = match found.kind {
                HitKind::Detail => (&self.folded.details[found.at].0, None),
                HitKind::Heading | HitKind::Body => {
                    let text = &self.body.blocks[found.at].text;
                    let block = listed
                        .entry(found.at)
                        .or_insert_with(|| blocks.insert_full(text).0);
                    let place = Place {
                        block: *block,
                        nth: self.folded.nth[found.at],
                        start: found.first.start,
                        end: found.first.end,
                    };
                    (text, Some(place))
                }
            };
            Hit {
                kind: found.kind,
                text: text[found.shown].to_string(),
                marks: found.marks,
                place,
            }
        });
        ItemHits {
            id,
            title_marks,
            hit_count,
            hits: hits.collect(),
            blocks: blocks.into_iter().map(str::to_string).collect(),
        }
    }

    /// How many of the terms are in the title, the details, the headings and the text, or `None` when one
    /// is in none of them.
    fn rank(&self, terms: &IndexSet<String>) -> Option<[usize; 4]> {
        let folded = &self.folded;
        let blocks = |kind| {
            let kinds = self.body.blocks.iter().map(kind_of);
            let all = folded.blocks.iter().zip(kinds);
            all.filter(move |(_, k)| *k == kind).map(|(text, _)| text)
        };
        let mut rank = [0; 4];
        for term in terms {
            let has = |text: &String| text.contains(term.as_str());
            let places = [
                has(&folded.title),
                folded.details.iter().any(|(_, text)| has(text)),
                blocks(HitKind::Heading).any(has),
                blocks(HitKind::Body).any(has),
            ];
            if !places.contains(&true) {
                return None;
            }
            for (count, there) in rank.iter_mut().zip(places) {
                *count += usize::from(there);
            }
        }
        Some(rank)
    }

    /// The `most` best hits for the terms, best first.
    fn hits(&self, id: &Id, terms: &IndexSet<String>, most: usize) -> ItemHits {
        let mut found = Vec::new();
        for (at, (text, folded)) in self.folded.details.iter().enumerate() {
            let spans = spans(text, folded, terms);
            group(text, HitKind::Detail, at, &spans, &mut found);
        }
        for (at, (block, folded)) in self.body.blocks.iter().zip(&self.folded.blocks).enumerate() {
            let spans = spans(&block.text, folded, terms);
            group(&block.text, kind_of(block), at, &spans, &mut found);
        }
        found.sort_by_key(|f| (Reverse(f.words), f.kind));
        let title = spans(&self.title, &self.folded.title, terms);
        let title_marks = joined(&title).iter().map(|m| (m.start, m.end)).collect();
        self.item_hits(id.clone(), title_marks, found, most)
    }
}

impl<S: Storage> Project<S> {
    /// The items in which every word and quoted phrase of the query appears, best first, each with its best
    /// two hits.
    pub fn search(&self, query: &str) -> Vec<ItemHits> {
        let terms = terms(query);
        if terms.is_empty() {
            return Vec::new();
        }
        let mut found: Vec<_> = self
            .items_in_order()
            .filter_map(|(id, item)| Some((item.rank(&terms)?, id, item)))
            .collect();
        found.sort_by_key(|(rank, ..)| Reverse(*rank));
        let hits = found.iter().map(|(_, id, item)| item.hits(id, &terms, 2));
        hits.collect()
    }

    /// Every hit in one item, or `None` when `search` would not find it.
    pub fn search_item(&self, query: &str, id: &Id) -> Option<ItemHits> {
        let terms = terms(query);
        let item = self.content(id).filter(|_| !terms.is_empty())?;
        item.rank(&terms)?;
        Some(item.hits(id, &terms, usize::MAX))
    }

    /// The items that link to this one, in tree order, with every sentence that does.
    pub fn links_to(&self, id: &Id) -> Vec<ItemHits> {
        let items = self.items_in_order().filter_map(|(from, item)| {
            let body = &item.body;
            let mut links: Vec<_> = body
                .links
                .iter()
                .filter(|link| matches!(&link.target, LinkTarget::Item(to) if to == id))
                .collect();
            links.sort_by_key(|link| (link.block, link.text.start));
            let mut found = Vec::new();
            for links in links.chunk_by(|a, b| a.block == b.block) {
                let at = links[0].block;
                let block = &body.blocks[at];
                let (mut byte, mut unit) = (0, 0);
                let spans: Vec<Span> = links
                    .iter()
                    .map(|link| {
                        unit += utf16_len(&block.text[byte..link.text.start]);
                        byte = link.text.start;
                        Span {
                            units: unit..unit + utf16_len(&block.text[link.text.clone()]),
                            term: 0,
                        }
                    })
                    .collect();
                group(&block.text, kind_of(block), at, &spans, &mut found);
            }
            (!found.is_empty()).then(|| item.item_hits(from, Vec::new(), found, usize::MAX))
        });
        items.collect()
    }

    /// Names and headings of every item, in tree order.
    pub fn entries(&self) -> Vec<Entry> {
        let entries = self.items_in_order().map(|(id, item)| {
            let blocks = item.body.blocks.iter().enumerate();
            let headings = blocks
                .filter(|(_, b)| kind_of(b) == HitKind::Heading && !b.text.trim().is_empty())
                .map(|(at, b)| Heading {
                    text: b.text.clone(),
                    nth: item.folded.nth[at],
                });
            Entry {
                names: item.names.clone(),
                headings: headings.collect(),
                id,
            }
        });
        entries.collect()
    }

    /// Without the items whose file is missing or unreadable.
    fn items_in_order(&self) -> impl Iterator<Item = (Id, &IndexedItem)> {
        let ids = self.manifest().item_ids().into_iter();
        ids.filter_map(|id| Some((self.content(&id)?, id)))
            .map(|(item, id)| (id, item))
    }
}
