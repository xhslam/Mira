import { expect, test } from "vitest";
import {
  type PrimaryTab,
  PRIMARY_TABS,
  createAppShellState,
  completeWorkspaceCheck,
  selectPrimaryTab,
} from "../../../src/app/app-shell-state";
import {
  LEARNING_SECTIONS,
  createInitialLearningSnapshot,
} from "../../../src/learning/learning-types";
import {
  isLearningMainSection,
  resolveLearningSurface,
} from "../../../src/learning/learning-navigation";
import { deleteLearningResource } from "../../../src/learning/learning-session";
import { seedLearningSnapshot } from "../../../src/learning/learning-seed";
import {
  ECHO_STATES,
  initialEchoSession,
  reduceEchoSession,
} from "../../../src/learning/domain/echo/echo-machine";
import {
  SENTENCE_ROLES,
  parseSentenceComponents,
} from "../../../src/learning/domain/analysis/sentence-components";

test("all persisted learning destinations resolve idempotently; retired aliases project to their live destination", () => {
  for (const section of LEARNING_SECTIONS) {
    const surface = resolveLearningSurface(section);
    expect(resolveLearningSurface(surface)).toBe(surface);
    expect(isLearningMainSection(surface)).toBe(["home", "library"].includes(surface));
  }
  expect(resolveLearningSurface("discover")).toBe("library");
  expect(resolveLearningSurface("vocabulary")).toBe("phrase-memory");
});

test("workspace startup routes recoverable work to the app and navigation cannot bypass workspace guidance", () => {
  for (let documents = 0; documents <= 3; documents++)
    for (let drafts = 0; drafts <= 3; drafts++) {
      const checked = completeWorkspaceCheck(createAppShellState(), documents, drafts);
      const ready = documents > 0 || drafts > 0;
      expect(checked.startup).toBe(ready ? "ready" : "needs-workspace");
      for (const tab of PRIMARY_TABS) {
        const next = selectPrimaryTab(checked, tab);
        const expected: PrimaryTab = ready ? tab : "agent";
        expect(next.activeTab).toBe(expected);
        if (!ready) expect(next).toBe(checked);
      }
    }
});

test("deleting any subset of library materials removes their dependent practice and preserves every other material", () => {
  const now = "2026-11-26T00:00:00.000Z";
  const base = seedLearningSnapshot(createInitialLearningSnapshot(), now);
  const resource = base.resources[0]!;
  const progress = base.practice[0]!;
  const resources = Array.from({ length: 4 }, (_, i) => {
    const id = "book-" + i;
    return {
      ...resource,
      id,
      sentences: resource.sentences.map((s, j) => ({ ...s, id: id + "-" + j, resourceId: id })),
    };
  });
  const practice = resources.flatMap((r) =>
    r.sentences.map((s) => ({ ...progress, resourceId: r.id, sentenceId: s.id })),
  );
  for (let mask = 0; mask < 16; mask++) {
    const initial = { ...base, resources, practice };
    const snapshot = resources.reduce(
      (s, r, i) => (mask & (1 << i) ? deleteLearningResource(s, r.id) : s),
      initial as typeof base,
    );
    const keep = resources.filter((_, i) => !(mask & (1 << i)));
    expect(snapshot.resources).toEqual(keep);
    expect(snapshot.practice).toEqual(
      practice.filter((p) => keep.some((r) => r.id === p.resourceId)),
    );
    for (const r of resources.filter((_, i) => mask & (1 << i)))
      expect(deleteLearningResource(snapshot, r.id)).toBe(snapshot);
    expect(initial.resources).toHaveLength(4);
  }
});

test("from every echo state the recording action never implicitly plays the original or a previous take", () => {
  for (const state of ECHO_STATES)
    for (const saved of [null, "saved"]) {
      const before = { ...initialEchoSession, state, recordingId: saved, cueId: "prior" };
      const after = reduceEchoSession(before, { type: "recordStart", cueId: "current" });
      if (state === "recording" || state === "assessing") expect(after).toBe(before);
      else {
        expect(after.state).toBe("recording");
        expect(after.cueId).toBe("current");
        expect(after.recordingId).toBeNull();
      }
    }
});

test("sentence colouring accepts a segmentation only if its fragments reconstruct the original, including spacing and Unicode", () => {
  for (const [left, right] of [
    ["Read ", "this."],
    ["一", "句话"],
    ["Résumé ", "🙂"],
  ] as const)
    for (const role of SENTENCE_ROLES) {
      const parts = [
        { text: left, role },
        { text: right, role: "other" },
      ];
      expect(parseSentenceComponents(parts, left + right)).toEqual(parts);
      for (const changed of [right + left, left + " " + right, left + right + "!"])
        expect(parseSentenceComponents(parts, changed)).toEqual([]);
    }
});
