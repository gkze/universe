; extends

; Upstream has no gitcommit query; this is all of it.
; block: the message body under the subject
(message) @block.outer @block.inner

; comment: git's # lines, and the text after #
(comment) @comment.outer

((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))

; assignment: trailers (Signed-off-by: …)
(trailer
  (token) @assignment.lhs @assignment.inner
  (value) @assignment.rhs @assignment.inner) @assignment.outer
