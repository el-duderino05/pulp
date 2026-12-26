# Pulp Markdown

How Pulp writes the text of a document into a Markdown file, and how it reads it back. This is the prose subset for Milestone 1a, plus checklists and links from Milestone 1b.

## 1. Scope

This defines the prose subset for Milestone 1a, plus checklists and links from Milestone 1b. Later milestones add the rest of the master design (§4.3):

- flags, footnotes, citations, maths, tables, images
- poetry line blocks, profile fields

Until then, those appear in files only as protected blocks (§8).

## 2. The file

The YAML header is defined in the M1a spec (§3.2) and handled by the core. This document defines the body, which starts on the line after the closing `---`.

## 3. How a body is read

- Reading follows CommonMark 0.31.2 plus these Pandoc extensions:
  - strikethrough `~~x~~`
  - subscript `~x~`
  - superscript `^x^`
  - bracketed spans with exactly the classes `.underline` or `.smallcaps`
- The reference implementation is markdown-it 15 with markdown-it-sub, markdown-it-sup and Pulp's span rule.
- Pulp writes bodies that CommonMark and Pandoc read the same way, with one exception: Pandoc may join two adjacent bulleted lists that Pulp keeps separate with `-` and `*`, while numbered lists (`1.` and `1)`) stay separate in Pandoc too. For files Pulp did not write, where the two disagree, Pulp follows CommonMark.

One example of each extension:

```markdown
~~struck~~ H~2~O x^2^ [underlined]{.underline} [small caps]{.smallcaps}
```

## 4. Elements

| Style or format | Editor node or mark | Canonical Markdown |
|---|---|---|
| Title, Subtitle, Heading, Subheading, Section, Subsection | `heading` levels 1–6 | `# x` … `###### x` |
| Body | `paragraph` | `x` |
| Quote | `blockquote` (paragraphs only) | `> x`, and `>` alone between paragraphs |
| Bulleted list | `bulletList` | `- x` |
| Numbered list | `orderedList` | `1. x` |
| Checklist | `taskList` of `taskItem`s | `- [ ] x`, or `- [x] x` when done |
| Bold | `bold` | `**x**` |
| Italic | `italic` | `*x*` |
| Strikethrough | `strike` | `~~x~~` |
| Underline | `underline` | `[x]{.underline}` |
| Small caps | `smallCaps` | `[x]{.smallcaps}` |
| Link to an item | `link` with `href` | `[x](pulp:<ULID>)` |
| Link to a web page or mail address | `link` with `href` | `[x](https://…)`, `[x](http://…)`, `[x](mailto:…)` |
| Subscript | `subscript` | `~x~` |
| Superscript | `superscript` | `^x^` |
| Line break | `hardBreak` | `\` at the end of the line |

Marks nest in `MARK_ORDER`, outermost first: bold, italic, strike, underline, smallCaps, link, subscript, superscript. Subscript and superscript are always innermost.

Links are the one exception to that order. Formatting that covers the whole link goes outside it, and formatting that covers only part of the link goes inside it. Formatting that starts before a link and ends partway through it is closed before the link and opened again inside. A line break ends a link, so a link over a line break is written once on each line.

```markdown
**a [b](pulp:01ARZ3NDEKTSV4RRFFQ69G5FAV) c**

[a **b** c](pulp:01ARZ3NDEKTSV4RRFFQ69G5FAV)

**a** [**b** c](pulp:01ARZ3NDEKTSV4RRFFQ69G5FAV)
```

A quote with two paragraphs:

```markdown
> First paragraph.
>
> Second paragraph.
```

Bold, italic and underline on the same words:

```markdown
***[words]{.underline}***
```

### 4.1 Link addresses

A link's address is one of these. Anything else is not a link Pulp can edit (§8).

- **An item:** `pulp:` and the item's full 26-character ID, in capitals. It points to an item, never to a folder or a heading.
- **A web page or mail address:** `https://`, `http://` or `mailto:`, in either case, with something after it.

