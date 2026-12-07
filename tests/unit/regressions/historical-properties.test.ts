import { expect, test, vi } from "vitest";
import {
  createAppShellState,
  openManagedWorkspace,
  PRIMARY_TABS,
  returnToPreviousTab,
  selectPrimaryTab,
  type PrimaryTab,
} from "../../../src/app/app-shell-state";
import { tokenizeMathBlock } from "../../../src/editor-kernel/math-markdown";
import { splitLearningSentences } from "../../../src/learning/enjoy-player-domain";
import { createInitialLearningSnapshot } from "../../../src/learning/learning-types";
import { seedLearningSnapshot } from "../../../src/learning/learning-seed";
import {
  applyLearningTranslations,
  missingLearningTranslations,
  openLearningResource,
} from "../../../src/learning/learning-session";
import { createSerializedStateQueue } from "../../../src/learning/serialized-state-queue";
import {
  extractPhraseCandidates,
  upsertPhraseCard,
} from "../../../src/learning/phrase-recognition";
import {
  createEnglishLessonSession,
  createStaticLessonPlan,
  createCardCandidates,
} from "../../../src/learning/english-coach-domain";
import { checkAndroidRelease } from "../../../src/updates/android-release";

const now = "2026-12-01T12:00:00.000Z";

test("back restores the prior destination for every short sequence of visits, repeats and backs", () => {
  const actions = [...PRIMARY_TABS, "back"] as const;
  function walk(
    state: ReturnType<typeof createAppShellState>,
    visits: readonly PrimaryTab[],
    depth: number,
  ) {
    expect(state.activeTab).toBe(visits.at(-1));
    expect(state.backTabs).toEqual(visits.slice(0, -1));
    if (!depth) return;
    for (const action of actions) {
      if (action === "back") {
        walk(
          returnToPreviousTab(state),
          visits.length > 1 ? visits.slice(0, -1) : visits,
          depth - 1,
        );
      } else {
        walk(
          selectPrimaryTab(state, action),
          visits.at(-1) === action ? visits : [...visits, action],
          depth - 1,
        );
      }
    }
  }
  walk(openManagedWorkspace(createAppShellState()), ["agent"], 4);
});

test("a failed queued write commits exactly the successful prefix; an explicit retry starts there", async () => {
  for (let length = 1; length <= 8; length++) {
    for (let fail = 0; fail <= length; fail++) {
      const persisted: string[] = [];
      let calls = 0;
      const write = async (s: string) => {
        if (calls++ === fail && fail !== length) throw new Error("disk full");
        persisted.push(s);
      };
      const queue = createSerializedStateQueue<string>("", write);
      const commands = Array.from({ length }, (_, i) => String(i));
      const batch = commands.map((value) => queue.enqueue((current) => current + value));
      queue.sync("stale render", write);
      const results = await Promise.allSettled(batch);
      const prefix = commands.slice(0, fail);
      expect(persisted).toEqual(prefix.map((_, i) => prefix.slice(0, i + 1).join("")));
      expect(results.map((r) => r.status)).toEqual(
        commands.map((_, i) => (i < fail ? "fulfilled" : "rejected")),
      );
      expect(queue.current()).toBe(prefix.join(""));
      await expect(queue.enqueue((current) => current + "!")).resolves.toBe(prefix.join("") + "!");
    }
  }
});

test("a multiline math token ends at its matching standalone delimiter, without changing source", () => {
  for (const depth of [1, 2, 3])
    for (const nested of [1, 2, 3])
      for (const eol of ["\n", "\r\n"])
        for (const indent of ["", "  ", "\t"]) {
          const slash = "\\".repeat(depth);
          const inner = "\\".repeat(nested);
          const body = `x+${inner}[t${inner}]+y`;
          const token = `${slash}[${eol}${body}${eol}${indent}${slash}]${eol}`;
          expect(tokenizeMathBlock(token + "next paragraph")).toEqual({ raw: token, source: body });
        }
});

test("soft OCR wraps and missing spaces between sentences do not split abbreviations or decimals", () => {
  for (const title of ["Dr.", "Mr.", "Ms."])
    for (const decimal of ["3.14", "0.25", "42.0"]) {
      for (const gap of ["", " ", "\n"])
        for (const wordGap of [" ", "\n"]) {
          const sentence = `${title} Smith read ${decimal} cases.`;
          expect(
            splitLearningSentences(
              sentence.replace("read ", "read" + wordGap) + gap + "Next comes more.",
            ),
          ).toEqual([sentence, "Next comes more."]);
        }
    }
});

test("edits in a recovered lesson draft override provider text and flags under the stable local ID", () => {
  const session = createEnglishLessonSession({
    id: "lesson",
    scenario: "cafe",
    providerProfileId: "provider",
    plan: createStaticLessonPlan("cafe"),
    replayExpressionIds: [],
    now,
  });
  for (const selected of [false, true])
    for (const markedImportant of [false, true])
      for (const english of ["Edited line.", "New words?", "Two words!"]) {
        const edit = {
          localId: "core-1",
          english,
          translation: "译文",
          type: "sentence" as const,
          source: "new_lesson" as const,
          completed: true,
          selected,
          markedImportant,
          promptLevel: "full" as const,
        };
        expect(
          createCardCandidates({
            ...session,
            completedExpressionIds: ["core-1"],
            reviewDraft: [edit],
          }),
        ).toEqual([
          expect.objectContaining({ localId: "core-1", english, selected, markedImportant }),
        ]);
      }
});

