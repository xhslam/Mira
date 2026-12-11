// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { act, createElement, createRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpeakingPracticeScreen } from "../../../src/app/speaking-practice-screen";
import type { LearningLeaveGuard } from "../../../src/learning/learning-tab-transition";
import type { AppServices } from "../../../src/app/app-services";

const mock = vi.hoisted(() => ({
  ai: vi.fn(),
  transcribe: vi.fn(),
  openNotebook: vi.fn(),
  saveNote: vi.fn(),
  startTake: vi.fn(),
  stopTake: vi.fn(),
  onLegacy: vi.fn(),
  onClose: vi.fn(),
  appState: new Set<(state: string) => void>(),
  alertActions: [] as readonly Readonly<{ onPress?: () => void }>[],
}));

vi.mock("react-native", async () => {
  const { createElement: element } = await import("react");
  type Props = Readonly<{
    children?: React.ReactNode;
    testID?: string;
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    onChangeText?: (text: string) => void;
    value?: string;
  }>;
  const box = ({ children, testID }: Props) => element("div", { "data-testid": testID }, children);
  return {
    ActivityIndicator: box,
    Alert: {
      alert: (_title: string, _text: string, items: typeof mock.alertActions) => {
        mock.alertActions = items;
      },
    },
    AppState: {
      addEventListener: (_event: string, listener: (state: string) => void) => {
        mock.appState.add(listener);
        return { remove: () => mock.appState.delete(listener) };
      },
    },
    KeyboardAvoidingView: box,
    Platform: { OS: "android" },
    Pressable: ({ children, testID, accessibilityLabel, onPress, disabled }: Props) =>
      element(
        "button",
        { "data-testid": testID, "aria-label": accessibilityLabel, onClick: onPress, disabled },
        children,
      ),
    ScrollView: box,
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    Text: box,
    TextInput: ({ testID, accessibilityLabel, value, onChangeText }: Props) =>
      element("textarea", {
        "aria-label": accessibilityLabel,
        "data-testid": testID,
        value,
        onChange: () => undefined,
        onInput: (event: React.FormEvent<HTMLTextAreaElement>) =>
          onChangeText?.(event.currentTarget.value),
      }),
    View: box,
  };
});
vi.mock("lucide-react-native", () => ({ ChevronLeft: () => null, ChevronRight: () => null }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "note-uuid" }));
vi.mock("expo-speech", () => ({ getAvailableVoicesAsync: vi.fn(async () => []), speak: vi.fn() }));
vi.mock("../../../src/app/use-android-back", () => ({ useAndroidBack: () => undefined }));
vi.mock("../../../src/app/theme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("../../../src/learning/learning-ai", () => ({ collectLearningResponse: mock.ai }));
vi.mock("../../../src/learning/learning-stt", () => ({
  transcribeOpenAiCompatibleMedia: mock.transcribe,
}));
vi.mock("../../../src/learning/speaking/speaking-notebook", () => ({
  NOTE_LIMIT: 280,
  NOTEBOOK_AREAS: ["fluency", "lexical", "grammar", "pronunciation", "self"],
  readMistakeNotebook: mock.openNotebook,
  saveMistakeNote: mock.saveNote,
  removeMistakeNote: vi.fn(),
}));
vi.mock("../../../src/learning/speaking/use-speaking-media", async () => {
  const { useState, useCallback } = await import("react");
  return {
    useSpeakingMedia() {
      const [take, setTake] = useState<string | null>(null);
      const discardTake = useCallback(() => setTake(null), []);
      const stopTake = useCallback(async (keep: boolean) => {
        await mock.stopTake(keep);
        setTake(keep ? "file:///temp-take.m4a" : null);
      }, []);
      const stopPlayback = useCallback(() => undefined, []);
      return {
        take,
        discardTake,
        stopTake,
        stopPlayback,
        startTake: mock.startTake,
        playTake: vi.fn(),
      };
    },
  };
});

type TestRoot = Readonly<{ render(child: ReactNode): void; unmount(): void }>;
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(container: HTMLElement): TestRoot;
};

let root: TestRoot;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
  mock.ai.mockReset();
  mock.transcribe.mockReset();
  mock.saveNote.mockReset();
  mock.startTake.mockReset().mockResolvedValue(true);
  mock.stopTake.mockReset().mockResolvedValue(undefined);
  mock.appState.clear();
  mock.alertActions = [];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

