# Blood source

Build type declarations as data with [Blood](https://blood-lang.org).
The [declaration model and renderer](src/source.blood) support records,
fieldless enums, qualified names, nested type applications, attributes,
visibility and escaped string literals. They run without filesystem or
compiler access. No schema or transport conventions enter the renderer.

Call `bloodsource.render` with a namespace and declarations. It checks
ASCII identifier shape and duplicates, including raw names. Use `r#`
for keyword identifiers. The compiler checks keyword use, trait resolution
and type correctness. Unsupported control characters fail rendering.

Run `blood test bloodsource` for the [unit tests](src/source_tests.blood).

Use [`snake` and `pascal`](src/names.blood) to convert wire names to
ASCII identifiers. The functions recognize acronym boundaries, skip
separators and supply a fallback for empty names. Use `allocate` with
one set of reserved and used names per scope to distinguish collisions.
Allocation order determines numeric suffixes. Escape keywords with `r#`
where a field or method may need it.
