import type { Token, Tokens } from "marked";
import { parseRichText } from "./rich-text";

// Parse a bounded sample *before* truncating display text so Markdown around the
// visible excerpt (notably a link destination) is still available to the lexer.
export const CONVERSATION_PREVIEW_SOURCE_LIMIT = 4096;
const PREVIEW_LIMIT = 240;

// GFM can treat balanced emphasis around a quoted CJK phrase as ordinary text
// when the closing marker directly precedes another Han character. In previews
// only, handle this narrow case after tokenization; escaped syntax and code
// tokens stay literal.
const QUOTED_CJK_EMPHASIS =
  /(\*{1,3}|_{1,3})(“\p{Script=Han}[^“”*\r\n]*”|「\p{Script=Han}[^「」*\r\n]*」)\1(?=\p{Script=Han})/gu;

function asText(tokens: readonly Token[], separator = "", depth = 0): string {
  if (depth > 16) return "";
  const nested = (children: readonly Token[], between = "") => asText(children, between, depth + 1);
  return tokens
    .map((token) => {
      switch (token.type) {
        case "space":
        case "br":
          return " ";
        case "hr":
        case "html":
        case "checkbox":
        case "def":
          return "";
        case "list":
          return (token as Tokens.List).items.map((item) => nested(item.tokens, " ")).join(" ");
        case "table": {
          const { header, rows } = token as Tokens.Table;
          return [header, ...rows]
            .flat()
            .map((cell) => nested(cell.tokens))
            .join(" ");
        }
        default:
          if ("tokens" in token && Array.isArray(token.tokens))
            return nested(token.tokens as Token[], token.type === "blockquote" ? " " : "");
          if (!("text" in token)) return "";
          const text = String(token.text);
          return token.type === "text" ? text.replace(QUOTED_CJK_EMPHASIS, "$2") : text;
      }
    })
    .join(separator);
}

export function conversationPreview(source: string, role: string | null): string {
  const sample = source.slice(0, CONVERSATION_PREVIEW_SOURCE_LIMIT * 2);
  let text = sample;
  if (role === "assistant") {
    try {
      text = asText(parseRichText(sample), " ");
    } catch {
      // Preview extraction must never prevent a conversation list from loading.
      text = "";
    }
  }
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, PREVIEW_LIMIT).join("");
}
