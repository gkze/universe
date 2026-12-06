; extends

; Upstream covers mapping pairs (assignment, statement), comments and numbers.
; assignment: flow-style pairs ({ a: 1 })
(flow_pair
  key: (_) @assignment.lhs
  value: (_) @assignment.rhs) @assignment.outer

(flow_pair
  key: (_) @assignment.inner)

(flow_pair
  value: (_) @assignment.inner)

; block: block and flow mappings and sequences
[
  (block_mapping)
  (block_sequence)
] @block.outer @block.inner

[
  (flow_mapping)
  (flow_sequence)
] @block.outer

(flow_mapping
  "{"
  _+ @block.inner
  "}")

(flow_sequence
  "["
  _+ @block.inner
  "]")

; parameter: sequence items
(block_sequence_item) @parameter.outer

(block_sequence_item
  (_) @parameter.inner)

(flow_sequence
  "," @parameter.outer
  .
  (_) @parameter.inner @parameter.outer)

(flow_sequence
  .
  (_) @parameter.inner @parameter.outer
  .
  ","? @parameter.outer)
