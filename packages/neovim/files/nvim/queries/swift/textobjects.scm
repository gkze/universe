; extends

; Upstream covers classes (class, struct, enum, extension, actor), functions,
; closures, call arguments and comments.
; assignment: `x = 3`, and `let`/`var` declarations with a value
(assignment
  target: (_) @assignment.lhs
  result: (_) @assignment.rhs) @assignment.outer

(assignment
  target: (_) @assignment.inner)

(assignment
  result: (_) @assignment.inner)

(property_declaration
  name: (_) @assignment.lhs
  value: (_) @assignment.rhs) @assignment.outer

(property_declaration
  name: (_) @assignment.inner)

(property_declaration
  value: (_) @assignment.inner)

; attribute: @MainActor, @available(...)
(attribute) @attribute.outer

(attribute
  (_) @attribute.inner)

; block: any braced statement list
(_
  "{"
  (statements) @block.inner
  "}") @block.outer

; class: protocols
(protocol_declaration
  body: (protocol_body
    .
    "{"
    _+ @class.inner
    "}")) @class.outer

; conditional: if, guard, switch
[
  (if_statement)
  (guard_statement)
  (switch_statement)
] @conditional.outer

(if_statement
  (statements) @conditional.inner)

(guard_statement
  (statements) @conditional.inner)

(switch_statement
  (switch_entry)+ @conditional.inner)

; loop: for-in, while, repeat-while
[
  (for_statement)
  (while_statement)
  (repeat_while_statement)
] @loop.outer

(for_statement
  (statements) @loop.inner)

(while_statement
  (statements) @loop.inner)

(repeat_while_statement
  (statements) @loop.inner)

; number
[
  (integer_literal)
  (real_literal)
  (hex_literal)
  (oct_literal)
  (bin_literal)
] @number.inner

; parameter: function parameters (call arguments are upstream's)
(parameter) @parameter.inner

(function_declaration
  "," @parameter.outer
  .
  (parameter) @parameter.outer)

(function_declaration
  .
  "("
  .
  (parameter) @parameter.outer
  .
  ","? @parameter.outer)

; regex: /…/ literals
(regex_literal) @regex.outer

((regex_literal) @regex.inner
  (#offset! @regex.inner "0" "1" "0" "-1"))

; return
(control_transfer_statement
  "return"
  result: (_)? @return.inner) @return.outer

; statement: each statement in a block or at the top level
(statements
  (_) @statement.outer)

(source_file
  (_) @statement.outer)

; comment: the text after // or between /* and */
((comment) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "0"))

((multiline_comment) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "-2"))
