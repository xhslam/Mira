import { describe, expect, it } from "vitest";
import {
  advanceAfterFeedback,
  beginSpeaking,
  commitSpeakingAnswer,
  createSpeakingRun,
  cueCardFor,
  FEEDBACK_INSTRUCTIONS,
  feedbackEvidence,
  feedbackPrompt,
  finishSpeaking,
  followUpPrompt,
  followUpSource,
  localFollowUp,
  MAX_ANSWER_LENGTH,
  MONOLOGUE_MS,
  parseFollowUp,
  parseSpeakingIssues,
  prepareSpeaking,
  presentFollowUp,
  PREPARE_MS,
  secondsRemaining,
  selectEnglishVoice,
  type SpeakingMode,
  type SpeakingRun,
} from "../../../src/learning/speaking/speaking-practice";

const START = 50_000;

function say(run: SpeakingRun, text: string): SpeakingRun {
  const speaking = beginSpeaking(run, START);
  expect(speaking.step.kind).toBe("speaking");
  const captured = finishSpeaking(speaking, START + 13_000);
  return commitSpeakingAnswer(captured, text, "typed");
}

function answerThree(run: SpeakingRun): SpeakingRun {
  for (let index = 0; index < 3; index += 1) {
    expect(run.step).toEqual({ kind: "next-question", index });
    const question = localFollowUp(run);
    expect(question).not.toBeNull();
    expect(followUpSource(run)).toContain(question!.anchor);
    expect(JSON.parse(followUpPrompt(run))).toMatchObject({
      step: index + 1,
      latestAnswer: followUpSource(run),
      asked: run.followups.map((item) => item.question.text),
    });
    const withQuestion = presentFollowUp(run, question!);
    expect(withQuestion.step).toMatchObject({ kind: "followup", index, question });
    expect(presentFollowUp(withQuestion, question!)).toBe(withQuestion);
    run = say(withQuestion, `I disagree for reason ${index}. Our team tried option ${index}.`);
  }
  expect(run.followups).toHaveLength(3);
  expect(new Set(run.followups.map((item) => item.question.text)).size).toBe(3);
  return run;
}

