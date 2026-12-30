import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowLeft, BookOpen, ChevronRight, Plus, Trash2 } from "lucide-react-native";
import * as DocumentPicker from "expo-document-picker";
import type { AppServices } from "../../app/app-services";
import type { Theme } from "../../app/theme";
import { BookReaderScreen, formatReadingTime } from "./book-reader-screen";
import {
  defaultReaderSettings,
  localReadingDay,
  progressPercent,
  type ReaderSettings,
} from "./book-domain";
import {
  allReadingMs,
  importBook,
  listBooks,
  loadReaderSettings,
  removeBook,
  todayReadingMs,
  type Book,
} from "./book-store";

export function BookShelf({
  visible,
  onClose,
  services,
  theme,
}: {
  visible: boolean;
  onClose: () => void;
  services: AppServices;
  theme: Theme;
}) {
  const [books, setBooks] = useState<Book[]>([]);
  const [settings, setSettings] = useState<ReaderSettings>(defaultReaderSettings);
  const [selected, setSelected] = useState<Book | null>(null);
  const [today, setToday] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const running = useRef(false);
  const epoch = useRef(0);
  const refresh = useCallback((clearError = true) => {
    const token = ++epoch.current;
    setLoading(true);
    if (clearError) setError("");
    void Promise.all([
      listBooks(),
      todayReadingMs(localReadingDay()),
      allReadingMs(),
      loadReaderSettings(),
    ])
      .then(([items, day, sum, prefs]) => {
        if (token === epoch.current) {
          setBooks(items);
          setToday(day);
          setTotal(sum);
          setSettings(prefs);
        }
      })
      .catch((reason) => {
        if (token === epoch.current)
          setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (token === epoch.current) setLoading(false);
      });
  }, []);
  const invalidateRefresh = useCallback(() => {
    epoch.current++;
  }, []);
  useEffect(() => {
    let active = true;
    if (visible && !selected)
      void Promise.resolve().then(() => {
        if (active) refresh();
      });
    return () => {
      active = false;
      invalidateRefresh();
    };
  }, [visible, selected, refresh, invalidateRefresh]);
  function back() {
    if (running.current) return;
    if (selected) {
      setSelected(null);
    } else onClose();
  }
  async function pick() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          "application/pdf",
          "application/epub+zip",
          "application/octet-stream",
          "application/zip",
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled) return;
      const file = result.assets[0];
      if (!file) throw new Error("未选择文件。");
      const book = await importBook(file);
      setSelected(book);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function confirmDelete(book: Book) {
    Alert.alert(
      "移出书架？",
      "只删除 Mira 导入的书籍副本和其阅读位置、书签，不会删除原文件。累计阅读时间保留。",
      [
        { text: "取消", style: "cancel" },
        {
          text: "移出",
          style: "destructive",
          onPress: () => {
            void removeBook(book)
              .then(() => refresh())
              .catch((reason) =>
                setError(reason instanceof Error ? reason.message : String(reason)),
              );
          },
        },
      ],
    );
  }
  const colors = theme.colors;
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={back}
    >
      {selected ? (
        <BookReaderScreen
          key={selected.id}
          book={selected}
          initialSettings={settings}
          services={services}
          onClose={back}
        />
      ) : (
        <SafeAreaView
          edges={["top", "bottom", "left", "right"]}
          style={[styles.root, { backgroundColor: colors.canvas }]}
        >
          <View style={styles.top}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="返回学习资料库"
              onPress={back}
              disabled={busy}
              style={styles.icon}
            >
              <ArrowLeft size={23} color={colors.text} />
            </Pressable>
            <Text style={[styles.topTitle, { color: colors.text }]}>书架</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="导入 PDF EPUB"
              onPress={() => void pick()}
              disabled={busy}
              style={[styles.import, { backgroundColor: colors.text }]}
            >
              <Plus size={18} color={colors.canvas} />
              <Text style={{ color: colors.canvas, fontWeight: "600" }}>导入</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.shelf} keyboardShouldPersistTaps="handled">
            <View style={styles.intro}>
              <Text style={[styles.eyebrow, { color: colors.mutedText }]}>阅读 · 慢一点</Text>
              <Text style={[styles.headline, { color: colors.text }]}>今天，读几页。</Text>
              <View style={styles.stats}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.statNumber, { color: colors.text }]}>
                    {formatReadingTime(today)}
                  </Text>
                  <Text style={[styles.statLabel, { color: colors.mutedText }]}>今日阅读</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.statNumber, { color: colors.text }]}>
                    {formatReadingTime(total)}
                  </Text>
                  <Text style={[styles.statLabel, { color: colors.mutedText }]}>累计阅读</Text>
                </View>
              </View>
            </View>
            {busy ? (
              <View style={styles.status}>
                <ActivityIndicator color={colors.accent} />
                <Text style={{ color: colors.mutedText }}>正在导入书籍…</Text>
              </View>
            ) : null}
            {error ? (
              <Pressable onPress={() => setError("")} style={styles.status}>
                <Text style={{ color: colors.text, lineHeight: 22 }}>{error}</Text>
              </Pressable>
            ) : null}
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              我的书籍{" "}
              <Text style={{ color: colors.mutedText, fontWeight: "400", fontSize: 14 }}>
                {books.length}
              </Text>
            </Text>
            {loading && !books.length ? (
              <ActivityIndicator color={colors.accent} />
            ) : !books.length ? (
              <View style={styles.empty}>
                <BookOpen color={colors.mutedText} size={40} strokeWidth={1.2} />
                <Text style={{ color: colors.text, fontSize: 20, fontWeight: "600" }}>
                  从第一本书开始
                </Text>
                <Text style={{ color: colors.mutedText, textAlign: "center", lineHeight: 23 }}>
                  EPUB 排版阅读，PDF 提取文字与扫描件 OCR。导入后支持离线阅读，进度自动保存。
                </Text>
                <Pressable
                  onPress={() => void pick()}
                  disabled={busy}
                  style={[styles.import, { backgroundColor: colors.text, marginTop: 10 }]}
                >
                  <Plus color={colors.canvas} size={18} />
                  <Text style={{ color: colors.canvas }}>选择电子书</Text>
                </Pressable>
              </View>
            ) : (
              books.map((book, index) => {
                const percent = progressPercent(book.page, book.fraction, book.pageCount);
                const cover = ["#406E65", "#9F674B", "#5D6674", "#716344"][index % 4] ?? "#406E65";
                return (
                  <View key={book.id} style={styles.bookRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={"阅读 " + book.title}
                      onPress={() => setSelected(book)}
                      style={styles.bookMain}
                    >
                      <View style={[styles.cover, { backgroundColor: cover }]}>
                        <BookOpen color="#F4EEE5" size={22} strokeWidth={1.4} />
                        <Text style={styles.coverText}>{book.format.toUpperCase()}</Text>
                      </View>
                      <View style={{ flex: 1, gap: 7 }}>
                        <Text numberOfLines={2} style={[styles.bookTitle, { color: colors.text }]}>
                          {book.title}
                        </Text>
                        <Text numberOfLines={1} style={{ color: colors.mutedText, fontSize: 12 }}>
                          {book.author ? book.author + " · " : ""}
                          {formatReadingTime(book.activeMs)}
                        </Text>
                        <View
                          style={{
                            height: 3,
                            backgroundColor: colors.borderSubtle,
                            borderRadius: 3,
                            overflow: "hidden",
                          }}
                        >
                          <View
                            style={{
                              width: `${percent}%`,
                              height: 3,
                              backgroundColor: colors.accent,
                            }}
                          />
                        </View>
                        <Text style={{ color: colors.mutedText, fontSize: 11 }}>
                          {Math.floor(percent * 10) / 10}% · {book.page + 1}/{book.pageCount}
                        </Text>
                      </View>
                      <ChevronRight color={colors.mutedText} size={17} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={"移出 " + book.title}
                      onPress={() => confirmDelete(book)}
                      style={styles.delete}
                    >
                      <Trash2 color={colors.mutedText} size={17} />
                    </Pressable>
                  </View>
                );
              })
            )}
          </ScrollView>
        </SafeAreaView>
      )}
    </Modal>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, minHeight: 64, gap: 7 },
  icon: { minWidth: 40, minHeight: 46, alignItems: "center", justifyContent: "center" },
  topTitle: { fontSize: 19, fontWeight: "600", flex: 1 },
  import: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  shelf: {
    paddingHorizontal: 24,
    paddingBottom: 32,
    maxWidth: 700,
    width: "100%",
    alignSelf: "center",
  },
  intro: { paddingTop: 22, paddingBottom: 29, gap: 10 },
  eyebrow: { fontSize: 12, letterSpacing: 2 },
  headline: { fontSize: 34, fontWeight: "600", letterSpacing: -0.7 },
  stats: { flexDirection: "row", gap: 20, marginTop: 18 },
  statNumber: { fontSize: 24, fontWeight: "600" },
  statLabel: { fontSize: 12, marginTop: 6 },
  sectionTitle: { fontSize: 20, fontWeight: "600", marginBottom: 12 },
  bookRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10 },
  bookMain: { flexDirection: "row", alignItems: "center", gap: 15, flex: 1 },
  cover: {
    width: 62,
    height: 88,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  coverText: { fontSize: 10, color: "#F4EEE5", letterSpacing: 1 },
  bookTitle: { fontSize: 16, fontWeight: "600", lineHeight: 21 },
  delete: { width: 36, height: 48, alignItems: "center", justifyContent: "center" },
  empty: { paddingVertical: 38, alignItems: "center", gap: 14 },
  status: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
});
