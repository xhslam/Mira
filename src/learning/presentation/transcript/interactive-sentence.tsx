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
  const display = normalizeEnglishWordSeparators(text);
  let cursor = 0;
  const spans = components.length ? components : [{ text, role: "other" as const }];
  return (
    <Text style={style}>
      {spans.flatMap((span, spanIndex) => {
        const surface = display.slice(cursor, cursor + span.text.length);
        cursor += span.text.length;
        const color =
          span.role === "other" ? undefined : SENTENCE_ROLE_COLORS[span.role][dark ? 1 : 0];
        return practiceSentencePieces(surface).map(({ display: piece, word }, index) => {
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