How an address is saved:

- Spaces at its ends are removed, and it is put in Unicode NFC form.
- White space, control characters, `<`, `>`, `"` and `\` are percent-encoded (`%20` for a space). Everything else, accents included, stays as it is.
- `(` and `)` are backslash-escaped, every one of them, when they are not in matching pairs or are nested more than 32 deep.
- An `&` that would start a character reference, as in `&copy;`, is backslash-escaped.

```markdown
[a](https://pt.wikipedia.org/wiki/Olá)

[b](https://e.org/x_(y)?a=1&b=2)

[c](https://e.org/x\)y?a\&copy;)
```

## 5. Text and escaping

A literal character is written as follows.

**(a) Always escaped.** These characters are always backslash-escaped: `` \ ` * _ [ ] { } < > ~ ^ $ @ | & # ``.

```markdown
2 \* 3 \& 4 \#1
```

**(b) At the start of a line.** The start of a line means the start of a block's text, or right after a line break.

- `-`, `+`, `=` and `:` are backslash-escaped.
- If the line starts with 1–9 digits followed by `.` or `)`, that `.` or `)` is escaped.
- So that Pandoc doesn't read a list either, a line that starts like one of Pandoc's lettered or roman-numeral list markers is escaped too: the `.` or `)` after a single ASCII letter or a run of roman-numeral letters (`i v x l c d m`, either case), and the `(` of `(x)`, where x is 1–9 digits, one ASCII letter or a roman-numeral run. This applies only when a space, a tab or the end of the line follows.

```markdown
\- not a bullet

1\. not a list

a\) the first option

iv\. Introduction

\(1) First
```

**(c) Space or tab at the edge of a line.** A space or tab that is the first or last character of a line is written `&#32;` or `&#9;`.

```markdown
&#32;a paragraph that begins with a space
```

**(d) Inside subscript or superscript.** Every ASCII punctuation character is backslash-escaped, and nothing else is.

```markdown
x^a\.b^ and H~2\-3~O
```

**(e) Flanking.** If a run of `*` or `~~` delimiters would not be read as opening or closing because of the flanking rules in the CommonMark spec, §6.2, the neighbouring literal character outside the run is written as a decimal character reference (`&#110;` for `n`).

```markdown
**word,**&#110;ext
```

When one run of `*` would both close some formatting and open other formatting, the opening part is written with `_` or `__` instead, and closed the same way, because a run like `****` is read wrongly. These `_` delimiters follow CommonMark's stricter `_` rules and are repaired the same way (`_c_&#100;`).

```markdown
**a*b***_c_
```

When the character just inside the run is a space or other whitespace (formatting that is reopened or closed mid-phrase), that whitespace is written as a character reference instead.

```markdown
***foo***_&#32;bar_
```

When reopened formatting would be read as closing the other of bold and italic that is still open with the same character, it is written with the other character (`*` or `_`) instead. There are two exceptions, where the character stays: when CommonMark's rule of 3 already stops the wrong match, and when the run touches a delimiter of the other character.

```markdown
***~~a~~*~~1~~_~~-~~_**
```

**(f) An exclamation mark before a link.** A `!` right before a link is backslash-escaped, because `![` starts an image.

```markdown
Look\![Ana](pulp:01ARZ3NDEKTSV4RRFFQ69G5FAV)
```

## 6. Paragraph details

- An empty paragraph is written `&nbsp;`. A paragraph whose source is exactly `&nbsp;` reads back as empty, while a real no-break space character stays a character.
- A document that is a single empty paragraph has the body `""`.
- A line break is `\` followed by a new line.
- Headings never contain line breaks.

```markdown
First line\
second line

&nbsp;

A paragraph after an empty one.
```

## 7. Lists

- **Markers:** bullet lists use `-`, ordered lists use `N.`. In a run of adjacent lists of the same kind, every even-numbered list (the second, the fourth and so on) uses `*` or `N)` instead, so they stay separate lists.
- **Numbering** starts at the list's `start` and counts up.
- **Indentation:** an item's continuation lines and nested blocks are indented by the width of its own marker (`- ` = 2, `10. ` = 4).
- **Loose lists:** a list is loose (blank lines between items and between an item's blocks) if any item has two or more paragraphs, or a nested numbered list that doesn't start at 1. Otherwise it is tight.
- **Item content:** an item starts with a paragraph, followed by paragraphs or lists.
- **Checklists:** a checklist is a bullet list whose items start with a box.
  - **Reading:** a bullet list is a checklist only when the text of every item starts with `[ ] ` (not done) or `[x] ` (done): a lowercase `x`, one space, then at least one character. The box is not part of the item's text. The box is read before links, so a link reference named `x` elsewhere in the file doesn't change it.
  - **Not a checklist:** a list that mixes items with and without a box, `[X]`, and `- [ ]` with nothing after it are kept as written (§8). An item whose text really starts with `[ ]` is written `- \[ \]`, so it stays text.
  - **Writing:** items are written `- [ ] ` and `- [x] `. Continuation lines and nested blocks are indented 2, as in a bullet list, and the loose rule is the same. An empty item is written `- [ ] &nbsp;`.
  - **Next to bullet lists:** checklists and bullet lists count as the same kind in a run of adjacent lists, so a checklist right after a bullet list uses `*`, and the other way round.

A checklist with a nested checklist, then a bullet list:

```markdown
- [ ] Pack for the trip
  - [x] Tickets
- [x] Ask Dona Rosa

* a bullet
```

A list that starts at 3 (numbering counts up from there):

```markdown
3. three
4. four
```

An item with a paragraph, a second paragraph, then a nested list. Two paragraphs make the list loose:

```markdown
- First paragraph.

  Second paragraph.

  - nested bullet

- Next item
```

Three adjacent bullet lists; the third is a tight list with a nested list:

```markdown
- one
- two

* three

- four
  - nested
```

An ordered list that starts at 9. Item 10 has two paragraphs, so the list is loose, and item 10's second paragraph is indented 4:

```markdown
9. nine

10. ten

    More about ten.
```

## 8. Content Pulp doesn't understand

- A top-level block becomes editable only if Pulp would write it back exactly as it is in the file. Otherwise it is kept as a protected raw block, byte for byte.
- The one change Pulp makes to every file on reading, protected blocks included: line endings become `\n` and text is put in Unicode NFC form.
- Lines that belong to no block become raw blocks too. Example: link reference definitions.
- Lines that belong to no block are kept together with a block they touch (with no blank line between), as one protected block.
- Blocks that would run together if Pulp tidied the blank lines between them are kept as one protected block, blank lines and all. Example: a list ending in an empty item, two blank lines, then another list.
- Blank lines between blocks are written as exactly one.
- Example: a table, a code block, `_italic_` and a hard-wrapped paragraph each stay as written.
- **Links that stay protected:** a paragraph is kept as written when it holds
  - an address that §4.1 doesn't allow (`file:`, `javascript:`, a relative address, `pulp:` with anything but a full ID) or that is not in its saved form;
  - a link with a title, `[a](https://e.org "t")`;
  - an address in angle brackets, `[a](<https://e.org>)`, or an autolink, `<https://e.org>`;
  - a reference link, `[a][r]`;
  - a link without text, or a link inside a link.
- **A block that was never closed** (a code fence, an HTML comment, `<script>`, `<pre>`, `<style>`, `<textarea>`, `<?`, `<![CDATA[` or `<!X`) runs to the end of the file. If the writer puts anything after it, Pulp writes its closing mark on a line of its own, so what follows is not read as part of it.
  - The mark matches the opening one: the same number of the same fence characters, `-->`, `</script>` and so on.
  - With nothing after it, the block is written exactly as it was. Empty paragraphs alone are left out, so they don't count.
  - A never-closed block inside a list or quote ends with that list or quote, so it needs no mark.
- Two protected blocks that end up next to each other (for example, after the paragraph between them is deleted) may be read back as one protected block. Their text is unchanged.

```markdown
| a | b |
|---|---|
| 1 | 2 |

This paragraph is
hard-wrapped, so it stays as written.
```

## 9. What the editor normalises

These are the exact `normalizeDoc` rules, in plain language:

- Text is put in Unicode NFC form.
- New lines inside text become line breaks.
- Formatting, links included, never starts or ends on whitespace.
- Neighbouring links stay apart when their addresses differ, and become one link when they are the same.
- A link's address is put in its saved form (§4.1). A link whose address is not allowed is removed, and its words stay.
- Subscript and superscript never cover whitespace.
- Superscript wins over subscript.
- Strikethrough is removed where it touches subscript.
- Trailing line breaks are dropped.
- An empty document is one empty paragraph.

For each rule, what the editor has and what is saved (or read back):

| Rule | The editor has | The file holds |
|---|---|---|
| NFC | `e` followed by a combining acute accent | the single character `é` |
| New lines become line breaks | the text `a`, a new line character, `b` | `a\` then a new line, then `b` |
| Formatting never starts or ends on whitespace | bold `bold ` (with a trailing space), then plain `text` | `**bold** text` |
| A link whose address is not allowed is removed | the word `map` linked to `file:///x` | `map` |
| Subscript and superscript never cover whitespace | `x`, then superscript `2 ` (with a trailing space), then `y` | `x^2^ y` |
| Superscript wins over subscript | `2` marked both subscript and superscript | `^2^` |
| Strikethrough is removed where it touches subscript | `H`, then `2` marked both strikethrough and subscript, then `O` | `H~2~O` (no `~~`) |
| Trailing line breaks are dropped | `end` followed by a line break | `end` |
| An empty document is one empty paragraph | nothing at all | the body `""`, read back as one empty paragraph |

## 10. Limits in 1a

- Files written in another style are kept but not editable. This includes `_italic_`, `*` bullets and hard-wrapped lines; editing them arrives with "New project from folder" in 1b.
- Pandoc collapses runs of spaces when publishing; Pulp's own files keep them.
- Pulp writes a new list placed directly after a protected block with `-` or `1.`. If the protected block is a list with that same marker, the two are read back as one protected block. Its text is kept, but the new list is no longer editable.
- The other way round: a protected list placed directly after an editable list of the same kind may be read back as editable, or may merge with it into one protected block. Its text is unchanged.
- More generally, any protected block placed directly after an editable list may be read back as part of that list, when it starts with an indent or would otherwise continue the list. Its text is unchanged, except that a closing mark (§8) may be written after it if the list takes in its opening mark but not its closing one.

One example for each limit, in the same order:

```markdown
_kept as written, not editable_

* a bullet written with a star

A hard-wrapped paragraph
that stays as it is.

two  spaces here (Pandoc publishes one; Pulp keeps both)

1. an old list, protected by its [link](https://example.org)

1. a new list Pulp writes
```

The last two lists use the same marker `1.` and sit next to each other, so they read back as one protected block. All their text is kept.

The other way round: an editable list, then a protected list written with `*`. Pulp writes a second list exactly like that, so the protected list reads back as an editable list. Its text is unchanged:

```markdown
- an editable list

* an old list, protected
* with a star marker
```

More generally: the file has two protected paragraphs, each starting with two spaces, and the writer puts a new bulleted list between them. On reopening, "Second paragraph." is read back as the list item's second paragraph. Its text is unchanged:

```markdown
  First paragraph.

- a new list

  Second paragraph.
```

## 11. Examples

See [`src/markdown/fixtures/`](../../src/markdown/fixtures/). Every fixture there is tested.
