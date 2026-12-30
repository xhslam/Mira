# Reimported captions inherited a different sentence's translation

Found by generated tests against main `dd05336`; no user data or device was
accessed. The library assigns imported subtitle cues IDs by resource and ordinal.
Translate cue 1, replace its text by importing different subtitles at that same
position, then open the resource: the old cached translation was attached to the
new words. The missing-translation list was empty. Separately, a reply to a
request for the old words could arrive after replacement and be applied to the new
cue at that reused ID.

A reusable translation must match the source content, not just the ID or a short
hash. Reconciliation now compares the full whitespace/case-normalized source.
ID matches still prefer a context-specific translation for repeated identical
phrases. Both production request handlers carry the requested source text into
the commit step. A result for a changed cue is discarded instead of filling it;
other still-current results can commit. An inactive projection with different
words at the same index is not overwritten.

Evidence: `tests/unit/regressions/historical-properties.test.ts` exercises the
same save/open/missing functions used in the app. Two properties failed before the
change (one cue was sufficient), and pass after the change; same-content cache reuse
and mixed changed/unchanged batches are covered. No migration rewrites stored
data, and this narrow fix does not erase already-populated translations that a
person may have manually edited. File pickers and provider network timing were
not exercised on an Android device.
