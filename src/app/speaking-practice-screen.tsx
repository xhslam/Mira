import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { randomUUID } from "expo-crypto";
import * as Speech from "expo-speech";
import type { AppServices } from "./app-services";
import { useAndroidBack } from "./use-android-back";
import { useTheme } from "./theme";
import { createSpeakingPracticeStyles } from "./speaking-practice-styles";
import { confirmDiscardLearningDraft } from "../learning/learning-leave-prompt";
import type { LearningLeaveRef } from "../learning/learning-tab-transition";
import { collectLearningResponse } from "../learning/learning-ai";
import { transcribeOpenAiCompatibleMedia } from "../learning/learning-stt";
import type { LearningSettings } from "../learning/learning-types";
import {
  advanceAfterFeedback,
  beginSpeaking,
  commitSpeakingAnswer,
  createSpeakingRun,
  cueCardFor,
  feedbackEvidence,
  feedbackPrompt,
  FEEDBACK_INSTRUCTIONS,
  finishSpeaking,
  followUpPrompt,
  followUpSource,
  FOLLOW_UP_COUNT,
  FOLLOW_UP_INSTRUCTIONS,
  localFollowUp,
  MAX_ANSWER_LENGTH,
  MONOLOGUE_MS,
  parseFollowUp,
  parseSpeakingIssues,
  PREPARE_MS,
  prepareSpeaking,
  presentFollowUp,
  secondsRemaining,
  selectEnglishVoice,
  SHORT_ANSWER_MS,
  type SpeakingAnswer,
  type SpeakingIssue,
  type SpeakingMode,
  type SpeakingRun,
} from "../learning/speaking/speaking-practice";
import {
  NOTE_LIMIT,
  NOTEBOOK_AREAS,
  readMistakeNotebook,
  removeMistakeNote,
  saveMistakeNote,
  type MistakeNote,
  type NotebookArea,
} from "../learning/speaking/speaking-notebook";
import { useSpeakingMedia } from "../learning/speaking/use-speaking-media";

const MODE_NAMES: Record<SpeakingMode, string> = {
  daily: "每日雅思口语",
  mock: "每周整场模拟",
  interview: "英文面试",
};
const AREA_NAMES: Record<NotebookArea, string> = {
  fluency: "连贯与展开",
  lexical: "词汇",
  grammar: "语法",
  pronunciation: "发音自检",
  self: "复练计划",
};
type Props = Readonly<{
  services: AppServices;
  settings: Pick<LearningSettings, "sttBaseUrl" | "sttApiKeyStored">;
  leaveGuardRef?: LearningLeaveRef;
  onClose: () => void;
  onLegacy: () => void;
}>;

type NoteDraft = Readonly<{ area: NotebookArea; observation: string; nextTry: string }>;

function formatClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function localDay(now: Date): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;
}

