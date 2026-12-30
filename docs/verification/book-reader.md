# Mira local reading workspace

## Design

The library's **电子书阅读** entry opens a separate, full-screen shelf and reader.
It deliberately does not add a new persisted learning route or change the existing three
learning actions, lesson IDs, learning database, notes, or AI settings.

Reference: xhslam/Orbis at `c9e9564` (MIT; Orbis uses Foliate and PDF.js on Electron).
Useful patterns retained: separate book library, stable source location, lazy per-page
PDF access, reflow-independent progress, real-time rather than invented reading statistics.
Foliate's DOM/paginator and Electron/Node file/worker bridge cannot be copied directly
into Mira's React Native environment. The native reader uses existing fflate ZIP decoding
and htmlparser2 for an ordered, script-free EPUB text/raster projection, not a new ZIP or
HTML engine. Android uses the system PdfRenderer and bundled ML Kit text recognition;
iOS uses PDFKit and Vision. Native OCR runs on-device; no automatic upload.

### Supported scope

- DRM-free text-oriented EPUB (container/OPF/spine, chapters, common raster images,
  text selection, progress, jump, bookmarks). Fixed-layout EPUB, embedded video, SVG,
  complex tables, custom styling and DRM are not a fidelity target in this text-first reader.
- PDF: original file is retained as a local copy. Android API 35+ exposes a text layer;
  older Android versions use OCR. Image-only pages are recognized on demand. A manual
  OCR retry and English/mixed language choices are available. OCR accuracy depends on
  scan quality, layout, script and fonts. Equations/diagrams/complex multicolumn layouts
  are not guaranteed to reflow correctly; the app does not silently substitute a raw-page
  image. Empty/unreadable pages have a visible retry state.
- Reading statistics are recorded in a separate SQLite database, in local calendar days.
  Screen background, suspended intervals, processing, settings, translation and idle >
  3 minutes are not charged as continuous reading. The progress is the current source page
  and fraction of its reflowed content, not a claimed exact word count or prediction.
- The translation action sends only the current page after explicit confirmation to the
  user's existing AI provider. No automatic requests or new credential handling.
- The book library requires the native Expo installation (not Expo Go); Android is the
  primary verified target. iOS adapter is implemented but requires separate device/Xcode QA.

## Invariants and trust boundaries

- No change to the original imported file; all writes under app-owned mira-books/ and
  mira-books-v1.db. EPUB import inserts metadata and projected pages in one transaction.
- Archives are bounded in compressed size, inflated size, entry count and single entry.
  No external href is fetched or executed. Only decoded text and bounded local raster assets
  are rendered. Android/iOS PDF adapter refuses files outside the canonical app book root.
- At most one expensive PDF extraction at a time. Page text is cached only after
  recognition succeeds. Empty OCR output cannot overwrite a successful cache.
- Source page and scroll position are updated together, not as a learning snapshot;
  changing page rejects late old-page scroll events. Reading events use additive writes.
- Main learning routes and databases must survive installation and navigation unchanged.

## Verification commands

```sh
npm ci
npm run typecheck
npm test
npx expo prebuild --platform android --no-install
cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a
```

Use an isolated emulator and synthetic EPUB/text PDF/image-only PDF to verify the actual
library entry, import picker, reflow, OCR, book settings, bookmarks, progress,
restart/resume and existing learning navigation. A debug-signed validation package is
not a public update and must not replace a production-signed install.

### Reader model proof and counterexamples

For a single app instance, let B be published book metadata, F its imported
copy and P its committed projected pages. With complete-or-rejected file copy
and SQLite atomic transactions, publication occurs only after F exists and is
the expected byte length, and P and B are committed together. A rejected copy
or parse publishes no B. A crash before publication can leave an orphan copy,
not a visible reference to partial data. A crash after commit may leave a
readable book on reopening. This proof does not assume power-loss durability
of arbitrary filesystem/SQLite implementations, or prove content identity from
length alone.

For batch size 100, batch k binds source indices 100k through
min(100k+99,n-1); the sets are disjoint and union to [0,n). The SQL operation
uses a transaction and parameters only. This replaces n JS→native insertion
calls with ceil(n/100); it is a call-count reduction, not a claim of 100× elapsed
time improvement.

For n>0, clamped index in [0,n-1] and fraction in [0,1] imply progress in [0,100].
The deterministic finite test enumerates page counts and ordered fractions.
Reading delta is at most 15 seconds per active tick; inactive, clock-reversed
and long-suspended intervals yield zero. Idle is a heuristic, not evidence
of attention or eye tracking.

Observed native counterexample: the first Android validation package's EPUB
picker returned to the shelf with no book; on the second package a visible
ENOENT identified the asynchronous copy race. The fix awaits the native copy.
The corresponding property refuses completion before the deferred copy resolves.

## Integration with the historical optimization branch

Rebased the user's prior `d488b96` optimization onto main `01b3d42` and the new
reader; retained later December speaking-practice, word-boundary and navigation
fixes. The only cherry-pick conflict was the maintenance ledger; both entries
were retained. The 12/07 transaction and caption-identity properties and
bounded proofs remain, plus new December-generated spacing, chunk partition,
preview and navigation gate cases.

The isolated deletion-only graph check on current main matched the Android,
iOS and web app, worker, native workspace and config import closure hashes.
11 unreachable legacy UI files (3,714 lines) removed. No claim that half of
the codebase is safely redundant.

Sidebar model: for every note, the direct parent bucket is unique, and every
slash-delimited ancestor is counted once. Explicit directory rows retain zero
counts. Sorting is lazy and caches a frozen array for a visited folder, using
the default locale collation tested against the original reference projection.
Under this model no entry can be lost or duplicated by the index. The generated
tests cover ordered triples, duplicates, Unicode ties and first-visit order;
the exact outputs are checked before each benchmark.

Measured on the user's Mac with Node 24.15.0, 7 alternating samples per case,
10,000 notes / 500 chapter directories. Three expanded folders: median
680.784 ms → 4.927 ms (138.18×). All folders: 953.587 ms → 7.756 ms (122.95×);
an earlier all-folder repeat was 630.559 ms → 6.495 ms (97.09×). These are
JS sidebar **data preparation** measurements, not APK startup, input or
filesystem performance. Full raw samples are in
[mira-reader-perf-2026-12-30.json](mira-reader-perf-2026-12-30.json).

UI acceptance on an isolated Android 35 ARM64 emulator:

- Imported the generated EPUB via the platform picker; chapter navigation, raster
  illustration, bookmark, font size, paper/night theme worked.
- Imported a text PDF and a two-page image-only PDF; both displayed reflowed
  selectable text rather than the original page. For the image-only document
  Wi-Fi and mobile data were disabled; ML Kit explicitly selected its local
  bundled model. Both English example word boundaries were preserved, while OCR
  introduced a minor stray vertical stroke and ASCII punctuation in Chinese.
- Set the image-only PDF to 100%, then force-stopped and reinstalled the
  validation package over the previous development package. Shelf retained
  three books, their independent positions (100%, 50%, 66.6%), reading statistics
  and saved night mode. Reopening the PDF showed cached page 2 without a new OCR
  model invocation in that process. Existing IELTS entry and learning navigation
  still opened. Translation consent dialog was verified; no live API key was
  supplied to the isolated emulator.
- Native screenshot exposed dark status-bar contrast and an absolute immersive
  restore chip overlapping the system navigation bar. Corrected the status style,
  removed duplicated chapter headings, and placed the chip in normal safe-area
  layout. The latter has a layout regression check.
