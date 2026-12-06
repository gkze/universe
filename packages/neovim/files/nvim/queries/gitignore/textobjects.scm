; extends

; Upstream has no gitignore query; this is all of it.
; statement: each pattern
(pattern) @statement.outer

; comment: the text after #
(comment) @comment.outer

((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))
