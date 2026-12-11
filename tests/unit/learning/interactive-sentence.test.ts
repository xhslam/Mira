import { createRequire } from "node:module";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { parseSentenceComponents } from "../../../src/learning/domain/analysis/sentence-components";
import { practiceSentencePieces } from "../../../src/learning/domain/analysis/sentence-spacing";
import { splitLearningSentences } from "../../../src/learning/enjoy-player-domain";
import { InteractiveSentence } from "../../../src/learning/presentation/transcript/interactive-sentence";

const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server") as {
  renderToStaticMarkup(node: ReactNode): string;
};

vi.mock("react-native", () => ({
  Text: ({
    children,
    accessibilityRole,
    style,
  }: {
    children: ReactNode;
    accessibilityRole?: string;
    style?: { color: string };
  }) => createElement("span", { role: accessibilityRole, style }, children),
}));

describe("single-sentence practice word spacing", () => {
  const purchase = "I purchased from your online store last week.";
  const fault =
    "To be specific, the watch stopped working properly just three days after I started using it, with the screen frequently freezing and the battery draining unusually fast.";

  it("keeps ordinary and pasted word-break spaces during split and display", () => {
    const input =
      "I purchased\u200bfrom your online store last week. To be specific, the watch stopped working properly just three days after I\u200bstarted using it, with the\u200bscreen frequently freezing and the battery draining unusually fast.";
    expect(splitLearningSentences(input)).toEqual([purchase, fault]);
    for (const text of splitLearningSentences(input)) {
      const html = renderToStaticMarkup(
        createElement(InteractiveSentence, {
          text,
          components: [],
          dark: true,
          style: undefined,
          onWordPress: vi.fn(),
        }),
      );
      expect(html.replace(/<[^>]+>/gu, "")).toBe(text);
      expect(html).not.toMatch(/<span> +<\/span>/u);
    }
  });

  it("keeps whitespace at a grammar color boundary on a saved cue", () => {
    const text = "I purchased\u200bfrom your online store last week.";
    const components = parseSentenceComponents(
      [
        { text: "I ", role: "subject" },
        { text: "purchased", role: "predicate" },
        { text: "\u200b", role: "other" },
        { text: "from your online store last week.", role: "adverbial" },
      ],
      text,
    );
    expect(components).toHaveLength(4);
    const html = renderToStaticMarkup(
      createElement(InteractiveSentence, {
        text,
        components,
        dark: false,
        style: undefined,
        onWordPress: vi.fn(),
      }),
    );
    expect(html.replace(/<[^>]+>/gu, "")).toBe(purchase);
    expect(html).toContain('style="color:#B44336">purchased</span> <span');
  });

  it.each([
    ["It is these problems that have caused me a great deal of inconvenience.", "is", "these"],
    ["about the smart watch I purchased from your online store last week.", "purchased", "from"],
  ])("renders corrected %s as distinct tappable words", (text, left, right) => {
    const html = renderToStaticMarkup(
      createElement(InteractiveSentence, {
        text,
        components: [],
        dark: false,
        style: undefined,
        onWordPress: vi.fn(),
      }),
    );
    expect(html.replace(/<[^>]+>/gu, "")).toBe(text);
    expect(html).toContain(`role="button">${left} </span><span role="button">${right} `);
  });

  it("puts following whitespace in the same tappable fragment without changing lookup terms", () => {
    expect(practiceSentencePieces("I started using it,")).toEqual([
      { display: "I ", word: "I" },
      { display: "started ", word: "started" },
      { display: "using ", word: "using" },
      { display: "it", word: "it" },
      { display: ",", word: null },
    ]);
    expect(practiceSentencePieces("I’m using state-of-the-art software.")[2]).toEqual({
      display: "state-of-the-art ",
      word: "state-of-the-art",
    });
  });

  it("does not guess missing spaces in legitimate words, joiners or non-Latin content", () => {
    expect(
      splitLearningSentences("Something from my iPhone. A\u200dB. 字\u200b幕。 Don't forget."),
    ).toEqual(["Something from my iPhone.", "A\u200dB.", "字\u200b幕。", "Don't forget."]);
  });
});
