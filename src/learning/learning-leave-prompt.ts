import { Alert, Platform } from "react-native";

/** Cancel, dismiss, and Android Back all leave the draft on screen. */
export function confirmDiscardLearningDraft(message: string): Promise<boolean> | boolean {
  if (Platform.OS === "web") {
    return typeof globalThis.confirm === "function" && globalThis.confirm(message);
  }
  return new Promise((resolve) => {
    Alert.alert(
      "放弃未保存的内容？",
      message,
      [
        { text: "继续编辑", style: "cancel", onPress: () => resolve(false) },
        { text: "放弃并离开", style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
