; extends

; Upstream covers everything but attributes and the inside of comments.
; attribute: #[derive(...)] and #![...]
[
  (attribute_item)
  (inner_attribute_item)
] @attribute.outer

(attribute_item
  (attribute) @attribute.inner)

(inner_attribute_item
  (attribute) @attribute.inner)

; comment: doc comment text, or the text after // or between /* and */
(line_comment
  doc: (_) @comment.inner)

((line_comment
  !doc) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "0"))

((block_comment) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "-2"))
