; extends

; Upstream has no EditorConfig query; this is all of it.
; assignment, statement: property = value
(pair
  key: (_) @assignment.lhs
  value: (_) @assignment.rhs) @assignment.outer @statement.outer

(pair
  key: (_) @assignment.inner)

(pair
  value: (_) @assignment.inner)

; block: a [glob] section and its properties
(section) @block.outer

(section
  (header)
  (_)+ @block.inner)

; comment: the text after # or ;
(comment) @comment.outer

((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))
