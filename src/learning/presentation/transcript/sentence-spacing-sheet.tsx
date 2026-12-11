import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Theme } from "../../../app/theme";
import { isSentenceSpacingRepair } from "../../domain/analysis/sentence-spacing-repair";

export function SentenceSpacingSheet({
  source,
  initial,
  theme,
  onClose,
  onApply,
  onUndo,
}: Readonly<{
  source: string;
  initial: string;
  theme: Theme;
  onClose: () => void;
  onApply: (text: string) => void;
  onUndo: () => void;
}>) {
  const [draft, setDraft] = useState(initial);
  const valid = draft !== initial && isSentenceSpacingRepair(source, draft);
  return (
    <Modal visible onRequestClose={onClose} animationType="slide">
      <SafeAreaView style={[styles.screen, { backgroundColor: theme.colors.canvas }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <Text accessibilityRole="header" style={[styles.title, { color: theme.colors.text }]}>
            修正词间空格
          </Text>
          <Text style={[styles.caption, { color: theme.colors.mutedText }]}>
            只补漏掉的英文词间空格。原句、译文、录音与学习记录都会保留。
          </Text>
          <Text style={[styles.label, { color: theme.colors.mutedText }]}>原句</Text>
          <Text selectable style={[styles.sample, { color: theme.colors.text }]}>
            {source}
          </Text>
          <Text style={[styles.label, { color: theme.colors.mutedText }]}>修正后的句子</Text>
          <TextInput
            accessibilityLabel="修正后的句子"
            value={draft}
            onChangeText={setDraft}
            multiline
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            maxLength={8000}
            style={[styles.input, { color: theme.colors.text, borderColor: theme.colors.divider }]}
          />
          {draft !== initial && !valid && draft !== source ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.caption, { color: theme.colors.text }]}
            >
              请只在粘连的单词之间补一个空格，不要改变字词、标点或已有空格。
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.action}>
              <Text style={{ color: theme.colors.text }}>取消</Text>
            </Pressable>
            {initial !== source ? (
              <Pressable accessibilityRole="button" onPress={onUndo} style={styles.action}>
                <Text style={{ color: theme.colors.text }}>恢复原文</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={!valid}
              onPress={() => onApply(draft)}
              style={[styles.action, { opacity: valid ? 1 : 0.45 }]}
            >
              <Text style={{ color: theme.colors.text }}>保存修正</Text>
            </Pressable>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 24, gap: 14 },
  title: { fontSize: 22, fontWeight: "700" },
  caption: { fontSize: 14, lineHeight: 20 },
  label: { fontSize: 13, fontWeight: "600" },
  sample: { fontSize: 17, lineHeight: 26 },
  input: {
    minHeight: 105,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 12,
    fontSize: 17,
    lineHeight: 26,
    textAlignVertical: "top",
  },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  action: { minHeight: 48, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
});
