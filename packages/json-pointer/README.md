# Address JSON values

Use this [Blood](https://blood-lang.org) library to address values according to
[RFC 6901](https://www.rfc-editor.org/rfc/rfc6901). It has no I/O capabilities.

[Parse](src/pointer.blood) a plain pointer with `jsonpointer.parse("/a~1b/0")`
or its URI fragment with `jsonpointer.fragment("#/a~1b/0")`. A pointer retains
its decoded tokens. Call `text()` or `fragment()` to serialize it. Call
`resolve(value)` to borrow the selected value from a `std.json.Value`.

The empty string selects the root. A slash selects an empty member name.
Only arrays interpret tokens as indices. Resolution reports the failing
token and rejects ambiguous duplicate names and nonexistent positions.

The [tests](src/pointer_tests.blood) include the RFC examples. To run the
[additional evaluation vectors](https://github.com/zigorou/json-pointer-test-suites/tree/3a8ac538d8fc9889c34b82d3743274f7b40aada1/draft-05/tests),
run these commands from the workspace root.

```sh
git clone https://github.com/zigorou/json-pointer-test-suites "$TMPDIR/pointer-suite"
git -C "$TMPDIR/pointer-suite" checkout --detach 3a8ac538d8fc9889c34b82d3743274f7b40aada1
export JSON_POINTER_SUITE="$TMPDIR/pointer-suite/draft-05/tests"
BLOOD_NO_VERDICT_CACHE=1 blood test jsonpointer --show-output
```

The older suite uses a null sentinel for a trailing hyphen in an array.
The RFC defines that position as nonexistent, so the test expects an error.
