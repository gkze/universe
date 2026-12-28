; extends

; Upstream has no Quint query; this is all of it. Quint is expression-based:
; no loops or return statements, and no attributes or regex literals.
; assignment: values, nondeterministic choices and next-state updates (n' = 0)
(value_definition
  name: (_) @assignment.lhs @assignment.inner
  value: (_) @assignment.rhs @assignment.inner) @assignment.outer

(nondet_binding
  name: (_) @assignment.lhs @assignment.inner
  value: (_) @assignment.rhs @assignment.inner) @assignment.outer

(assignment_expression
  target: (_) @assignment.lhs @assignment.inner
  value: (_) @assignment.rhs @assignment.inner) @assignment.outer

; block: { … }, all { … }, any { … }, and { … } and or { … }
[
  (block_expression)
  (all_expression)
  (any_expression)
  (and_block_expression)
  (or_block_expression)
] @block.outer

(block_expression
  "{"
  _+ @block.inner
  "}")

(all_expression
  "{"
  _+ @block.inner
  "}")

(any_expression
  "{"
  _+ @block.inner
  "}")

(and_block_expression
  "{"
  _+ @block.inner
  "}")

(or_block_expression
  "{"
  _+ @block.inner
  "}")

; call: add(a, b) and set.map(f)
[
  (call_expression)
  (ufcs_call_expression)
] @call.outer

(call_expression
  "("
  _+ @call.inner
  ")")

(ufcs_call_expression
  "("
  _+ @call.inner
  ")")

; class: modules
(module_definition) @class.outer

(module_definition
  "{"
  _+ @class.inner
  "}")

; conditional
[
  (if_expression)
  (match_expression)
] @conditional.outer

(if_expression
  consequence: (_) @conditional.inner)

(if_expression
  alternative: (_) @conditional.inner)

(match_arm
  body: (_) @conditional.inner)

; function: operators, actions and lambdas
[
  (operator_definition)
  (lambda_expression)
] @function.outer

(operator_definition
  body: (_) @function.inner)

(lambda_expression
  body: (_) @function.inner)

; number
(integer_literal) @number.inner

; parameter: parameters and call arguments, with their separating comma
(operator_definition
  "," @parameter.outer
  .
  parameter: (_) @parameter.inner @parameter.outer)

(operator_definition
  "("
  .
  parameter: (_) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(call_expression
  "," @parameter.outer
  .
  argument: (_) @parameter.inner @parameter.outer)

(call_expression
  "("
  .
  argument: (_) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(ufcs_call_expression
  "," @parameter.outer
  .
  argument: (_) @parameter.inner @parameter.outer)

(ufcs_call_expression
  "("
  .
  argument: (_) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

; statement: a module's declarations
(module_definition
  (_declaration) @statement.outer)

; comment: the text after ///, // or between /* and */
[
  (comment)
  (documentation_comment)
] @comment.outer

((documentation_comment) @comment.inner
  (#offset! @comment.inner "0" "3" "0" "0"))

((comment) @comment.inner
  (#lua-match? @comment.inner "^//")
  (#offset! @comment.inner "0" "2" "0" "0"))

((comment) @comment.inner
  (#lua-match? @comment.inner "^/%*")
  (#offset! @comment.inner "0" "2" "0" "-2"))
