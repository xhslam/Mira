import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  BookOpen,
  Captions,
  ChevronLeft,
  Headphones,
  PlusSquare,
  Search,
  Settings2,
  Languages,
} from "lucide-react-native";
import type { AppServices } from "./app-services";
import { useTheme, type Theme } from "./theme";
import { EnglishCoachScreen } from "./english-coach-screen";
import { SpeakingPracticeScreen } from "./speaking-practice-screen";
import { MiraSheet } from "./mira-controls";
import { createExpoLearningStore } from "../learning/expo-learning-store";
import { seedLearningSnapshot } from "../learning/learning-seed";
import { LibraryScreen } from "../learning/library-screen";
import { CraftScreen } from "../learning/craft-screen";
import {
  LearningHomeActions,
  LearningHomeScreen,
  LearningImportSheet,
} from "../learning/learning-home-screen";
import {
  isLearningMainSection,
  resolveLearningSurface,
  type LearningMainSection,
} from "../learning/learning-navigation";
import { learningPassage, openLearningResource } from "../learning/learning-session";
import { hasLearningSttKey, saveLearningSttKey } from "../learning/learning-stt";
import { hasLearningTtsKey, saveLearningTtsKey } from "../learning/learning-tts";
import { PracticeScreen } from "../learning/practice-screen";
import { PhraseMemoryScreen } from "../learning/phrase-memory-screen";
import { LearningResourceSearchSheet } from "../learning/learning-resource-search-sheet";
import { UrlImportScreen } from "../learning/url-import-screen";
import type { LearningResource, LearningSnapshot } from "../learning/learning-types";

import {
  createLearningTabGate,
  type LearningLeaveGuard,
} from "../learning/learning-tab-transition";
import { useAndroidBack } from "./use-android-back";

