; extends

; Upstream lacks attributes and the inside of blocks and of comments.
; block
(compound_statement
  "{"
  _+ @block.inner
  "}")

; comment: the text after // or between /* and */
((comment) @comment.inner
  (#lua-match? @comment.inner "^//")
  (#offset! @comment.inner "0" "2" "0" "0"))

((comment) @comment.inner
  (#lua-match? @comment.inner "^/%*")
  (#offset! @comment.inner "0" "2" "0" "-2"))

; attribute: GNU __attribute__((…)) and C23 [[…]]
[
  (attribute_specifier)
  (attribute_declaration)
] @attribute.outer

(attribute_specifier
  (argument_list) @attribute.inner)

(attribute_declaration
  (attribute) @attribute.inner)
