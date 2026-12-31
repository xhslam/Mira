// @vitest-environment jsdom
import { createRequire } from "node:module";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppServices } from "../../../../src/app/app-services";
import {
  type PrimaryTab,
  PRIMARY_TABS,
  openManagedWorkspace,
  createAppShellState,
  selectPrimaryTab,
  returnToPreviousTab,
} from "../../../../src/app/app-shell-state";
import { PrimaryNavigation } from "../../../../src/app/primary-navigation";
import { theme } from "../../../../src/app/theme";
import { BookShelf } from "../../../../src/learning/reader/book-shelf";
import { defaultReaderSettings } from "../../../../src/learning/reader/book-domain";
import type { Book } from "../../../../src/learning/reader/book-store";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot: (el: Element) => { render(node: React.ReactNode): void; unmount(): void };
};
const native = vi.hoisted(() => ({
  pick: vi.fn(),
  importBook: vi.fn(),
  listBooks: vi.fn(),
  removeBook: vi.fn(),
  back: [] as (() => boolean)[],
}));
vi.mock("react-native", () => {
  const Box = ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", null, children);
  return {
    Text: Box,
    View: Box,
    ScrollView: Box,
    ActivityIndicator: Box,
    Modal: ({
      children,
      onRequestClose,
    }: {
      children?: React.ReactNode;
      onRequestClose: () => void;
    }) =>
      React.createElement(
        "div",
        { role: "dialog" },
        children,
        React.createElement("button", { "aria-label": "系统关闭阅读", onClick: onRequestClose }),
      ),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
    }: {
      children?: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) =>
      React.createElement(
        "button",
        { onClick: onPress, disabled, "aria-label": accessibilityLabel },
        children,
      ),
    StyleSheet: { create: (style: unknown) => style, absoluteFill: {} },
    Alert: { alert: vi.fn() },
    Keyboard: { dismiss: vi.fn() },
    BackHandler: {
      addEventListener: (_: string, callback: () => boolean) => {
        native.back.push(callback);
        return {
          remove: () => {
            native.back = native.back.filter((handler) => handler !== callback);
          },
        };
      },
    },
    useWindowDimensions: () => ({ width: 360, height: 800 }),
  };
});
vi.mock("lucide-react-native", () =>
  Object.fromEntries(
    [
      "BookOpen",
      "Bot",
      "Grid2X2Plus",
      "LibraryBig",
      "NotebookPen",
      "Settings",
      "ChevronRight",
      "Plus",
      "Trash2",
    ].map((key) => [key, () => null]),
  ),
);
vi.mock("../../../../src/app/mira-controls", () => ({
  CircleAction: ({
    label,
    selected,
    onPress,
  }: {
    label: string;
    selected?: boolean;
    onPress: () => void;
  }) =>
    React.createElement("button", {
      "aria-label": label,
      "aria-pressed": selected,
      onClick: onPress,
    }),
}));
vi.mock("../../../../src/app/press-feedback", () => ({ triggerClickFeedback: vi.fn() }));
vi.mock("../../../../src/app/ui-sound-context", () => ({ useUiSound: () => ({ play: vi.fn() }) }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: native.pick }));
vi.mock("../../../../src/learning/reader/book-store", () => ({
  listBooks: native.listBooks,
  todayReadingMs: async () => 1000,
  allReadingMs: async () => 2000,
  loadReaderSettings: async () => defaultReaderSettings,
  importBook: native.importBook,
  removeBook: native.removeBook,
}));
vi.mock("../../../../src/learning/reader/book-reader-screen", () => ({
  formatReadingTime: (ms: number) => String(ms),
  BookReaderScreen: ({ book, onClose }: { book: Book; onClose: () => void }) =>
    React.createElement("button", { "aria-label": "返回书架", onClick: onClose }, book.title),
}));