test("repeated variants of an accepted phrase from one resource count as one encounter", () => {
  const forms = ["I figure out the answer.", "She figures it out.", "We figured it out."];
  for (const one of forms)
    for (const two of forms)
      for (const three of forms) {
        let cards: ReturnType<typeof upsertPhraseCard>["cards"] = [];
        for (const [sentence, resourceId] of [
          [one, "a"],
          [two, "a"],
          [three, "b"],
        ] as const) {
          const found = extractPhraseCandidates(sentence).find(
            (x) => x.canonicalText === "figure out",
          );
          expect(found).toBeDefined();
          cards = upsertPhraseCard(cards, { ...found!, sourceResourceId: resourceId }, now).cards;
        }
        expect(cards).toHaveLength(1);
        expect(cards[0]).toMatchObject({ canonicalText: "figure out", encounterCount: 2 });
      }
});

test("subtitle translations follow sentence content, not recycled caption indexes after replacement", () => {
  const seeded = seedLearningSnapshot(createInitialLearningSnapshot(), now);
  const resource = seeded.resources[0]!;
  const template = resource.sentences[0]!;
  for (const size of [1, 2, 3])
    for (let mask = 0; mask < 1 << size; mask++) {
      const original = Array.from({ length: size }, (_, i) => ({
        ...template,
        id: `${resource.id}-caption-${i + 1}`,
        order: i + 1,
        text: `Old words ${i}.`,
        translation: null,
      }));
      const snapshot = {
        ...seeded,
        resources: [{ ...resource, sentences: original }],
        transcriptTracks: [],
      };
      const translated = applyLearningTranslations(
        snapshot,
        resource.id,
        original.map((s, i) => ({ sentenceId: s.id, translation: `原译文${i}` })),
        now,
      );
      const replacement = original.map((s, i) => ({
        ...s,
        text: mask & (1 << i) ? `New words ${i}.` : s.text,
      }));
      const replaced = { ...translated, resources: [{ ...resource, sentences: replacement }] };
      const changed = replacement.filter((_, i) => mask & (1 << i));
      expect(
        missingLearningTranslations(replaced, resource.id).map((s) => s.id),
        `size=${size}, mask=${mask}`,
      ).toEqual(changed.map((s) => s.id));
      const opened = openLearningResource(replaced, resource.id, now);
      expect(opened.resources[0]?.sentences.map((s) => s.translation)).toEqual(
        original.map((_, i) => (mask & (1 << i) ? null : `原译文${i}`)),
      );
    }
});

test("the in-app update check always reads one public release asset and only offers newer builds", async () => {
  const endpoint = "https://github.com/xhslam/Mira/releases/latest/download/Mira-Update.json";
  try {
    for (const published of [1, 2, 100007, 999999999])
      for (const installed of [0, 1, published - 1, published, published + 1]) {
        const download = vi
          .fn()
          .mockResolvedValue(Response.json({ build: published, sha256: "a".repeat(64) }));
        vi.stubGlobal("fetch", download);
        const release = await checkAndroidRelease(installed);
        expect(download.mock.calls).toEqual([[endpoint, undefined]]);
        expect(release?.build ?? null).toBe(published > installed ? published : null);
      }
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a translation completing after replacement only updates still-matching requested captions", () => {
  const seeded = seedLearningSnapshot(createInitialLearningSnapshot(), now);
  const resource = seeded.resources[0]!;
  const original = resource.sentences.map((s) => ({ ...s, translation: null }));
  const requested = original.map((s, i) => ({
    sentenceId: s.id,
    sourceText: s.text,
    translation: `result ${i}`,
  }));
  for (let mask = 0; mask < 1 << original.length; mask++) {
    const replacement = original.map((s, i) => ({
      ...s,
      text: mask & (1 << i) ? `Replacement ${i}` : s.text,
    }));
    const responseTime = {
      ...seeded,
      resources: [{ ...resource, sentences: replacement }],
      transcriptTracks: [],
    };
    const next = applyLearningTranslations(responseTime, resource.id, requested, now);
    if (mask === (1 << original.length) - 1) expect(next).toBe(responseTime);
    expect(next.resources[0]?.sentences.map((s) => s.translation)).toEqual(
      original.map((_, i) => (mask & (1 << i) ? null : `result ${i}`)),
    );
    expect(next.translations.map((s) => s.sourceText)).toEqual(
      original.filter((_, i) => !(mask & (1 << i))).map((s) => s.text),
    );
  }

  // An old track can still own the submitted source while the resource projection has been replaced.
  const track = {
    id: "old",
    resourceId: resource.id,
    label: "Original",
    language: "en",
    source: "manual" as const,
    isPrimary: true,
    sentences: original,
    createdAt: now,
    updatedAt: now,
  };
  const replaced = {
    ...seeded,
    resources: [{ ...resource, sentences: original.map((s) => ({ ...s, text: "Changed." })) }],
    transcriptTracks: [track],
  };
  const next = applyLearningTranslations(replaced, resource.id, requested, now);
  expect(next.resources[0]?.sentences.every((s) => s.translation === null)).toBe(true);
  expect(next.transcriptTracks[0]?.sentences.map((s) => s.translation)).toEqual(
    requested.map((u) => u.translation),
  );
});