function SpeakingAction({
  styles,
  busy,
  id,
  label,
  primary,
  disabled,
  onPress,
}: Readonly<{
  styles: ReturnType<typeof createSpeakingPracticeStyles>;
  busy: boolean;
  id?: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}>) {
  const unavailable = busy || Boolean(disabled);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: unavailable }}
      testID={id}
      disabled={unavailable}
      onPress={onPress}
      style={[styles.button, primary && styles.primary, unavailable && styles.disabled]}
    >
      <Text style={primary ? styles.primaryText : styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

export function SpeakingPracticeScreen({
  services,
  settings,
  leaveGuardRef,
  onClose,
  onLegacy,
}: Props) {
  const theme = useTheme();
  const styles = useMemo(() => createSpeakingPracticeStyles(theme), [theme]);
  const [run, setRun] = useState<SpeakingRun | null>(null);
  const runRef = useRef<SpeakingRun | null>(null);
  const mounted = useRef(true);
  const media = useSpeakingMedia();
  const { startTake, stopTake, stopPlayback, discardTake } = media;
  const speakingRequest = useRef<AbortController | null>(null);
  const voiceEpoch = useRef(0);
  const invalidateVoice = useCallback(() => {
    voiceEpoch.current += 1;
  }, []);
  const localOperation = useRef(false);
  const captureWithMic = useRef(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [story, setStory] = useState("");
  const [keywords, setKeywords] = useState("");
  const [transcript, setTranscript] = useState("");
  const [source, setSource] = useState<SpeakingAnswer["source"]>("typed");
  const [issues, setIssues] = useState<readonly SpeakingIssue[] | null>(null);
  const [nextTarget, setNextTarget] = useState("");
  const [voiceLabel, setVoiceLabel] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [notebook, setNotebook] = useState<readonly MistakeNote[] | null>(null);
  const locked = () => localOperation.current || speakingRequest.current !== null;

  const publish = useCallback((next: SpeakingRun | null) => {
    runRef.current = next;
    setRun(next);
    setClock(Date.now());
  }, []);

  const stop = useCallback(
    (interrupted = false) => {
      const previous = runRef.current;
      if (previous?.step.kind !== "speaking") return;
      const next = finishSpeaking(previous, Date.now());
      publish(next);
      if (interrupted) setNotice("切到了后台，答题计时和录音已停止。你仍可确认本段文字。");
      if (!captureWithMic.current) return;
      captureWithMic.current = false;
      setRecording(false);
      localOperation.current = true;
      setBusy("正在结束录音…");
      void stopTake(true)
        .catch(() => {
          if (mounted.current && runRef.current === next)
            setNotice("录音暂不可读，可以用文字提交。");
        })
        .finally(() => {
          localOperation.current = false;
          if (mounted.current && runRef.current === next) setBusy(null);
        });
    },
    [publish, stopTake],
  );

  useEffect(() => {
    mounted.current = true;
    const foreground = AppState.addEventListener("change", (status) => {
      if (status === "active") setClock(Date.now());
      else {
        ++voiceEpoch.current;
        stopPlayback();
        stop(true);
      }
    });
    const interval = setInterval(() => {
      const current = runRef.current?.step;
      if (current?.kind !== "speaking" && current?.kind !== "prepare") return;
      if (current.deadline === null) return;
      const now = Date.now();
      if (current.kind === "speaking" && now >= current.deadline) stop();
      else {
        const deadline = current.deadline;
        setClock((last) =>
          secondsRemaining(deadline, last) === secondsRemaining(deadline, now) ? last : now,
        );
      }
    }, 170);
    return () => {
      mounted.current = false;
      invalidateVoice();
      speakingRequest.current?.abort();
      speakingRequest.current = null;
      foreground.remove();
      clearInterval(interval);
    };
  }, [invalidateVoice, stop, stopPlayback]);

  const step = run?.step;
  const deadline = step?.kind === "prepare" || step?.kind === "speaking" ? step.deadline : null;
  useEffect(() => {
    if (deadline === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const reachDeadline = () => {
      const current = runRef.current?.step;
      if (
        (current?.kind !== "prepare" && current?.kind !== "speaking") ||
        current.deadline !== deadline
      )
        return;
      const now = Date.now();
      if (now < deadline) {
        timer = setTimeout(reachDeadline, deadline - now);
      } else if (current.kind === "speaking") {
        stop();
      } else {
        setClock(now);
      }
    };
    timer = setTimeout(reachDeadline, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline, stop]);

  function reset(next: SpeakingRun | null) {
    speakingRequest.current?.abort();
    speakingRequest.current = null;
    ++voiceEpoch.current;
    captureWithMic.current = false;
    setRecording(false);
    void stopTake(false).catch(() => undefined);
    discardTake();
    setNotice(null);
    setBusy(null);
    setNoteDraft(null);
    setIssues(null);
    setKeywords("");
    setTranscript("");
    setSource("typed");
    setNextTarget("");
    setVoiceLabel(null);
    setNotebook(null);
    publish(next);
  }

  async function confirmCanLeave(): Promise<boolean> {
    if (locked() || captureWithMic.current) {
      setNotice("请先结束录音，或等当前处理完成后再切换页面。");
      return false;
    }
    const current = runRef.current;
    if ((current && current.step.kind !== "done") || noteDraft || (!current && story.trim())) {
      return confirmDiscardLearningDraft(
        "本次未保存的录音、答题和输入将被丢弃，已存的错题本条目不会受影响。",
      );
    }
    return true;
  }
  useImperativeHandle(leaveGuardRef, () => confirmCanLeave);

  function goBack() {
    if (notebook) {
      setNotebook(null);
      setNotice(null);
      return;
    }
    if (!run) {
      onClose();
      return;
    }
    if (localOperation.current || captureWithMic.current) {
      setNotice("请先结束录音，或等当前处理完成后再返回。");
      return;
    }
    if (run.step.kind === "done") {
      reset(null);
      return;
    }
    Alert.alert("退出本次口语练习？", "本次录音和答题不会保存，已存的错题本条目不会受影响。", [
      { text: "继续练习", style: "cancel" },
      { text: "退出", style: "destructive", onPress: () => reset(null) },
    ]);
  }
  useAndroidBack(true, goBack);

  function startMode(mode: SpeakingMode) {
    if (locked()) return;
    reset(createSpeakingRun(mode, cueCardFor(mode, localDay(new Date())), story));
  }

  const startAnswer = useCallback(
    async (record: boolean) => {
      const previous = runRef.current;
      if (
        !previous ||
        localOperation.current ||
        speakingRequest.current ||
        beginSpeaking(previous, 0) === previous
      )
        return;
      const limit = previous.step.kind === "prepare" ? MONOLOGUE_MS : SHORT_ANSWER_MS;
      ++voiceEpoch.current;
      discardTake();
      setTranscript("");
      setSource("typed");
      setNotice(null);
      if (!record) {
        publish(beginSpeaking(previous, Date.now()));
        return;
      }
      localOperation.current = true;
      setBusy("正在准备麦克风…");
      const current = () => mounted.current && runRef.current === previous;
      try {
        const started = await startTake(limit, current);
        if (!current()) return;
        if (started && AppState.currentState && AppState.currentState !== "active") {
          void stopTake(false).catch(() => undefined);
          setNotice("应用已离开前台，录音停止。可回来重试，或不录音继续。");
        } else if (started) {
          captureWithMic.current = true;
          setRecording(true);
          publish(beginSpeaking(previous, Date.now()));
        } else {
          setNotice("录音未开始。回到应用后可重试，或不录音继续。");
        }
      } catch {
        if (current()) setNotice("录音未开始。请检查麦克风权限，或不录音继续。");
      } finally {
        localOperation.current = false;
        if (current() || (captureWithMic.current && mounted.current)) setBusy(null);
      }
    },
    [discardTake, publish, startTake, stopTake],
  );

  const continueFeedback = useCallback(() => {
    const current = runRef.current;
    if (current?.step.kind !== "feedback" || localOperation.current || speakingRequest.current)
      return;
    invalidateVoice();
    discardTake();
    setNoteDraft(null);
    setNotice(null);
    publish(advanceAfterFeedback(current));
  }, [discardTake, invalidateVoice, publish]);

  const startPreparation = useCallback(() => {
    const current = runRef.current;
    if (current) publish(prepareSpeaking(current, Date.now()));
  }, [publish]);

  async function withRequest(
    label: string,
    task: (signal: AbortSignal, expected: SpeakingRun, current: () => boolean) => Promise<void>,
  ) {
    const expected = runRef.current;
    if (!expected || locked()) return;
    const controller = new AbortController();
    speakingRequest.current = controller;
    setBusy(label);
    setNotice(null);
    const current = () =>
      mounted.current &&
      runRef.current === expected &&
      speakingRequest.current === controller &&
      !controller.signal.aborted;
    try {
      await task(controller.signal, expected, current);
    } finally {
      if (speakingRequest.current === controller) {
        speakingRequest.current = null;
        if (mounted.current) setBusy(null);
      }
    }
  }

  function transcribe() {
    const take = media.take;
    if (!take || !settings.sttBaseUrl || !settings.sttApiKeyStored) return;
    void withRequest("正在转写本段录音…", async (signal, expected, current) => {
      if (expected.step.kind !== "capture") return;
      try {
        const cues = await transcribeOpenAiCompatibleMedia({
          baseUrl: settings.sttBaseUrl,
          language: "en",
          mediaUri: take,
          signal,
        });
        const text = cues
          .map(({ text }) => text)
          .join(" ")
          .trim();
        if (!current()) return;
        if (!text || text.length > MAX_ANSWER_LENGTH) {
          setNotice("转写为空或超长。可以手动填写和校对本段。");
          return;
        }
        setTranscript(text);
        setSource("stt");
        setNotice("请校对转写。它可能把专有名词或口误听错。");
      } catch {
        if (current()) setNotice("转写不可用。录音可继续回听，也可输入文字。请检查学习设置。");
      }
    });
  }

  function submit() {
    const expected = runRef.current;
    if (!expected || locked()) return;
    const next = commitSpeakingAnswer(expected, transcript, source);
    if (next === expected) {
      setNotice("先留下这段口述的文字，再进入下一步。");
      return;
    }
    setNotice(null);
    setIssues(null);
    stopPlayback();
    if (next.step.kind !== "feedback") discardTake();
    publish(next);
  }

  function requestFeedback() {
    void withRequest("正在请模型找优先改进点…", async (signal, expected, current) => {
      if (expected.step.kind !== "feedback") return;
      try {
        const { text } = await collectLearningResponse({
          services,
          signal,
          messages: [
            { role: "system", content: FEEDBACK_INSTRUCTIONS },
            { role: "user", content: feedbackPrompt(expected) },
          ],
        });
        if (!current()) return;
        const parsed = parseSpeakingIssues(text, feedbackEvidence(expected));
        if (!parsed) {
          setNotice("模型没给出可核对的反馈。可重试，或用下方自检继续。");
          return;
        }
        setIssues(parsed);
      } catch {
        if (current()) setNotice("模型反馈暂不可用。可自检后继续，不会生成分数。");
      }
    });
  }

  function requestQuestion(ai: boolean) {
    const expected = runRef.current;
    if (!expected || expected.step.kind !== "next-question" || locked()) return;
    const local = (reason: boolean) => {
      if (runRef.current !== expected) return;
      const question = localFollowUp(expected);
      if (question) publish(presentFollowUp(expected, question));
      setNotice(reason ? "模型暂未给出可核对的问题，已切换到本地追问。" : null);
    };
    if (!ai) {
      local(false);
      return;
    }
    void withRequest("正在根据上一段作答出题…", async (signal, _reference, current) => {
      try {
        const { text } = await collectLearningResponse({
          services,
          signal,
          messages: [
            { role: "system", content: FOLLOW_UP_INSTRUCTIONS },
            { role: "user", content: followUpPrompt(expected) },
          ],
        });
        if (!current()) return;
        const question = parseFollowUp(text, followUpSource(expected) ?? "");
        const next = question ? presentFollowUp(expected, question) : expected;
        if (next === expected) local(true);
        else publish(next);
      } catch {
        if (current()) local(true);
      }
    });
  }

  async function readPrompt(text: string) {
    const expected = runRef.current;
    if (!expected || locked()) return;
    const epoch = ++voiceEpoch.current;
    stopPlayback();
    const current = () =>
      mounted.current && voiceEpoch.current === epoch && runRef.current === expected;
    try {
      const selected = selectEnglishVoice(await Speech.getAvailableVoicesAsync());
      if (!current()) return;
      if (!selected) {
        setVoiceLabel("设备未提供英语语音，请阅读题目。");
        return;
      }
      const language = selected.language.replace("_", "-");
      const british = language.toLowerCase() === "en-gb";
      setVoiceLabel(
        british ? "正在用设备英式英语朗读。" : `未发现英式语音，使用设备语音（${language}）。`,
      );
      Speech.speak(text, {
        voice: selected.identifier,
        language,
        onError: () => {
          if (current()) setVoiceLabel("设备朗读不可用，请阅读题目。");
        },
      });
    } catch {
      if (current()) setVoiceLabel("设备朗读不可用，请阅读题目。");
    }
  }

  async function showNotebook() {
    if (locked()) return;
    localOperation.current = true;
    setBusy("正在打开错题本…");
    setNotice(null);
    try {
      const notes = await readMistakeNotebook();
      if (mounted.current) setNotebook(notes);
    } catch {
      if (mounted.current) setNotice("错题本暂时无法读取，请重试。");
    } finally {
      localOperation.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  async function saveNote() {
    const expected = runRef.current;
    const draft = noteDraft;
    if (!expected || !draft || !draft.observation.trim() || !draft.nextTry.trim() || locked())
      return;
    localOperation.current = true;
    setBusy("正在保存错题…");
    try {
      await saveMistakeNote({
        ...draft,
        id: randomUUID(),
        mode: expected.mode,
        topic: expected.card.title,
        createdAt: new Date().toISOString(),
      });
      if (mounted.current && runRef.current === expected) {
        setNoteDraft(null);
        setNotice("这一条已保存到本地错题本。");
      }
    } catch {
      if (mounted.current && runRef.current === expected) setNotice("这条还没保存，请重试。");
    } finally {
      localOperation.current = false;
      if (mounted.current && runRef.current === expected) setBusy(null);
    }
  }

  function confirmRemove(id: string) {
    Alert.alert("删除这条错题？", "其他条目不受影响。", [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: () => {
          void removeMistakeNote(id).then(
            () => {
              if (mounted.current)
                setNotebook((current) => current?.filter((note) => note.id !== id) ?? null);
            },
            () => {
              if (mounted.current) setNotice("删除未完成，请重试。");
            },
          );
        },
      },
    ]);
  }

  const prompt = (text: string, cues?: readonly string[]) => (
    <View style={styles.cueCard}>
      <Text style={styles.prompt}>{text}</Text>
      {cues?.map((cue) => (
        <Text key={cue} style={styles.body}>
          • {cue}
        </Text>
      ))}
      {
        <SpeakingAction
          styles={styles}
          busy={busy !== null}
          id={"speaking-prompt-voice"}
          label={"朗读题目"}
          onPress={() => {
            void readPrompt(text);
          }}
        />
      }
      {voiceLabel ? <Text style={styles.hint}>{voiceLabel}</Text> : null}
    </View>
  );
  const starters = (
    <View style={styles.group}>
      {
        <SpeakingAction
          styles={styles}
          busy={busy !== null}
          id={"speaking-start-voice"}
          primary
          label={"开始录音答题"}
          onPress={() => void startAnswer(true)}
        />
      }
      {
        <SpeakingAction
          styles={styles}
          busy={busy !== null}
          id={"speaking-start-manual"}
          label={"不录音，计时练习"}
          onPress={() => void startAnswer(false)}
        />
      }
    </View>
  );

  function renderRun(current: SpeakingRun): ReactNode {
    const step = current.step;
    if (step.kind === "warmup")
      return (
        <>
          <Text style={styles.eyebrow}>PART 1 · {step.index + 1}/3</Text>
          {prompt(step.prompt)}
          <Text style={styles.hint}>用自己的信息直接作答，给一个细节。不用套模板。</Text>
          {starters}
        </>
      );
    if (step.kind === "prepare") {
      const remaining =
        step.deadline === null ? 60 : secondsRemaining(step.deadline, clock, PREPARE_MS);
      const interview = current.mode === "interview";
      return (
        <>
          <Text style={styles.eyebrow}>
            {interview ? "STAR 故事" : "PART 2 · 题卡"} · 第 {step.attempt} 遍
          </Text>
          {prompt(current.card.title, current.card.cues)}
          <Text style={styles.hint}>
            选一件真的发生过的事。用关键词记顺序，不写整句。
            {interview ? "可以先用中文准备，正式作答用英语。" : ""}
          </Text>
          {current.storyContext ? (
            <Text style={styles.body}>我的素材：{current.storyContext}</Text>
          ) : null}
          {step.attempt === 2 && nextTarget ? (
            <Text style={styles.body}>这一遍只练：{nextTarget}</Text>
          ) : null}
          <TextInput
            accessibilityLabel="准备关键词"
            value={keywords}
            onChangeText={setKeywords}
            placeholder="写 3–5 个关键词（只有自己可见）"
            placeholderTextColor={theme.colors.mutedText}
            maxLength={180}
            multiline
            style={styles.input}
          />
          <Text style={styles.timer} testID="speaking-clock">
            {formatClock(remaining)}
          </Text>
          {step.deadline === null ? (
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-start-prep"}
              primary
              label={"开始 1 分钟准备"}
              onPress={startPreparation}
            />
          ) : (
            <>
              <Text style={styles.hint}>
                {remaining > 0
                  ? "准备好可以提前开始。作答最多 2 分钟，中途不会纠错。"
                  : "准备时间到。选择一种方式开始连续作答。"}
              </Text>
              {starters}
            </>
          )}
        </>
      );
    }
    if (step.kind === "followup")
      return (
        <>
          <Text style={styles.eyebrow}>
            {current.mode === "interview" ? "面试追问" : "PART 3"} · {step.index + 1}/
            {FOLLOW_UP_COUNT}
          </Text>
          <Text style={styles.hint}>
            {step.question.origin === "local" ? "本地追问" : "模型追问"} · 接着你说的「
            {step.question.anchor}」
          </Text>
          {prompt(step.question.text)}
          <Text style={styles.hint}>
            {current.mode === "interview"
              ? "说清你的具体做法、依据和结果。"
              : "先给立场，再说理由，最后举一个具体例子。"}
          </Text>
          {starters}
        </>
      );
    if (step.kind === "speaking") {
      const remaining = secondsRemaining(
        step.deadline,
        clock,
        step.slot.kind === "monologue" ? MONOLOGUE_MS : SHORT_ANSWER_MS,
      );
      return (
        <>
          <Text style={styles.eyebrow}>
            {recording ? "正在录音 · 不会中途打断" : "正在计时 · 未录音"}
          </Text>
          <Text style={styles.prompt}>{step.slot.prompt}</Text>
          <Text style={styles.timer} testID="speaking-clock">
            {formatClock(remaining)}
          </Text>
          {step.slot.kind === "monologue" && keywords.trim() ? (
            <Text style={styles.body}>我的关键词：{keywords}</Text>
          ) : null}
          {
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-end-answer"}
              primary
              label={"说完了"}
              onPress={() => stop()}
            />
          }
        </>
      );
    }
    if (step.kind === "capture") {
      const configured = Boolean(settings.sttBaseUrl && settings.sttApiKeyStored);
      return (
        <>
          <Text style={styles.eyebrow}>
            {step.expired ? "已到时限" : "口述结束"} ·{" "}
            {formatClock(Math.floor(step.elapsedMs / 1000))}
          </Text>
          <Text style={styles.prompt}>确认你实际说了什么</Text>
          <Text style={styles.hint}>
            只记下口述内容，不写一个更漂亮的答案。录音和作答不会自动保存到学习资料或错题本。
          </Text>
          {media.take ? (
            <>
              {
                <SpeakingAction
                  styles={styles}
                  busy={busy !== null}
                  id={"speaking-play"}
                  label={"回听本段"}
                  onPress={() => {
                    void media.playTake().catch(() => setNotice("暂时无法回听这段录音。"));
                  }}
                />
              }
              {configured ? (
                <SpeakingAction
                  styles={styles}
                  busy={busy !== null}
                  id={"speaking-transcribe"}
                  label={
                    transcript.trim()
                      ? "重新发送录音转写（替换下方文字）"
                      : "发送录音到已配置的服务转写"
                  }
                  onPress={transcribe}
                />
              ) : (
                <Text style={styles.hint}>
                  未配置转写。可回听并填写下方文字；转写服务在「学习设置」。
                </Text>
              )}
            </>
          ) : null}
          <TextInput
            accessibilityLabel="实际作答的文字"
            testID="speaking-transcript"
            editable={busy === null}
            value={transcript}
            onChangeText={setTranscript}
            placeholder="写下自己刚刚说的英文，或校对转写"
            placeholderTextColor={theme.colors.mutedText}
            maxLength={MAX_ANSWER_LENGTH}
            multiline
            autoCapitalize="sentences"
            style={[styles.input, styles.transcript]}
          />
          {
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-submit"}
              primary
              disabled={!transcript.trim()}
              label={"确认作答"}
              onPress={submit}
            />
          }
        </>
      );
    }
    if (step.kind === "feedback")
      return (
        <>
          <Text style={styles.eyebrow}>
            {current.mode === "mock" ? "整场模拟 · 复盘" : `第 ${step.attempt} 遍 · 复盘`}
          </Text>
          <Text style={styles.prompt}>先练最重要的，最多三项</Text>
          <Text style={styles.hint}>
            模型只看你确认的文字：连贯与展开、词汇、语法。它没有听录音，不能评估实际语速、停顿、发音或给出可信的雅思分数。
          </Text>
          {media.take ? (
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-play"}
              label={"回听原录音，自查重音和清晰度"}
              onPress={() => {
                void media.playTake().catch(() => setNotice("暂时无法回听这段录音。"));
              }}
            />
          ) : null}
          {current.mode !== "mock" && step.attempt === 2 ? (
            <Text style={styles.hint}>若请求反馈，会把同题两遍的英文作答一起发送，用于对照。</Text>
          ) : null}
          {issues === null ? (
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-feedback-request"}
              label={current.mode === "mock" ? "发送本场文字获取反馈" : "发送作答文字获取反馈"}
              onPress={requestFeedback}
            />
          ) : issues.length === 0 ? (
            <Text style={styles.hint}>
              没有可引用的改进点。你还可以用下面的自检选一个练习目标。
            </Text>
          ) : (
            issues.map((issue, index) => (
              <View key={`${issue.area}-${index}`} style={styles.issue}>
                <Text style={styles.subtitle}>
                  {index + 1}. {AREA_NAMES[issue.area]}
                </Text>
                <Text style={styles.hint}>「{issue.quote}」</Text>
                <Text style={styles.body}>{issue.priority}</Text>
                <Text style={styles.body}>下一次：{issue.drill}</Text>
                {
                  <SpeakingAction
                    styles={styles}
                    busy={busy !== null}
                    label={"记入错题本"}
                    onPress={() =>
                      setNoteDraft({
                        area: issue.area,
                        observation: issue.priority,
                        nextTry: issue.drill,
                      })
                    }
                  />
                }
              </View>
            ))
          )}
          <Text style={styles.body}>
            自检：有先说清事情吗？理由够具体吗？选一处回听，改一个最影响理解的地方。
          </Text>
          {current.mode !== "mock" && step.attempt === 1 ? (
            <TextInput
              accessibilityLabel="第二遍改进目标"
              value={nextTarget}
              onChangeText={setNextTarget}
              placeholder="第二遍想改的一点（可选）"
              placeholderTextColor={theme.colors.mutedText}
              maxLength={180}
              style={styles.input}
            />
          ) : null}
          {
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              label={"写一条自检错题"}
              onPress={() => setNoteDraft({ area: "self", observation: "", nextTry: nextTarget })}
            />
          }
          {renderDraft()}
          {
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-feedback-continue"}
              primary
              label={
                current.mode === "mock"
                  ? "完成整场练习"
                  : step.attempt === 1
                    ? "同一题卡再说一遍"
                    : "开始后续追问"
              }
              onPress={continueFeedback}
            />
          }
        </>
      );
    if (step.kind === "next-question")
      return (
        <>
          <Text style={styles.eyebrow}>
            {current.mode === "interview" ? "面试追问" : "PART 3"} · 即将第 {step.index + 1}/
            {FOLLOW_UP_COUNT} 问
          </Text>
          <Text style={styles.prompt}>下一题接着上一段作答</Text>
          <Text style={styles.hint}>
            每次只看到一问。模型模式只发送上一段文字；本地模式不联网。
          </Text>
          {
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-question-ai"}
              primary
              label={"发送上一段文字，生成一问"}
              onPress={() => requestQuestion(true)}
            />
          }
          {
            <SpeakingAction
              styles={styles}
              busy={busy !== null}
              id={"speaking-question-local"}
              label={"用本地追问"}
              onPress={() => requestQuestion(false)}
            />
          }
        </>
      );
    return (
      <>
        <Text style={styles.eyebrow}>{MODE_NAMES[current.mode]}</Text>
        <Text style={styles.prompt}>完成这轮练习</Text>
        <Text style={styles.body}>
          {current.mode === "mock"
            ? "Part 1、Part 2 和 Part 3 都已作答。"
            : "同一题卡已说两遍，三个追问已逐一完成。"}
        </Text>
        {
          <SpeakingAction
            styles={styles}
            busy={busy !== null}
            label={"写一条下次要改的地方"}
            onPress={() => setNoteDraft({ area: "self", observation: "", nextTry: nextTarget })}
          />
        }
        {renderDraft()}
        {
          <SpeakingAction
            styles={styles}
            busy={busy !== null}
            id={"speaking-finish"}
            primary
            label={"回到口语练习"}
            onPress={() => reset(null)}
          />
        }
      </>
    );
  }

  function renderDraft() {
    if (!noteDraft) return null;
    return (
      <View style={styles.issue}>
        <Text style={styles.subtitle}>保存一条错题 · 只保留下方文字</Text>
        <View style={styles.chips}>
          {NOTEBOOK_AREAS.map((area) => (
            <Pressable
              key={area}
              accessibilityRole="button"
              accessibilityState={{ selected: noteDraft.area === area }}
              onPress={() => setNoteDraft({ ...noteDraft, area })}
              style={[styles.chip, noteDraft.area === area && styles.selectedChip]}
            >
              <Text style={styles.buttonText}>{AREA_NAMES[area]}</Text>
            </Pressable>
          ))}
        </View>
        {(["observation", "nextTry"] as const).map((field) => (
          <TextInput
            key={field}
            accessibilityLabel={field === "observation" ? "错题观察" : "下次改进"}
            placeholder={field === "observation" ? "我在什么地方卡住了？" : "下次试一个具体动作"}
            placeholderTextColor={theme.colors.mutedText}
            value={noteDraft[field]}
            maxLength={NOTE_LIMIT}
            onChangeText={(value) => setNoteDraft({ ...noteDraft, [field]: value })}
            multiline
            style={styles.input}
          />
        ))}
        {
          <SpeakingAction
            styles={styles}
            busy={busy !== null}
            id={"speaking-note-save"}
            primary
            disabled={!noteDraft.observation.trim() || !noteDraft.nextTry.trim()}
            label={"保存到本地错题本"}
            onPress={() => void saveNote()}
          />
        }
        {
          <SpeakingAction
            styles={styles}
            busy={busy !== null}
            label={"取消"}
            onPress={() => setNoteDraft(null)}
          />
        }
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.root}
    >
      {notebook || run ? (
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回陪练首页"
            testID="speaking-back"
            onPress={goBack}
            style={styles.back}
          >
            <ChevronLeft size={24} color={theme.colors.text} />
          </Pressable>
          {notebook ? (
            <Text accessibilityRole="header" style={styles.title}>
              错题本
            </Text>
          ) : null}
        </View>
      ) : null}
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {busy ? (
          <View style={styles.status}>
            <ActivityIndicator color={theme.colors.accent} />
            <Text style={styles.hint}>{busy}</Text>
          </View>
        ) : null}
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={styles.notice}>
            {notice}
          </Text>
        ) : null}
        {notebook ? (
          <>
            <Text style={styles.hint}>这里只保存你主动写下的错题和复练动作，不含录音。</Text>
            {notebook.length ? (
              notebook.map((note) => (
                <View key={note.id} style={styles.issue}>
                  <Text style={styles.eyebrow}>
                    {AREA_NAMES[note.area]} · {note.createdAt.slice(0, 10)}
                  </Text>
                  <Text style={styles.hint}>{note.topic}</Text>
                  <Text style={styles.body}>{note.observation}</Text>
                  <Text style={styles.body}>下次：{note.nextTry}</Text>
                  {
                    <SpeakingAction
                      styles={styles}
                      busy={busy !== null}
                      label={"删除这条"}
                      onPress={() => confirmRemove(note.id)}
                    />
                  }
                </View>
              ))
            ) : (
              <Text style={styles.body}>还没有错题。练过一轮后，选一条最想改的留下。</Text>
            )}
          </>
        ) : run ? (
          renderRun(run)
        ) : (
          <>
            <Text style={styles.eyebrow}>IELTS SPEAKING · 朝 7 分练</Text>
            <Text accessibilityRole="header" style={styles.hero}>
              不背答案，讲自己的事
            </Text>
            <Text style={styles.hint}>选一段真实经历，先说，再挑最值得改的一点练。</Text>
            <View style={styles.modeList}>
              {(
                [
                  ["daily", "1 分钟准备 · 连续说 2 分钟 · 同题复练 · 3 个追问"],
                  ["mock", "Part 1 → Part 2 → Part 3，全部完成后复盘"],
                  ["interview", "可用中文准备自己的经历，英语作答和追问"],
                ] as const
              ).map(([mode, subtitle]) => (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  testID={`speaking-mode-${mode}`}
                  disabled={busy !== null}
                  onPress={() => startMode(mode)}
                  style={styles.mode}
                >
                  <View style={styles.modeCopy}>
                    <Text style={styles.subtitle}>{MODE_NAMES[mode]}</Text>
                    <Text style={styles.hint}>{subtitle}</Text>
                  </View>
                  <ChevronRight size={18} color={theme.colors.mutedText} />
                </Pressable>
              ))}
            </View>
            <TextInput
              accessibilityLabel="练习素材"
              value={story}
              onChangeText={setStory}
              placeholder="可选：先记一个真实素材，中文也可以"
              placeholderTextColor={theme.colors.mutedText}
              maxLength={280}
              multiline
              style={styles.input}
            />
            {
              <SpeakingAction
                styles={styles}
                busy={busy !== null}
                id={"speaking-notebook"}
                label={"打开错题本"}
                onPress={() => void showNotebook()}
              />
            }
            {
              <SpeakingAction
                styles={styles}
                busy={busy !== null}
                id={"speaking-legacy"}
                label={"旧版场景陪练"}
                onPress={onLegacy}
              />
            }
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
