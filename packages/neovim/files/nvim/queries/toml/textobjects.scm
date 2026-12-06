; extends

; Upstream covers comments, numbers and array or inline-table items.
; assignment, statement: key = value (a pair's key and value are unnamed)
(pair
  .
  (_) @assignment.lhs
  .
  (_) @assignment.rhs .) @assignment.outer @statement.outer

(pair
  .
  (_) @assignment.inner)

(pair
  (_) @assignment.inner .)

; block: [table] and [[array]] sections, inline tables and arrays
[
  (table)
  (table_array_element)
  (inline_table)
  (array)
] @block.outer

(table
  (pair)+ @block.inner)

(table_array_element
  (pair)+ @block.inner)

(inline_table
  "{"
  _+ @block.inner
  "}")

(array
  "["
  _+ @block.inner
  "]")

; comment: the text after #
((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))
