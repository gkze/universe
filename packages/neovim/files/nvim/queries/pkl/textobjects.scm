; extends

; Upstream has no Pkl query; this is all of it. Pkl is expression-based: no
; return statements, and regexes are Regex("…") calls, not literals.
; assignment: properties with a value (`name: Type = value`, `name = value`;
; the "=" tells them from typed declarations without one)
(classProperty
  (identifier) @assignment.lhs @assignment.inner
  "="
  (_) @assignment.rhs @assignment.inner) @assignment.outer

(objectProperty
  (identifier) @assignment.lhs @assignment.inner
  "="
  (_) @assignment.rhs @assignment.inner) @assignment.outer

; attribute: annotations (@Deprecated { … })
(annotation) @attribute.outer

(annotation
  _+ @attribute.inner)

; block: object and class bodies
[
  (objectBody)
  (classBody)
] @block.outer

(objectBody
  "{"
  _+ @block.inner
  "}")

(classBody
  "{"
  _+ @block.inner
  "}")

; call: method and function calls
[
  (qualifiedAccessExpr
    (argumentList))
  (unqualifiedAccessExpr
    (argumentList))
] @call.outer

(argumentList
  "("
  _+ @call.inner
  ")")

; class
(clazz) @class.outer

(clazz
  (classBody
    "{"
    _+ @class.inner
    "}"))

; conditional: if expressions and when generators
[
  (ifExpr)
  (whenGenerator)
] @conditional.outer

(ifExpr
  .
  (_)
  .
  (_) @conditional.inner)

(whenGenerator
  thenBody: (_) @conditional.inner)

; function: methods and function literals ((x) -> …)
[
  (classMethod)
  (functionLiteralExpr)
] @function.outer

(classMethod
  (methodHeader)
  .
  (_) @function.inner)

(functionLiteralExpr
  (parameterList)
  .
  (_) @function.inner)

; loop: for generators
(forGenerator) @loop.outer

(forGenerator
  (objectBody) @loop.inner)

; number
[
  (intLiteralExpr)
  (floatLiteralExpr)
] @number.inner

; parameter: parameters and call arguments, with their separating comma
(parameterList
  "," @parameter.outer
  .
  (typedIdentifier) @parameter.inner @parameter.outer)

(parameterList
  .
  "("?
  .
  (typedIdentifier) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

(argumentList
  "," @parameter.outer
  .
  (_) @parameter.inner @parameter.outer)

(argumentList
  .
  "("
  .
  (_) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)

; statement: module and class members
(module
  (_) @statement.outer)

(classBody
  (_) @statement.outer)

; comment: the text after ///, // or between /* and */
[
  (lineComment)
  (docComment)
  (blockComment)
] @comment.outer

((docComment) @comment.inner
  (#offset! @comment.inner "0" "3" "0" "0"))

((lineComment) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "0"))

((blockComment) @comment.inner
  (#offset! @comment.inner "0" "2" "0" "-2"))
