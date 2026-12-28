# Text chunks

Cuts text into pieces small enough to rank or to embed, written in
[Blood](https://blood-lang.org). [`packages/autobrain`](../autobrain) is built on it.

## What it provides

```blood
chunk.split_bytes(text, 2000)
chunk.first_bytes(text, 240)
chunk.split(text, 512, |piece| tokens_in(piece))
```

`split` takes how to measure a piece, so a limit can be in a model's own tokens.
Each piece is as large as fits, and is then cut back to the strongest break in
its second half:

1. before a [Markdown](https://github.github.com/gfm/) heading
2. between blocks: paragraphs, lists, tables, code
3. between the items of a list
4. at the end of a line
5. between words
6. between characters

A heading stays with what follows it, and a blank line inside a code block is not
a break between blocks. Blood's `md` package finds the blocks. Plain text works
the same way, as paragraphs.

No text is lost but the blank space around a cut, and the pieces do not overlap.
For previews, `first_bytes` returns the same first piece as `split_bytes` or an
empty string if there are no pieces. It skips building the remaining pieces.

## Tests

`blood test -k chunk.` runs them, and needs nothing else. One checks random mixes
of everything above; `blood test "chunk.no text is lost and no piece is too
large, whatever the text" --seeds 0:3000` tries more.