const storedBook: Book = {
  id: "123",
  title: "已读电子书",
  author: "",
  format: "epub",
  pageCount: 8,
  page: 3,
  fraction: 0.5,
  activeMs: 2000,
  updatedAt: 1,
};
function Harness({ start }: { start: PrimaryTab }) {
  const [state, setState] = React.useState(() =>
    selectPrimaryTab(openManagedWorkspace(createAppShellState()), start),
  );
  const navigation = (requestExit: (navigate: () => void) => void) =>
    React.createElement(PrimaryNavigation, {
      activeTab: state.activeTab,
      clickVibration: false,
      onSelect: (tab: PrimaryTab) => requestExit(() => setState((s) => selectPrimaryTab(s, tab))),
    });
  React.useEffect(() => {
    const handle = () => {
      setState(returnToPreviousTab);
      return true;
    };
    native.back.push(handle);
    return () => {
      native.back = native.back.filter((callback) => callback !== handle);
    };
  }, []);
  return React.createElement(
    "main",
    { "data-tab": state.activeTab },
    state.activeTab === "reader"
      ? React.createElement(BookShelf, {
          theme,
          services: {} as AppServices,
          onNavigate: (tab: PrimaryTab) => setState((s) => selectPrimaryTab(s, tab)),
          clickVibration: false,
        })
      : navigation((navigate) => navigate()),
  );
}
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  native.back = [];
  native.listBooks.mockReset().mockResolvedValue([storedBook]);
  native.pick.mockReset();
  native.importBook.mockReset();
  native.removeBook.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  React.act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const click = async (label: string) => {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  expect(button).not.toBeNull();
  await React.act(async () => button!.click());
};
const tab = () => host.querySelector("main")?.dataset.tab;
const start = async (id: PrimaryTab) =>
  React.act(async () => root.render(React.createElement(Harness, { start: id })));

describe("independent reader destination using real navigation and shelf hooks", () => {
  it("opens directly from each of the other four pages, reloads the same stored book, and returns", async () => {
    const labels = {
      agent: "Agent",
      learn: "学习",
      reader: "阅读",
      files: "笔记",
      settings: "设置",
    };
    await start("agent");
    for (const destination of PRIMARY_TABS.filter((id) => id !== "reader")) {
      await click("打开应用导航");
      await click(labels[destination]);
      expect(tab()).toBe(destination);
      await click("打开应用导航");
      await click("阅读");
      expect(tab()).toBe("reader");
      expect(host.textContent).toContain("已读电子书");
      expect(host.textContent).toContain("43.7%");
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      await click("阅读 已读电子书");
      expect(host.querySelector('[role="dialog"]')).not.toBeNull();
      await click("返回书架");
      expect(tab()).toBe("reader");
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(host.textContent).toContain("已读电子书");
      await React.act(async () => native.back.at(-1)?.());
      expect(tab()).toBe(destination);
    }
    expect(native.importBook).not.toHaveBeenCalled();
    expect(native.removeBook).not.toHaveBeenCalled();
  });

  it("blocks tab switches and hardware Back while importing, then restores navigation after cancellation", async () => {
    let finish: (result: { canceled: true }) => void = () => undefined;
    native.pick.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await start("reader");
    await click("导入 PDF EPUB");
    await click("打开应用导航");
    await click("笔记");
    expect(tab()).toBe("reader");
    await React.act(async () => native.back.at(-1)?.());
    expect(tab()).toBe("reader");
    expect(host.textContent).toContain("书籍正在导入");
    await React.act(async () => finish({ canceled: true }));
    expect(host.textContent).not.toContain("书籍正在导入");
    await click("打开应用导航");
    await click("设置");
    expect(tab()).toBe("settings");
    expect(native.importBook).not.toHaveBeenCalled();
  });

  it("keeps the shelf alive until a successful import opens the immersive reader and system Back returns to reading", async () => {
    const imported: Book = { ...storedBook, id: "new", title: "新导入 PDF", format: "pdf" };
    native.pick.mockResolvedValue({
      canceled: false,
      assets: [{ name: "test.pdf", uri: "file:///fixture/test.pdf", size: 10 }],
    });
    let finish: (book: Book) => void = () => undefined;
    native.importBook.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await start("reader");
    await click("导入 PDF EPUB");
    await click("打开应用导航");
    await click("学习");
    expect(tab()).toBe("reader");
    expect(native.importBook).toHaveBeenCalledTimes(1);
    native.listBooks.mockResolvedValue([storedBook, imported]);
    await React.act(async () => finish(imported));
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("新导入 PDF");
    await click("系统关闭阅读");
    expect(tab()).toBe("reader");
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain("新导入 PDF");
    expect(host.textContent).toContain("已读电子书");
    await click("打开应用导航");
    await click("学习");
    expect(tab()).toBe("learn");
  });
});