export function LearningScreen({
  services,
  renderBottomNavigation,
}: Readonly<{
  services: AppServices;
  renderBottomNavigation: (
    actions: ReactNode,
    requestExit: (leave: () => void) => void,
  ) => ReactNode;
}>) {
  const theme = useTheme();
  const styles = createStyles(theme);
  const store = useMemo(() => createExpoLearningStore(), []);
  const [snapshot, setSnapshot] = useState<LearningSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadRevision, setLoadRevision] = useState(0);
  const [showImportSheet, setShowImportSheet] = useState(false);
  const [showResourceSearch, setShowResourceSearch] = useState(false);
  const leaveGuardRef = useRef<LearningLeaveGuard | null>(null);
  const runTransition = useMemo(() => createLearningTabGate<LearningSnapshot>(), []);
  const latestSnapshot = useRef<LearningSnapshot | null>(null);
  function publishSnapshot(next: LearningSnapshot) {
    latestSnapshot.current = next;
    setSnapshot(next);
  }
  const [legacyCoach, setLegacyCoach] = useState(false);
  const [lastMainSection, setLastMainSection] = useState<LearningMainSection>("home");

  useEffect(() => {
    let cancelled = false;
    async function prepare() {
      try {
        await store.initialize();
        const loaded = await store.load();
        const seeded = seedLearningSnapshot(loaded, new Date().toISOString());
        if (seeded !== loaded) await store.save(seeded);
        if (!cancelled) publishSnapshot(seeded);
      } catch (reason) {
        if (!cancelled)
          setError(reason instanceof Error ? reason.message : "学习数据暂时无法载入。");
      }
    }
    void prepare();
    return () => {
      cancelled = true;
    };
  }, [store, loadRevision]);

  function retryLoad() {
    setError(null);
    setLoadRevision((revision) => revision + 1);
  }

  async function update(next: LearningSnapshot) {
    publishSnapshot(next);
    try {
      await store.save(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "修改暂时无法保存。");
    }
  }

  function withBottomNavigation(content: ReactNode) {
    return (
      <View style={styles.root}>
        {content}
        {renderBottomNavigation(
          <LearningHomeActions
            theme={theme}
            activeAction={
              section === "library"
                ? "library"
                : section === "english-coach"
                  ? "coach"
                  : section === "craft" || section === "url-import" || showImportSheet
                    ? "create"
                    : undefined
            }
            onOpenLibrary={() => void openFooterSection("library")}
            onOpenImport={() => {
              if (snapshot) setShowImportSheet(true);
            }}
            onOpenCoach={() => void openFooterSection("english-coach")}
          />,
          requestAppExit,
        )}
        {snapshot ? (
          <LearningImportSheet
            visible={showImportSheet}
            theme={theme}
            onClose={() => setShowImportSheet(false)}
            onOpenCraft={() => void openFooterSection("craft")}
            onOpenUrl={() => void openFooterSection("url-import")}
            onSelectIntent={(intent) => void openFooterSection("library", intent)}
          />
        ) : null}
      </View>
    );
  }

  const section = resolveLearningSurface(snapshot?.ui.section ?? "home");
  const canReturnFromHeader =
    section === "library" ||
    section === "practice" ||
    section === "settings" ||
    section === "url-import";
  function returnFromHeader() {
    void openFooterSection(section === "library" ? "home" : lastMainSection);
  }
  useAndroidBack(canReturnFromHeader, returnFromHeader);

  if (!snapshot) {
    return withBottomNavigation(
      <View style={styles.loading}>
        {error ? (
          <>
            <Text style={styles.loadingError}>学习资料暂时无法打开。</Text>
            <Text style={styles.loadingText}>{error}</Text>
            <Pressable accessibilityRole="button" onPress={retryLoad} style={styles.loadingRetry}>
              <Text style={styles.loadingRetryText}>重新打开</Text>
            </Pressable>
          </>
        ) : (
          <>
            <ActivityIndicator color={theme.colors.accent} />
            <Text style={styles.loadingText}>正在准备学习资料</Text>
          </>
        )}
      </View>,
    );
  }

  const activeSnapshot = snapshot;

  function updateFromPage(next: LearningSnapshot) {
    // A late completion from the old page must never restore its previous route.
    if (
      latestSnapshot.current &&
      resolveLearningSurface(latestSnapshot.current.ui.section) === section
    ) {
      void update(next);
    }
  }

  function openSettings() {
    void openFooterSection("settings");
  }

  async function openFooterSection(
    next: LearningMainSection | "settings" | "english-coach" | "craft" | "url-import",
    importIntent?: LearningSnapshot["ui"]["importIntent"],
  ) {
    if (!snapshot || (section === next && importIntent === undefined)) return;
    await guardLearningNavigation(async (current) => {
      if (next !== "english-coach") setLegacyCoach(false);
      if (isLearningMainSection(next)) setLastMainSection(next);
      else if (isLearningMainSection(section)) setLastMainSection(section);
      await update(
        Object.freeze({
          ...current,
          ui: Object.freeze({
            ...current.ui,
            section: next,
            ...(importIntent !== undefined || next === "url-import"
              ? { importIntent: importIntent ?? null }
              : {}),
          }),
        }),
      );
    });
  }

  function requestAppExit(leave: () => void) {
    // A broken/missing store must never trap the user on the loading screen.
    if (!snapshot) {
      leave();
      return;
    }
    void guardLearningNavigation(() => {
      latestSnapshot.current = null;
      leave();
    });
  }

  async function guardLearningNavigation(
    commit: (current: LearningSnapshot) => void | Promise<void>,
  ) {
    const requiresGuard =
      section === "english-coach" ||
      section === "craft" ||
      section === "library" ||
      section === "url-import" ||
      section === "practice";
    try {
      await runTransition({
        read: () => latestSnapshot.current,
        ownsRoute: (state) => resolveLearningSurface(state.ui.section) === section,
        // Fail closed if the child has not yet installed its guard.
        allow: () => (requiresGuard ? (leaveGuardRef.current?.() ?? false) : true),
        commit,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "暂时无法切换学习页面。");
    }
  }

  function openResource(resource: LearningResource) {
    if (isLearningMainSection(section)) setLastMainSection(section);
    void update(openLearningResource(activeSnapshot, resource.id));
  }

  function openLibraryResource(
    resource: LearningResource,
    snapshotForOpen: LearningSnapshot = activeSnapshot,
  ) {
    setLastMainSection("library");
    void update(openLearningResource(snapshotForOpen, resource.id));
  }
  if (section === "english-coach") {
    if (!legacyCoach) {
      return withBottomNavigation(
        <SpeakingPracticeScreen
          services={services}
          settings={activeSnapshot.settings}
          leaveGuardRef={leaveGuardRef}
          onClose={() => void openFooterSection(lastMainSection)}
          onLegacy={() => void guardLearningNavigation(() => setLegacyCoach(true))}
        />,
      );
    }
    return withBottomNavigation(
      <EnglishCoachScreen
        services={services}
        snapshot={activeSnapshot}
        pauseBeforeLeaveRef={leaveGuardRef}
        onSnapshotChange={async (next) => {
          // Publish only acknowledged drafts: a failed pause must keep the coach open.
          await store.save(next);
          publishSnapshot(next);
        }}
        onClose={() => guardLearningNavigation(() => setLegacyCoach(false))}
        onOpenPractice={() => {
          setLegacyCoach(false);
          setLastMainSection("home");
        }}
      />,
    );
  }

  if (section === "phrase-memory") {
    return withBottomNavigation(
      <PhraseMemoryScreen
        snapshot={activeSnapshot}
        onChange={updateFromPage}
        onClose={() =>
          void update(
            Object.freeze({
              ...activeSnapshot,
              ui: Object.freeze({ ...activeSnapshot.ui, section: "settings" }),
            }),
          )
        }
        theme={theme}
      />,
    );
  }

  if (section === "craft") {
    return withBottomNavigation(
      <CraftScreen
        services={services}
        snapshot={activeSnapshot}
        theme={theme}
        onChange={updateFromPage}
        leaveGuardRef={leaveGuardRef}
        onClose={() => void openFooterSection(lastMainSection)}
      />,
    );
  }

  const practiceResource =
    section === "practice"
      ? (snapshot.resources.find((item) => item.id === snapshot.ui.selectedResourceId) ??
        snapshot.resources[0])
      : undefined;
  const practiceSentences = practiceResource
    ? learningPassage(snapshot, practiceResource).sentences
    : [];
  const practiceIndex = Math.max(
    0,
    practiceSentences.findIndex((item) => item.id === snapshot.ui.selectedSentenceId),
  );

  return withBottomNavigation(
    <View style={styles.root}>
      <View
        style={[
          styles.header,
          section === "library" && styles.libraryToolbar,
          section !== "home" && section !== "library" && styles.headerWithBack,
          (section === "home" || section === "practice") && styles.studyHeader,
        ]}
      >
        {section !== "library" ? (
          <View style={styles.headerIdentity}>
            {section !== "home" ? (
              <Pressable
                accessibilityLabel={
                  section === "practice"
                    ? lastMainSection === "library"
                      ? "返回资料"
                      : "返回今天"
                    : section === "url-import"
                      ? lastMainSection === "library"
                        ? "返回资料"
                        : "返回今天"
                      : "返回学习"
                }
                accessibilityRole="button"
                onPress={returnFromHeader}
                style={({ pressed }) => [
                  styles.iconButton,
                  styles.plainIconButton,
                  pressed && styles.pressed,
                ]}
              >
                <ChevronLeft color={theme.colors.text} size={25} />
              </Pressable>
            ) : null}
            <View style={styles.headerCopy}>
              {section !== "practice" ? (
                <Text
                  accessibilityRole="header"
                  numberOfLines={2}
                  style={section === "home" ? styles.brand : styles.headerTitle}
                >
                  {section === "settings"
                    ? "学习设置"
                    : section === "url-import"
                      ? "通过 URL 导入"
                      : "学习"}
                </Text>
              ) : null}
              {section === "practice" && practiceSentences.length > 0 ? (
                <Text style={styles.practiceCounter}>
                  第 {practiceIndex + 1} 句 / 共 {practiceSentences.length} 句
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}
        <View style={styles.headerActions}>
          {section === "library" ? (
            <Pressable
              accessibilityLabel="搜索资料"
              accessibilityRole="button"
              onPress={() => setShowResourceSearch(true)}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <Search color={theme.colors.text} size={23} />
            </Pressable>
          ) : null}
          {section === "library" ? (
            <Pressable
              accessibilityLabel="导入资料"
              accessibilityRole="button"
              onPress={() => setShowImportSheet(true)}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
            >
              <PlusSquare color={theme.colors.text} size={23} />
            </Pressable>
          ) : null}
          {isLearningMainSection(section) ? (
            <Pressable
              accessibilityLabel="学习设置"
              accessibilityRole="button"
              onPress={openSettings}
              style={({ pressed }) => [
                styles.iconButton,
                styles.plainIconButton,
                pressed && styles.pressed,
              ]}
            >
              <Settings2 color={theme.colors.mutedText} size={22} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {error ? (
        <Pressable accessibilityRole="button" onPress={() => setError(null)} style={styles.error}>
          <Text style={styles.errorText}>{error}</Text>
          <Text style={styles.errorDismiss}>关闭</Text>
        </Pressable>
      ) : null}
      {section === "practice" ? (
        <View style={styles.practiceShell}>
          <PracticeScreen
            leaveGuardRef={leaveGuardRef}
            services={services}
            snapshot={snapshot}
            onChange={updateFromPage}
            theme={theme}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          key={section}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          style={styles.contentScroll}
        >
          {section === "home" ? (
            <LearningHomeScreen
              snapshot={snapshot}
              theme={theme}
              onOpenImport={() => setShowImportSheet(true)}
              onOpenLibrary={() => void openFooterSection("library")}
              onOpenResource={openResource}
            />
          ) : null}
          {section === "library" ? (
            <LibraryScreen
              leaveGuardRef={leaveGuardRef}
              services={services}
              snapshot={snapshot}
              onChange={updateFromPage}
              onOpenPractice={openLibraryResource}
              theme={theme}
            />
          ) : null}
          {section === "settings" ? (
            <SettingsScreen
              snapshot={snapshot}
              onChange={updateFromPage}
              onOpenPhraseMemory={() =>
                void update(
                  Object.freeze({
                    ...snapshot,
                    ui: Object.freeze({ ...snapshot.ui, section: "phrase-memory" }),
                  }),
                )
              }
              styles={styles}
              theme={theme}
            />
          ) : null}
          {section === "url-import" ? (
            <UrlImportScreen
              leaveGuardRef={leaveGuardRef}
              snapshot={snapshot}
              onChange={updateFromPage}
              theme={theme}
            />
          ) : null}
        </ScrollView>
      )}

      <LearningResourceSearchSheet
        visible={showResourceSearch}
        resources={activeSnapshot.resources}
        theme={theme}
        onClose={() => setShowResourceSearch(false)}
        onOpenResource={openResource}
      />
    </View>,
  );
}

function SettingsScreen({
  snapshot,
  onChange,
  onOpenPhraseMemory,
  styles,
  theme,
}: Readonly<{
  snapshot: LearningSnapshot;
  onChange: (next: LearningSnapshot) => void;
  onOpenPhraseMemory: () => void;
  styles: ReturnType<typeof createStyles>;
  theme: Theme;
}>) {
  const settings = snapshot.settings;
  const [mediaServicesVisible, setMediaServicesVisible] = useState(false);
  const [ttsBaseUrl, setTtsBaseUrl] = useState(settings.ttsBaseUrl);
  const [sttBaseUrl, setSttBaseUrl] = useState(settings.sttBaseUrl);
  const [ttsKey, setTtsKey] = useState("");
  const [sttKey, setSttKey] = useState("");
  const [mediaServiceBusy, setMediaServiceBusy] = useState(false);
  function patch(values: Partial<LearningSnapshot["settings"]>) {
    onChange(Object.freeze({ ...snapshot, settings: Object.freeze({ ...settings, ...values }) }));
  }
  async function saveMediaServices() {
    setMediaServiceBusy(true);
    try {
      if (ttsKey.trim()) await saveLearningTtsKey(ttsKey);
      if (sttKey.trim()) await saveLearningSttKey(sttKey);
      const [ttsStored, sttStored] = await Promise.all([hasLearningTtsKey(), hasLearningSttKey()]);
      patch({
        ttsBaseUrl: ttsBaseUrl.trim(),
        sttBaseUrl: sttBaseUrl.trim(),
        ttsApiKeyStored: ttsStored,
        sttApiKeyStored: sttStored,
      });
      setTtsKey("");
      setSttKey("");
      setMediaServicesVisible(false);
    } finally {
      setMediaServiceBusy(false);
    }
  }
  return (
    <View style={styles.settingsPage}>
      <View style={styles.settingsGroup}>
        <SettingRow
          icon={Captions}
          title="显示当前字幕"
          detail="学习时默认显示英文"
          value={settings.autoSpeakResponses}
          onChange={(value) => patch({ autoSpeakResponses: value })}
          styles={styles}
          theme={theme}
        />
        <SettingRow
          icon={Languages}
          title="默认显示译文"
          detail="逐句学习时显示已有译文"
          value={settings.showTranslationsByDefault}
          onChange={(value) => patch({ showTranslationsByDefault: value })}
          styles={styles}
          theme={theme}
        />
        <SettingRow
          icon={Headphones}
          title="单句循环"
          detail={`默认重复 ${settings.echoLoopCount} 次`}
          value={settings.echoLoopCount > 1}
          onChange={(value) => patch({ echoLoopCount: value ? 3 : 1 })}
          styles={styles}
          theme={theme}
        />
        <Pressable
          accessibilityRole="button"
          onPress={onOpenPhraseMemory}
          style={({ pressed }) => [styles.settingsRow, pressed && styles.pressed]}
        >
          <View style={styles.settingsIcon}>
            <BookOpen color={theme.colors.accent} size={21} />
          </View>
          <View style={styles.settingsCopy}>
            <Text style={styles.settingsTitle}>短语与记忆</Text>
            <Text style={styles.settingsDetail}>
              {snapshot.vocabulary.length} 个短语 · {snapshot.memories.length} 条记忆
            </Text>
          </View>
          <Text style={styles.settingsChevron}>›</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => setMediaServicesVisible(true)}
          style={({ pressed }) => [styles.settingsRow, pressed && styles.pressed]}
        >
          <View style={styles.settingsIcon}>
            <Headphones color={theme.colors.accent} size={21} />
          </View>
          <View style={styles.settingsCopy}>
            <Text style={styles.settingsTitle}>媒体转写与语音</Text>
            <Text style={styles.settingsDetail}>
              STT {settings.sttApiKeyStored ? "已配置" : "未配置"} · TTS{" "}
              {settings.ttsApiKeyStored ? "已配置" : "未配置"}
            </Text>
          </View>
          <Text style={styles.settingsChevron}>›</Text>
        </Pressable>
      </View>
      <MiraSheet
        onClose={() => setMediaServicesVisible(false)}
        title="媒体转写与语音"
        visible={mediaServicesVisible}
      >
        <View style={styles.mediaServiceContent}>
          <Text style={styles.mediaServiceCopy}>
            地址只保存到学习设置；密钥仅安全存储在本设备，不会显示或写入普通数据库。
          </Text>
          <Text style={styles.mediaServiceLabel}>STT HTTPS Base URL</Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://api.example.com/v1"
            placeholderTextColor={theme.colors.mutedText}
            value={sttBaseUrl}
            onChangeText={setSttBaseUrl}
            style={styles.mediaServiceInput}
          />
          <Text style={styles.mediaServiceLabel}>STT API Key（留空则保留现有密钥）</Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder="sk-..."
            placeholderTextColor={theme.colors.mutedText}
            value={sttKey}
            onChangeText={setSttKey}
            style={styles.mediaServiceInput}
          />
          <Text style={styles.mediaServiceLabel}>TTS HTTPS Base URL</Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder="https://api.example.com/v1"
            placeholderTextColor={theme.colors.mutedText}
            value={ttsBaseUrl}
            onChangeText={setTtsBaseUrl}
            style={styles.mediaServiceInput}
          />
          <Text style={styles.mediaServiceLabel}>TTS API Key（留空则保留现有密钥）</Text>
          <TextInput
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            placeholder="sk-..."
            placeholderTextColor={theme.colors.mutedText}
            value={ttsKey}
            onChangeText={setTtsKey}
            style={styles.mediaServiceInput}
          />
          <View style={styles.mediaServiceActions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setMediaServicesVisible(false)}
              style={styles.mediaServiceSecondary}
            >
              <Text style={styles.mediaServiceSecondaryText}>取消</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={mediaServiceBusy}
              onPress={() => void saveMediaServices()}
              style={styles.mediaServicePrimary}
            >
              <Text style={styles.mediaServicePrimaryText}>
                {mediaServiceBusy ? "保存中" : "安全保存"}
              </Text>
            </Pressable>
          </View>
        </View>
      </MiraSheet>
    </View>
  );
}

function SettingRow({
  detail,
  icon: Icon,
  onChange,
  styles,
  theme,
  title,
  value,
}: Readonly<{
  detail: string;
  icon: typeof Captions;
  onChange: (value: boolean) => void;
  styles: ReturnType<typeof createStyles>;
  theme: Theme;
  title: string;
  value: boolean;
}>) {
  return (
    <View style={styles.settingsRow}>
      <View style={styles.settingsIcon}>
        <Icon color={theme.colors.accent} size={21} />
      </View>
      <View style={styles.settingsCopy}>
        <Text style={styles.settingsTitle}>{title}</Text>
        <Text style={styles.settingsDetail}>{detail}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: theme.colors.divider, true: theme.colors.accent }}
        thumbColor={value ? "#FFFFFF" : "#D0D0D0"}
      />
    </View>
  );
}

function createStyles(theme: Theme) {
  return StyleSheet.create({
    root: { backgroundColor: theme.colors.canvas, flex: 1 },
    studyHeader: { minHeight: 78, paddingTop: 8 },
    loading: {
      alignItems: "center",
      flex: 1,
      gap: 12,
      justifyContent: "center",
    },
    loadingText: { color: theme.colors.mutedText, fontSize: 13, textAlign: "center" },
    loadingError: {
      color: theme.colors.text,
      fontSize: 17,
      fontWeight: "600",
      textAlign: "center",
    },
    loadingRetry: {
      backgroundColor: theme.colors.accent,
      borderRadius: theme.radius.medium,
      paddingHorizontal: 18,
      paddingVertical: 11,
    },
    loadingRetryText: { color: theme.colors.canvas, fontSize: 14, fontWeight: "600" },
    header: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
      minHeight: 64,
      paddingLeft: 24,
      paddingRight: 14,
    },
    libraryToolbar: { justifyContent: "flex-end", minHeight: 52 },
    headerWithBack: { paddingLeft: 8 },
    brand: { color: theme.colors.text, fontSize: 29, fontWeight: "700", flexShrink: 1 },
    headerTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "600", flexShrink: 1 },
    headerCopy: { flexShrink: 1, minWidth: 0, gap: 2 },
    practiceCounter: { color: theme.colors.mutedText, fontSize: 13 },
    headerActions: { alignItems: "center", flexDirection: "row", gap: 2 },
    headerIdentity: {
      minWidth: 0,
      flexShrink: 1,
      alignItems: "center",
      flexDirection: "row",
      gap: 6,
    },
    iconButton: {
      alignItems: "center",
      height: 48,
      justifyContent: "center",
      width: 48,
      borderRadius: theme.radius.pill,
      backgroundColor: theme.colors.canvas,
    },
    plainIconButton: { backgroundColor: "transparent" },
    contentScroll: { flex: 1, minHeight: 0 },
    content: { flexGrow: 1, paddingBottom: 64 },
    practiceShell: { flex: 1, minHeight: 0 },
    error: {
      alignItems: "center",
      backgroundColor: theme.colors.warningSurface,
      flexDirection: "row",
      gap: 12,
      justifyContent: "space-between",
      marginHorizontal: 20,
      padding: 12,
    },
    errorText: { color: theme.colors.warningText, flex: 1, fontSize: 12 },
    errorDismiss: { color: theme.colors.warningText, fontSize: 12, fontWeight: "600" },
    mediaServiceContent: { gap: 10, paddingHorizontal: 4, paddingBottom: 12 },
    mediaServiceCopy: { color: theme.colors.mutedText, fontSize: 12, lineHeight: 18 },
    mediaServiceLabel: { color: theme.colors.text, fontSize: 12, fontWeight: "600", marginTop: 4 },
    mediaServiceInput: {
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 10,
      color: theme.colors.text,
      fontSize: 14,
      minHeight: 44,
      paddingHorizontal: 14,
    },
    mediaServiceActions: {
      flexDirection: "row",
      gap: 10,
      justifyContent: "flex-end",
      marginTop: 8,
    },
    mediaServiceSecondary: {
      alignItems: "center",
      backgroundColor: theme.colors.surfaceMuted,
      borderRadius: 10,
      minHeight: 48,
      justifyContent: "center",
      paddingHorizontal: 16,
    },
    mediaServiceSecondaryText: { color: theme.colors.text, fontSize: 13, fontWeight: "600" },
    mediaServicePrimary: {
      alignItems: "center",
      backgroundColor: theme.colors.accent,
      borderRadius: 10,
      minHeight: 48,
      justifyContent: "center",
      paddingHorizontal: 16,
    },
    mediaServicePrimaryText: { color: theme.colors.canvas, fontSize: 13, fontWeight: "700" },
    settingsPage: { paddingHorizontal: 16, paddingTop: 16 },
    settingsGroup: {
      borderTopColor: theme.colors.divider,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    settingsRow: {
      alignItems: "center",
      borderBottomColor: theme.colors.divider,
      borderBottomWidth: StyleSheet.hairlineWidth,
      flexDirection: "row",
      gap: 12,
      minHeight: 70,
      paddingVertical: 12,
    },
    settingsIcon: {
      alignItems: "center",
      height: 30,
      justifyContent: "center",
      width: 30,
    },
    settingsCopy: { flex: 1, gap: 4 },
    settingsTitle: { color: theme.colors.text, fontSize: 15, fontWeight: "500" },
    settingsDetail: { color: theme.colors.mutedText, fontSize: 12, lineHeight: 17 },
    settingsChevron: { color: theme.colors.mutedText, fontSize: 24, fontWeight: "300" },
    pressed: { opacity: 0.7, transform: [{ scale: 0.97 }] },
  });
}
