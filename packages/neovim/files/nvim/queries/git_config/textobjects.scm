; extends

; Upstream lacks the inside of comments.
; comment: the text after # or ;
((comment) @comment.inner
  (#offset! @comment.inner "0" "1" "0" "0"))
