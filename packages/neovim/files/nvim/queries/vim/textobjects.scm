; extends

; Upstream lacks the inside of comments and of calls, and :substitute regexes.
; comment: the text after "
((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))

; call: a call's arguments (upstream has only @call.outer)
(call_expression
  "("
  _+ @call.inner
  ")")

; regex: :substitute patterns (upstream has :syntax patterns)
(substitute_statement
  (pattern) @regex.inner @regex.outer)
