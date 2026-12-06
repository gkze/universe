; extends

; Upstream has no diff query; this is all of it.
; block: a hunk, inside it its changed lines
(hunk) @block.outer

(hunk
  changes: (_) @block.inner)

; class: one file's diff (header and hunks)
(block) @class.outer

(block
  (hunks) @class.inner)

; statement: each context, added or deleted line
(changes
  (_) @statement.outer)
