; extends

; Upstream has no Blood query; this is all of it. Blood has no regex literals.
; assignment
(let_statement
  pattern: (_) @assignment.lhs @assignment.inner
  value: (_) @assignment.rhs @assignment.inner) @assignment.outer

(assignment_expr
  left: (_) @assignment.lhs @assignment.inner
  right: (_) @assignment.rhs @assignment.inner) @assignment.outer

(const_item
  name: (_) @assignment.lhs @assignment.inner
  value: (_) @assignment.rhs @assignment.inner) @assignment.outer

; attribute: @derive(Clone)
(attribute) @attribute.outer

(attribute
  "@"
  _+ @attribute.inner)

; block
(block) @block.outer

(block
  "{"
  _+ @block.inner
  "}")

; call, with the trailing block when there is one
[
  (call_expr)
  (generic_call_expr)
  (call_block_expr)
] @call.outer

(call_expr
  "("
  _+ @call.inner
  ")")

(generic_call_expr
  "("
  _+ @call.inner
  ")")

; class: the items that hold fields, variants or functions
[
  (struct_item)
  (enum_item)
  (trait_item)
  (impl_item)
  (service_item)
  (layer_item)
  (bundle_item)
] @class.outer

(struct_item
  "{"
  _+ @class.inner
  "}")

(enum_item
  "{"
  _+ @class.inner
  "}")

(trait_item
  "{"
  _+ @class.inner
  "}")

(impl_item
  "{"
  _+ @class.inner
  "}")

(service_item
  "{"
  _+ @class.inner
  "}")

(layer_item
  "{"
  _+ @class.inner
  "}")

; conditional
[
  (if_expr)
  (match_expr)
] @conditional.outer

(if_expr
  then: (block
    "{"
    _+ @conditional.inner
    "}"))

(if_expr
  else: (block
    "{"
    _+ @conditional.inner
    "}"))

(match_expr
  "{"
  _+ @conditional.inner
  "}")

; function: functions, tests and closures
[
  (fn_item)
  (test_item)
  (closure)
] @function.outer

(fn_item
  body: (block
    "{"
    _+ @function.inner
    "}"))

(test_item
  body: (block
    "{"
    _+ @function.inner
    "}"))

(closure
  body: (_) @function.inner)

; loop
[
  (for_expr)
  (while_expr)
  (loop_expr)
] @loop.outer

(for_expr
  body: (block
    "{"
    _+ @loop.inner
    "}"))

(while_expr
  body: (block
    "{"
    _+ @loop.inner
    "}"))

(loop_expr
  body: (block
    "{"
    _+ @loop.inner
    "}"))

; number
(number) @number.inner

; parameter: parameters and call arguments, with their separating comma
(parameters
  "," @parameter.outer
  .
  (parameter) @parameter.inner @parameter.outer)

(parameters
  .
  "("
  .
  (parameter) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(closure
  "," @parameter.outer
  .
  (closure_parameter) @parameter.inner @parameter.outer)

(closure
  .
  "|"
  .
  (closure_parameter) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(call_expr
  "," @parameter.outer
  .
  (argument) @parameter.inner @parameter.outer)

(call_expr
  "("
  .
  (argument) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(generic_call_expr
  "," @parameter.outer
  .
  (argument) @parameter.inner @parameter.outer)

(generic_call_expr
  "("
  .
  (argument) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

; return
(return_expr) @return.outer

(return_expr
  (_) @return.inner)

; statement: statements and top-level items
(statement) @statement.outer

(source_file
  (_) @statement.outer)

; comment: the text after // or ///
[
  (line_comment)
  (doc_comment)
] @comment.outer

((line_comment) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "0"))

((doc_comment) @comment.inner
  (#offset! @comment.inner "0" "3" "0" "0"))
