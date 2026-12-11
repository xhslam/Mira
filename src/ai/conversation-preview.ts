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
        case "image": {
          const image = token as Tokens.Image;
          return (image.tokens?.length ? nested(image.tokens) : image.text) || "[图片]";
        }
        case "html":
          return /^<br\s*\/?\s*>$/i.test(token.raw) ? " " : "";
        case "hr":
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

/** SQL reads one extra code point so a hard source boundary isn't mistaken for end-of-message. */
function sampleSource(source: string): { text: string; clipped: boolean } {
  if (source.length <= CONVERSATION_PREVIEW_SOURCE_LIMIT) return { text: source, clipped: false };
  let end = 0;
  for (let i = 0; i < CONVERSATION_PREVIEW_SOURCE_LIMIT && end < source.length; i++) {
    end += source.codePointAt(end)! > 0xffff ? 2 : 1;
  }
  return { text: source.slice(0, end), clipped: end < source.length };
}

function endsWithExplicitLink(tokens: readonly Token[], ending: string, depth = 0): boolean {
  const last = tokens[tokens.length - 1];
  if (!last || depth > 16) return false;
  if (last.type === "link" || last.type === "image") {
    // If the sample cuts through an inline-code span, the lexer can see its
    // opening backticks as ordinary text. Don't reinterpret that code as a link.
    if (tokens.some((token) => token.type === "text" && /`/.test(token.raw))) return false;
    return /^!?\[/.test(last.raw) && last.raw.endsWith(ending);
  }
  if (last.type === "list")
    return endsWithExplicitLink(
      (last as Tokens.List).items.at(-1)?.tokens ?? [],
      ending,
      depth + 1,
    );
  return "tokens" in last && Array.isArray(last.tokens)
    ? endsWithExplicitLink(last.tokens as Token[], ending, depth + 1)
    : false;
}

function conversationalTokens(sample: string, clipped: boolean) {
  if (clipped) {
    // A link destination can be larger than our entire read budget. Complete it
    // for lexing only and accept that parse only when the lexer consumes the
    // synthetic suffix as an actual explicit link/image, not user-visible text.
    const marker = sample.lastIndexOf("](");
    if (marker !== -1) {
      const tail = sample.slice(marker + 2);
      if (/^<?(?:https?:\/\/|mailto:|\/)/i.test(tail) && !/\s/.test(tail)) {
        let balance = 0;
        let alreadyClosed = false;
        for (let i = 0; i < tail.length; i++) {
          if (tail[i] === "\\") i++;
          else if (tail[i] === "(") balance++;
          else if (tail[i] === ")" && --balance < 0) {
            alreadyClosed = true;
            break;
          }
        }
        // Bound suffix length even for malformed input; GFM doesn't need
        // balancing for a destination within angle brackets.
        if (!alreadyClosed && balance <= 16) {
          const ending =
            tail.startsWith("<") && !tail.includes(">") ? ">)" : ")".repeat(balance + 1);
          const completed = parseRichText(sample + ending);
          if (endsWithExplicitLink(completed, tail + ending)) return completed;
        }
      }
    }
  }
  return parseRichText(sample);
}

function clippedLine(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, PREVIEW_LIMIT).join("");
}

export function conversationPreview(source: string, role: string | null): string {
  const sample = sampleSource(source);
  if (role !== "assistant") return clippedLine(sample.text);
  try {
    // Complete prose blocks cannot pick up emphasis from later paragraphs.
    // Take that fast path only when it is already sufficient for the visible
    // line and cannot depend on later reference definitions, fences, or HTML.
    if (sample.text.length > 1024) {
      const cut = sample.text.indexOf("\n\n", 512);
      if (cut >= 0 && cut <= 896) {
        const prefix = sample.text.slice(0, cut + 2);
        if (!/[\x60<\[]|~{3}/.test(prefix)) {
          const line = clippedLine(asText(parseRichText(prefix), " "));
          if (Array.from(line).length === PREVIEW_LIMIT) return line;
        }
      }
    }
    return clippedLine(asText(conversationalTokens(sample.text, sample.clipped), " "));
  } catch {
    // A malformed preview must never prevent a conversation list from loading.
    return "";
  }
}

/** One LRU per store, never retained globally; at most one bounded SQL sample per entry. */
export function createConversationPreviewCache(
  project: typeof conversationPreview = conversationPreview,
  capacity = 128,
) {
  const entries = new Map<string, { source: string; role: string | null; preview: string }>();
  return (id: string, source: string, role: string | null): string => {
    const bounded = source.slice(0, (CONVERSATION_PREVIEW_SOURCE_LIMIT + 1) * 2);
    const existing = entries.get(id);
    if (existing) entries.delete(id); // refresh LRU even on a hit
    const entry =
      existing?.source === bounded && existing.role === role
        ? existing
        : { source: bounded, role, preview: project(bounded, role) };
    entries.set(id, entry);
    if (entries.size > capacity) entries.delete(entries.keys().next().value!);
    return entry.preview;
  };
}
