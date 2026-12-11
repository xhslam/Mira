import { Fragment } from "react";
import { Text, type StyleProp, type TextStyle } from "react-native";
import {
  SENTENCE_ROLE_COLORS,
  type SentenceComponent,
} from "../../domain/analysis/sentence-components";
import {
  normalizeEnglishWordSeparators,
  practiceSentencePieces,
} from "../../domain/analysis/sentence-spacing";

function visibleSpans(text: string, components: readonly SentenceComponent[]) {
  const display = normalizeEnglishWordSeparators(text);
  if (!components.length) return [{ text: display, role: "other" as const }];
  let cursor = 0;
  return components.map(({ text: original, role }) => {
    const end = cursor + original.length;
    const surface = display.slice(cursor, end);
    cursor = end;
    return { text: surface, role };
  });
}

export function InteractiveSentence({
  text,
  components,
  dark,
  style,
  onWordPress,
}: Readonly<{
  text: string;
  components: readonly SentenceComponent[];
  dark: boolean;
  style: StyleProp<TextStyle>;
  onWordPress: (word: string) => void;
}>) {
  // Project only for rendering; existing saved resources keep their source text,
  // fingerprints, offsets and ids. Separator normalization is length preserving.
  const spans = visibleSpans(text, components);
  return (
    <Text style={style}>
      {spans.flatMap((span, spanIndex) => {
        const color =
          span.role === "other" ? undefined : SENTENCE_ROLE_COLORS[span.role][dark ? 1 : 0];
        return practiceSentencePieces(span.text).map(({ display: piece, word }, index) => {
          const key = `${spanIndex}-${index}`;
          if (!word) {
            // An isolated whitespace leaf needs no styled/accessibility boundary.
            return color && /\S/u.test(piece) ? (
              <Text key={key} style={{ color }}>
                {piece}
              </Text>
            ) : (
              <Fragment key={key}>{piece}</Fragment>
            );
          }
          return (
            <Text
              key={key}
              style={color ? { color } : undefined}
              onPress={() => onWordPress(word)}
              accessibilityRole="button"
            >
              {piece}
            </Text>
          );
        });
      })}
    </Text>
  );
}
