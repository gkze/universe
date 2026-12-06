; extends

; Upstream covers functions, conditionals, loops, assignments, regexes,
; numbers, command arguments (as @parameter.inner) and comments; regexes lack
; @regex.outer.
; call: a command and its arguments
(command) @call.outer

(command
  name: (_)
  .
  _+ @call.inner)

; block: { …; }, do … done
[
  (compound_statement)
  (do_group)
] @block.outer

(compound_statement
  "{"
  _+ @block.inner
  "}")

(do_group
  "do"
  _+ @block.inner
  "done")

; parameter: a command argument with its surrounding command
(command
  argument: (_) @parameter.outer)

; return
((command
  name: (command_name) @_name
  argument: (_)? @return.inner) @return.outer
  (#eq? @_name "return"))

; statement: each command or construct in a script, block or do-group
(program
  (_) @statement.outer)

(compound_statement
  (_) @statement.outer)

(do_group
  (_) @statement.outer)

; comment: the text after #
((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))

; regex: =~ patterns have no delimiters, so outer is the pattern too
(regex) @regex.outer

; number: the grammar parses numbers as number nodes; upstream matches only
; digit-only words, which it no longer produces
(number) @number.inner