async function render(transcription = false, leaveGuardRef = createRef<LearningLeaveGuard>()) {
  await act(async () => {
    root.render(
      createElement(SpeakingPracticeScreen, {
        services: {} as AppServices,
        settings: {
          sttBaseUrl: transcription ? "https://speech.example/v1" : "",
          sttApiKeyStored: transcription,
        },
        leaveGuardRef,
        onClose: mock.onClose,
        onLegacy: mock.onLegacy,
      }),
    );
  });
}
function find(id: string) {
  return container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
}
async function click(id: string) {
  const target = find(id);
  expect(target, id).not.toBeNull();
  await act(async () => target!.click());
}
async function enter(key: string, text: string) {
  const input = container.querySelector<HTMLTextAreaElement>(
    `textarea[data-testid="${key}"],textarea[aria-label="${key}"]`,
  );
  expect(input, key).not.toBeNull();
  await act(async () => {
    input!.value = text;
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function answer(text: string) {
  await click("speaking-start-manual");
  await click("speaking-end-answer");
  await enter("speaking-transcript", text);
  await click("speaking-submit");
}

describe("Learning → 英语陪练", () => {
  it("switches the original Learning entry to this screen and keeps existing practice reachable", () => {
    const shell = readFileSync("src/app/learning-screen.tsx", "utf8");
    expect(shell).toMatch(
      /if \(section === "english-coach"\)[\s\S]*?<SpeakingPracticeScreen[\s\S]*?<EnglishCoachScreen/u,
    );
    expect(shell).toContain('onOpenCoach={() => void openFooterSection("english-coach")}');
    expect(shell).toMatch(/return withBottomNavigation\(\s*<SpeakingPracticeScreen/u);
    expect(shell).toContain("leaveGuardRef={leaveGuardRef}");
    expect(shell).toContain("onLegacy={() => void guardLearningNavigation");
  });

  it("has no redundant home back control and guards abandoning a draft from persistent tabs", async () => {
    const leave = createRef<LearningLeaveGuard>();
    await render(false, leave);
    expect(find("speaking-back")).toBeNull();
    expect(container.textContent).not.toContain("英语陪练");
    let decision: boolean | undefined;
    await act(async () => {
      decision = await leave.current?.();
    });
    expect(decision).toBe(true);
    await enter("练习素材", "保留的草稿");
    let pending: Promise<boolean> | undefined;
    await act(async () => {
      pending = Promise.resolve(leave.current!());
    });
    await act(async () => mock.alertActions[0]!.onPress!());
    expect(await pending).toBe(false);
    expect((container.querySelector('[aria-label="练习素材"]') as HTMLTextAreaElement).value).toBe(
      "保留的草稿",
    );
    await act(async () => {
      pending = Promise.resolve(leave.current!());
    });
    await act(async () => mock.alertActions[1]!.onPress!());
    expect(await pending).toBe(true);
  });

  it("does not let a footer transition interrupt an active take", async () => {
    const leave = createRef<LearningLeaveGuard>();
    await render(false, leave);
    await click("speaking-mode-daily");
    await click("speaking-start-prep");
    await click("speaking-start-voice");
    let decision: boolean | undefined;
    await act(async () => {
      decision = await leave.current?.();
    });
    expect(decision).toBe(false);
    expect(mock.stopTake).not.toHaveBeenCalledWith(true);
    expect(container.textContent).toContain("请先结束录音");
  });

  it("walks the daily sequence on one card, with two clocks and three questions shown individually", async () => {
    await render();
    await click("speaking-mode-daily");
    const cue = container.textContent?.match(/Describe [^.]+\./u)?.[0];
    expect(cue).toBeDefined();
    await enter("准备关键词", "一次实际经历");
    await click("speaking-start-prep");
    expect(find("speaking-clock")?.textContent).toBe("1:00");
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(find("speaking-clock")?.textContent).toBe("0:00");
    await click("speaking-start-manual");
    expect(find("speaking-clock")?.textContent).toBe("2:00");
    expect(find("speaking-feedback-request")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(120_200);
    });
    expect(find("speaking-transcript")).not.toBeNull();
    await enter("speaking-transcript", "I fixed a wheel. The hardest part was finding a pump.");
    await click("speaking-submit");
    expect(container.textContent).toContain("不能评估实际语速、停顿、发音");
    expect(mock.ai).not.toHaveBeenCalled();
    await enter("第二遍改进目标", "先讲动作，再讲结果");
    await click("speaking-feedback-continue");
    expect(container.textContent).toContain(cue!);
    expect(container.textContent).toContain("先讲动作，再讲结果");
    await click("speaking-start-prep");
    await answer("We fixed it with some advice from a mechanic.");
    await click("speaking-feedback-continue");
    const anchors = ["mechanic", "One", "Two"];
    for (let index = 0; index < 3; index += 1) {
      expect(find("speaking-start-manual")).toBeNull();
      await click("speaking-question-local");
      expect(container.textContent).toContain(`PART 3 · ${index + 1}/3`);
      expect(container.textContent).toContain(anchors[index]);
      expect(find("speaking-question-local")).toBeNull();
      await answer(`${["One", "Two", "Three"][index]} concrete reason.`);
    }
    expect(container.textContent).toContain("三个追问已逐一完成");
    expect(mock.ai).not.toHaveBeenCalled();
    expect(mock.saveNote).not.toHaveBeenCalled();
    await click("speaking-finish");
    await click("speaking-legacy");
    expect(mock.onLegacy).toHaveBeenCalledTimes(1);
  });

  it("finishes the whole mock before coaching and allows a Chinese interview outline", async () => {
    await render();
    await click("speaking-mode-mock");
    for (let i = 1; i <= 3; i += 1) {
      expect(container.textContent).toContain(`PART 1 · ${i}/3`);
      await answer(`My warm-up example ${i}.`);
      expect(find("speaking-feedback-request")).toBeNull();
    }
    await click("speaking-start-prep");
    await answer("Part two is now complete.");
    expect(find("speaking-feedback-request")).toBeNull();
    for (let i = 1; i <= 3; i += 1) {
      await click("speaking-question-local");
      await answer(`A concrete example ${i}.`);
    }
    expect(container.textContent).toContain("整场模拟 · 复盘");
    await click("speaking-feedback-continue");
    await click("speaking-finish");
    await enter("练习素材", "独立写完了一个真实项目");
    await click("speaking-mode-interview");
    expect(container.textContent).toContain("独立写完了一个真实项目");
    expect(container.textContent).toContain("可以先用中文准备");
    expect(container.textContent).toContain("Action: What did you personally do?");
  });

  it("stops on background; only explicit transcribe sends the temporary take; leaving ignores late feedback", async () => {
    await render(true);
    await click("speaking-mode-daily");
    await click("speaking-start-prep");
    await click("speaking-start-voice");
    expect(mock.startTake.mock.calls[0]?.[0]).toBe(120_000);
    expect(container.textContent).toContain("正在录音");
    await act(async () => {
      for (const listener of mock.appState) listener("background");
    });
    expect(mock.stopTake).toHaveBeenCalledWith(true);
    expect(mock.transcribe).not.toHaveBeenCalled();
    expect(container.textContent).toContain("切到了后台");
    mock.transcribe.mockResolvedValueOnce([{ text: "I solved a bicycle problem." }]);
    await click("speaking-transcribe");
    expect(mock.transcribe.mock.calls[0]?.[0]).toMatchObject({ mediaUri: "file:///temp-take.m4a" });
    await click("speaking-submit");
    let resolve!: (result: { text: string }) => void;
    mock.ai.mockReturnValueOnce(
      new Promise((result) => {
        resolve = result;
      }),
    );
    await click("speaking-feedback-request");
    const arg = mock.ai.mock.calls[0]?.[0] as { signal: AbortSignal };
    expect(arg.signal.aborted).toBe(false);
    await click("speaking-back");
    await act(async () => mock.alertActions[1]!.onPress!());
    expect(arg.signal.aborted).toBe(true);
    await act(async () =>
      resolve({
        text: '{"issues":[{"area":"grammar","quote":"bicycle","priority":"late feedback","drill":"edit"}]}',
      }),
    );
    expect(container.textContent).not.toContain("late feedback");
    expect(find("speaking-mode-interview")).not.toBeNull();
  });
});
