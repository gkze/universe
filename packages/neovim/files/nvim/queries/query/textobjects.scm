; extends

; Upstream lacks calls (predicates), the inside of blocks and comments, and
; @parameter.outer.
; comment: the text after ;
((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))

; parameter: a predicate's or directive's arguments
(parameters
  (_) @parameter.outer)

; call: predicates and directives, inside them their arguments
(predicate) @call.outer

(predicate
  parameters: (_) @call.inner)

; block: the inside of a node pattern, grouping or alternation
(named_node
  name: (_)
  .
  (_)+ @block.inner)

(grouping
  "("
  _+ @block.inner
  ")")

(list
  "["
  _+ @block.inner
  "]")
