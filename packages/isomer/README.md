# Isomer

Isomer is an experimental build engine for [Universe](../../). It tracks
what each build step actually used so it can skip work after an edit.
A build that reuses work must give the same result as a build from scratch.
