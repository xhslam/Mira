import { describe, expect, test } from "vitest";

import { conversationPreview } from "../../../src/ai/conversation-preview";

describe("one-line Agent conversation previews", () => {
  test("keeps readable text, not Markdown delimiters or hidden link targets", () => {
    const source =
      "## 先给结论\n\n> 保留 **重点**和*强调*、~~旧说法~~。\n\n" +
      "- [查看说明](https://example.com/private-details)\n" +
      "- `code_*()` 和 ![配图](https://example.com/image.png)";
    expect(conversationPreview(source, "assistant")).toBe(
      "先给结论 保留 重点和强调、旧说法。 查看说明 code_*() 和 配图",
    );
  });

  test("handles code blocks, list checkboxes, tables and unfinished streamed fences", () => {
    expect(
      conversationPreview(
        "- [x] Done\n\n| Key | Value |\n| --- | --- |\n| a | b |\n\n```ts\nlet x = 1",
        "assistant",
      ),
    ).toBe("Done Key Value a b let x = 1");
  });

  test("parses syntax beyond the 240-character display boundary before truncating", () => {
    const intro = "A".repeat(232);
    const source = intro + " [阅读说明](https://example.com/" + "x".repeat(256) + ") **more**";
    expect(conversationPreview(source, "assistant")).toBe(intro + " 阅读说明 mo");
    expect(conversationPreview("😀".repeat(250), "assistant")).toBe("😀".repeat(240));
  });

  test("does not strip literal symbols from a user message or invent text for an empty preview", () => {
    expect(conversationPreview("  C++  ## note\n **not markup here**  ", "user")).toBe(
      "C++ ## note **not markup here**",
    );
    expect(conversationPreview(String.raw`A \* B and foo_bar`, "assistant")).toBe(
      "A * B and foo_bar",
    );
    expect(conversationPreview("  \n---\n\n  ", "assistant")).toBe("");
  });
});