describe("speaking practice", () => {
  it.each(["daily", "interview"] as const)(
    "uses two attempts on one %s card and asks exactly three sequential grounded questions",
    (mode) => {
      const card = cueCardFor(mode, 37);
      const initial = createSpeakingRun(mode, card, "私有的中文准备");
      expect(initial.step).toEqual({ kind: "prepare", attempt: 1, deadline: null });
      expect(beginSpeaking(initial, START)).toBe(initial);
      const prepared = prepareSpeaking(initial, START);
      expect(prepared.step).toEqual({ kind: "prepare", attempt: 1, deadline: START + PREPARE_MS });
      expect(prepareSpeaking(prepared, START + 50)).toBe(prepared);
      const first = say(prepared, "I repaired a broken bicycle in the rain.");
      expect(first.step).toEqual({ kind: "feedback", attempt: 1 });
      const retry = advanceAfterFeedback(first);
      expect(retry.card).toBe(card);
      expect(retry.step).toEqual({ kind: "prepare", attempt: 2, deadline: null });
      const second = say(prepareSpeaking(retry, START), "The hardest part was finding a pump.");
      expect(second.step).toEqual({ kind: "feedback", attempt: 2 });
      expect(feedbackPrompt(second)).not.toContain("私有的中文准备");
      expect(feedbackEvidence(second)).toEqual(["The hardest part was finding a pump."]);
      const finished = answerThree(advanceAfterFeedback(second));
      expect(finished.step.kind).toBe("done");
      expect(finished.attempts).toHaveLength(2);
      expect(presentFollowUp(finished, finished.followups[0]!.question)).toBe(finished);
      expect(beginSpeaking(finished, START)).toBe(finished);
    },
  );

  it("runs an examiner-style weekly mock before showing any coaching", () => {
    let run = createSpeakingRun("mock", cueCardFor("mock", 5));
    for (let question = 0; question < 3; question++) {
      expect(run.step).toMatchObject({ kind: "warmup", index: question });
      run = say(run, `My own detail ${question}.`);
    }
    expect(run.step).toEqual({ kind: "prepare", attempt: 1, deadline: null });
    run = say(prepareSpeaking(run, START), "The hardest part was finding a pump.");
    expect(run.step).toEqual({ kind: "next-question", index: 0 });
    run = answerThree(run);
    expect(run.step).toEqual({ kind: "feedback", attempt: 1 });
    expect(run.attempts).toHaveLength(1);
    expect(feedbackEvidence(run)).toHaveLength(7);
    expect(advanceAfterFeedback(run).step.kind).toBe("done");
  });

  it("uses real bounded deadlines instead of trusting interval callback counts", () => {
    const initial = createSpeakingRun("daily", cueCardFor("daily", 1));
    const prep = prepareSpeaking(initial, START);
    const current = beginSpeaking(prep, START + 80_000);
    const deadline = START + 80_000 + MONOLOGUE_MS;
    expect(current.step).toMatchObject({ kind: "speaking", deadline });
    expect(secondsRemaining(deadline, deadline - 1001)).toBe(2);
    expect(secondsRemaining(deadline, deadline - 1)).toBe(1);
    expect(secondsRemaining(deadline, deadline - MONOLOGUE_MS - 5000)).toBe(120);
    expect(secondsRemaining(deadline, deadline + 999_999)).toBe(0);
    for (const [end, elapsedMs, expired] of [
      [START, 0, false],
      [deadline - 10_000, MONOLOGUE_MS - 10_000, false],
      [deadline, MONOLOGUE_MS, true],
      [deadline + 1_000_000, MONOLOGUE_MS, true],
    ] as const) {
      const result = finishSpeaking(current, end);
      expect(result.step).toMatchObject({ kind: "capture", elapsedMs, expired });
      expect(finishSpeaking(result, end + 1)).toBe(result);
      expect(commitSpeakingAnswer(result, "   ", "typed")).toBe(result);
      expect(commitSpeakingAnswer(result, "X".repeat(MAX_ANSWER_LENGTH + 1), "typed")).toBe(result);
    }
  });

  it("filters hallucinated anchors, duplicates and multi-question responses", () => {
    const run = advanceAfterFeedback(
      say(
        prepareSpeaking(
          advanceAfterFeedback(
            say(
              prepareSpeaking(createSpeakingRun("daily", cueCardFor("daily", 1)), START),
              "I was late.",
            ),
          ),
          START,
        ),
        "Our old train broke down.",
      ),
    );
    const source = followUpSource(run)!;
    expect(parseFollowUp('{"anchor":"taxi","question":"Why?"}', source)).toBeNull();
    expect(parseFollowUp('{"anchor":"old train","question":"Why? What then?"}', source)).toBeNull();
    expect(parseFollowUp('{"anchor":"old train","question":"Why not try a bus?"}', source)).toEqual(
      {
        anchor: "old train",
        text: "Why not try a bus?",
        origin: "coach",
      },
    );
    const local = localFollowUp(run)!;
    expect(presentFollowUp(run, { ...local, anchor: "taxi" })).toBe(run);
    const next = say(presentFollowUp(run, local), "The bus had no space.");
    expect(presentFollowUp(next, { ...local, anchor: "no space" })).toBe(next);
    expect(localFollowUp(next)?.anchor).toContain("no space");
  });

  it("shows up to three grounded text issues and rejects unsupported scoring or audio claims", () => {
    const transcripts = ["I go there last week.", "It was very good."];
    const issue = {
      area: "grammar",
      quote: "go there last week",
      priority: "时间标记和时态不一致。",
      drill: "把 go 改成 went。",
    };
    const check = (payload: unknown) => parseSpeakingIssues(JSON.stringify(payload), transcripts);
    expect(check({ issues: [] })).toEqual([]);
    expect(check({ issues: [issue] })).toEqual([issue]);
    expect(check({ issues: [{ ...issue, quote: "it is raining" }] })).toBeNull();
    expect(check({ issues: [{ ...issue, area: "pronunciation" }] })).toBeNull();
    expect(check({ issues: [{ ...issue, priority: "Band 8.5 pronunciation" }] })).toBeNull();
    expect(check({ issues: [issue, issue, issue, issue] })).toBeNull();
    expect(FEEDBACK_INSTRUCTIONS).toContain("never audio");
  });

  it("selects a real installed British English voice first, then actual English, never fabricates a voice", () => {
    const us = { language: "en-US", identifier: "a" };
    const gb = { language: "en_GB", identifier: "b" };
    const chinese = { language: "zh-CN", identifier: "c" };
    expect(selectEnglishVoice([us, gb, chinese])).toBe(gb);
    expect(selectEnglishVoice([us, chinese])).toBe(us);
    expect(selectEnglishVoice([chinese])).toBeNull();
    expect(selectEnglishVoice([])).toBeNull();
  });

  it("rotates practical, non-scripted cue cards and keeps STAR prompts for interview stories", () => {
    for (const mode of ["daily", "mock", "interview"] as readonly SpeakingMode[]) {
      const cards = Array.from({ length: 7 }, (_, i) => cueCardFor(mode, i));
      expect(new Set(cards).size).toBeGreaterThan(1);
      for (const card of cards) expect(card.cues).toHaveLength(4);
      expect(cueCardFor(mode, -1)).toBeDefined();
    }
    expect(cueCardFor("interview", 0).cues.join(" ")).toMatch(
      /Situation:.*Task:.*Action:.*Result:/u,
    );
  });
});
