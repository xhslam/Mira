// @vitest-environment jsdom
import { createRequire } from "node:module";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../../src/app/theme";
import type { AppServices } from "../../../src/app/app-services";
import { CraftScreen } from "../../../src/learning/craft-screen";
import { UrlImportScreen } from "../../../src/learning/url-import-screen";
import { createInitialLearningSnapshot } from "../../../src/learning/learning-types";
import type { LearningLeaveGuard } from "../../../src/learning/learning-tab-transition";

// Exercise the real screen hooks and handlers; only native controls and device services are stubbed.
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(el: Element): { render(node: React.ReactNode): void; unmount(): void };
};
const native = vi.hoisted(() => ({
  alert:
    vi.fn<
      (
        title: string,
        body: string,
        choices?: { onPress: () => void }[],
        options?: { onDismiss: () => void },
      ) => void
    >(),
  recorder: { isRecording: false },
  hardwareBack: vi.fn(),
  blockedFetch: vi.fn(),
}));
vi.mock("react-native", () => {
  const Box = ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", null, children);
  return {
    Text: Box,
    View: Box,
    ScrollView: Box,
    ActivityIndicator: Box,
    Pressable: ({
      children,
      onPress,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      accessibilityLabel?: string;
    }) =>
      React.createElement(
        "button",
        { onClick: onPress, "aria-label": accessibilityLabel },
        children,
      ),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
    }: {
      value: string;
      onChangeText: (s: string) => void;
      placeholder: string;
    }) =>
      React.createElement("input", {
        value,
        placeholder,
        readOnly: true,
        onInput: (e: React.FormEvent<HTMLInputElement>) => onChangeText(e.currentTarget.value),
      }),
    StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
    Alert: { alert: native.alert },
    Platform: { OS: "android" },
    BackHandler: {
      addEventListener: (_: string, cb: () => boolean) => {
        native.hardwareBack.mockImplementation(cb);
        return { remove: () => native.hardwareBack.mockReset() };
      },
    },
  };
});
vi.mock("lucide-react-native", () =>
  Object.fromEntries(
    ["ArrowLeft", "Mic", "Pause", "Play", "RefreshCcw", "Save", "Square", "Volume2", "Link2"].map(
      (key) => [key, () => null],
    ),
  ),
);
vi.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  useAudioRecorder: () => native.recorder,
  useAudioRecorderState: () => native.recorder,
  useAudioPlayer: () => ({}),
  useAudioPlayerStatus: () => ({}),
}));
vi.mock("../../../src/learning/learning-ai", () => ({}));
vi.mock("../../../src/learning/learning-stt", () => ({}));
vi.mock("../../../src/learning/learning-tts", () => ({}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const snapshot = createInitialLearningSnapshot();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("React", React);
  native.alert.mockReset();
  native.recorder.isRecording = false;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  React.act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function typeInto(input: HTMLInputElement, value: string) {
  React.act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
describe("real Learning screen leave guards on a mocked native bridge", () => {
  it("keeps a Craft draft after cancel and dismiss, only approves explicit discard, and blocks an active recorder", async () => {
    const guard = React.createRef<LearningLeaveGuard>();
    const close = vi.fn();
    React.act(() =>
      root.render(
        React.createElement(CraftScreen, {
          leaveGuardRef: guard,
          theme,
          snapshot,
          onClose: close,
          onChange: vi.fn(),
          services: {} as AppServices,
        }),
      ),
    );
    expect(guard.current?.()).toBe(true);
    const input = host.querySelector<HTMLInputElement>('input[placeholder*="粘贴"]')!;
    typeInto(input, "two words");
    let answer = guard.current?.();
    native.alert.mock.lastCall?.[2]?.[0]?.onPress();
    await expect(answer).resolves.toBe(false);
    expect(input.value).toBe("two words");
    answer = guard.current?.();
    native.alert.mock.lastCall?.[3]?.onDismiss();
    await expect(answer).resolves.toBe(false);
    answer = guard.current?.();
    native.alert.mock.lastCall?.[2]?.[1]?.onPress();
    await expect(answer).resolves.toBe(true);
    native.recorder.isRecording = true;
    expect(guard.current?.()).toBe(false);
    expect(native.alert.mock.lastCall?.[2]).toBeUndefined();
    expect(native.hardwareBack()).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });
  it("keeps an unimported link on cancel and blocks a late import rather than unmounting mid-fetch", async () => {
    const guard = React.createRef<LearningLeaveGuard>();
    const save = vi.fn();
    React.act(() =>
      root.render(
        React.createElement(UrlImportScreen, {
          leaveGuardRef: guard,
          theme,
          snapshot,
          onChange: save,
        }),
      ),
    );
    const input = host.querySelector("input")!;
    typeInto(input, "https://example.com/lesson");
    const answer = guard.current?.();
    native.alert.mock.lastCall?.[2]?.[0]?.onPress();
    await expect(answer).resolves.toBe(false);
    let respond!: (r: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((r) => {
            respond = r;
          }),
      ),
    );
    React.act(() => host.querySelector("button")!.click());
    React.act(() => {
      expect(guard.current?.()).toBe(false);
    });
    expect(save).not.toHaveBeenCalled();
    await React.act(async () => {
      respond(new Response("<p>I wrote a letter.</p>"));
    });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]?.ui.section).toBe("library");
  });
});
