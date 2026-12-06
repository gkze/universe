; extends

; Upstream covers headings (as classes) and blocks.
; comment: HTML comments, which parse as HTML blocks. There is no
; @comment.inner: the block's range ends after its newline, so an offset
; can't reliably cut the closing -->.
((html_block) @comment.outer
  (#lua-match? @comment.outer "^<!%-%-"))
