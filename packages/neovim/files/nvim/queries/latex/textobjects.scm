; extends

; A counter assignment such as \setcounter{page}{3}.
(counter_definition
  counter: (curly_group_word
    (word) @assignment.inner @assignment.lhs)
  value: (curly_group_value
    (_) @assignment.inner @assignment.rhs)) @assignment.outer

((value_literal) @number.inner
  (#lua-match? @number.inner "^[0-9]+$"))

((line_comment) @comment.outer @comment.inner
  (#strip-comment-marker! @comment.inner))

(new_command_definition
  implementation: (curly_group
    "{"
    _+ @function.inner
    "}")) @function.outer

(generic_command
  arg: (curly_group
    "{"
    _+ @parameter.inner
    "}") @parameter.outer)

[
  (counter_definition)
  (generic_command)
  (new_command_definition)
] @statement.outer
