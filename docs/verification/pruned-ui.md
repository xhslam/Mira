# Scope of the UI cleanup

At `dd0533613737db68913a1b7170905f6969a27125`, Mira's `main` had **57,174 physical lines in 274 runtime files**. This count includes blanks, comments and types in App.tsx, index.ts and TS/TSX/JS/MJS/CJS/Swift/Kotlin/CSS files under src, modules and services. It excludes tests, scripts, reports, screenshots, logs, lockfiles and other project metadata. No two of those files had identical bytes.

The isolated cleanup removed **3,714 production lines in 11 files (6.50%)**: four superseded learning screens and seven files for the old workspace drawer. Saved chat, courses, generate and studio destinations already resolved to the current home screen; their resolver and data model were not changed. Notes are created by the active editor controller. The old source-text assertion was redirected to that controller and supplemented with behavior checks that creating a Markdown note preserves both kinds of existing legacy drawing.

## Entry-point evidence

For _the isolated cleanup_, a static check traces literal TypeScript imports/re-exports, CommonJS requires, and dynamic imports from the Expo entry and standalone worker, native bridge and Expo config. It includes local assets, the workspace package and platform candidates. The ordered local path/content digests before and after matched on Android, iOS and web. The app-entry closure had 262 local files; no unresolved relative imports or computed require/import calls were found in the traversed code. Dependencies and native registration files were untouched.

To reproduce against the isolated parent and cleanup, run from this repository with the locked dev dependencies installed; the two arguments are source directories, not refs:

```sh
git worktree add --detach ../mira-prune-base dd0533613737db68913a1b7170905f6969a27125
git worktree add --detach ../mira-prune-only dd0533613737db68913a1b7170905f6969a27125
# Isolate just these deletions, even when the overall PR also changes reachable code.
git -C ../mira-prune-only rm -- 'src/app/workspace-drawer*' src/app/workspace-browser-list.tsx \
  src/app/use-entry-creation.ts src/app/use-entry-transfer.ts src/learning/chat-screen.tsx \
  src/learning/course-screen.tsx src/learning/generator-screen.tsx src/learning/studio-screen.tsx
node scripts/verify-pruned-entry-closures.mjs ../mira-prune-base ../mira-prune-only
```

The graph checker is for this comparison. Metro exports and runtime checks remain necessary for native plugins, third-party code, generated bundles and real-device behavior; a whole-repository rewrite would need different evidence. In particular, a file outside the app's graph can still be required by a worker, by native linkage, by a test that reads its source, or by a compatibility contract. No claim of a safe 50% reduction is made.
