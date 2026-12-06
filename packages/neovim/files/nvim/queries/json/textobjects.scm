; extends

; Upstream has only @comment.outer. JSONC reuses this file (queries/jsonc).
; assignment, statement: an object's key/value pairs
(pair
  key: (_) @assignment.lhs
  value: (_) @assignment.rhs) @assignment.outer @statement.outer

(pair
  key: (_) @assignment.inner)

(pair
  value: (_) @assignment.inner)

; block: objects and arrays
[
  (object)
  (array)
] @block.outer

(object
  "{"
  _+ @block.inner
  "}")

(array
  "["
  _+ @block.inner
  "]")

; parameter: array elements and object members, with their separating comma
(array
  "," @parameter.outer
  .
  (_) @parameter.inner @parameter.outer)

(array
  .
  (_) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(object
  "," @parameter.outer
  .
  (pair) @parameter.inner @parameter.outer)

(object
  .
  (pair) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

; number
(number) @number.inner

; comment (JSONC): the text after // or between /* and */
((comment) @comment.inner
  (#lua-match? @comment.inner "^//")
  (#offset! @comment.inner "0" "2" "0" "0"))

((comment) @comment.inner
  (#lua-match? @comment.inner "^/%*")
  (#offset! @comment.inner "0" "2" "0" "-2"))
