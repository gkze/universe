; extends

; Shared by JavaScript and TypeScript, which inherit upstream's ecma query.
; Upstream lacks decorators and the inside of comments.
; attribute: decorators (@dec); upstream's attributes are JSX's
(decorator) @attribute.outer

(decorator
  (_) @attribute.inner)

; comment: the text after // or between /* and */
((comment) @comment.inner
  (#lua-match? @comment.inner "^//")
  (#offset! @comment.inner "0" "2" "0" "0"))

((comment) @comment.inner
  (#lua-match? @comment.inner "^/%*")
  (#offset! @comment.inner "0" "2" "0" "-2"))
