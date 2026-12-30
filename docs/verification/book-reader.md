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
