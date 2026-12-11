import { describe, expect, it, vi } from "vitest";
import { createLearningTabGate } from "../../../src/learning/learning-tab-transition";

type State = { route: string; revision: number };
function setup() {
  let state: State = { route: "craft", revision: 0 };
  const gate = createLearningTabGate<State>();
  const commit = vi.fn((latest: State) => {
    state = { ...latest, route: "library" };
  });
  return {
    navigate: (
      allow: () => boolean | Promise<boolean>,
      writer: typeof commit | ((s: State) => Promise<void>) = commit,
    ) => gate({ read: () => state, ownsRoute: (s) => s.route === "craft", allow, commit: writer }),
    publish: (next: State) => {
      state = next;
    },
    read: () => state,
    commit,
  };
}
function pending() {
  let answer!: (accepted: boolean) => void;
  const wait = new Promise<boolean>((r) => {
    answer = r;
  });
  return { answer, wait };
}
describe("learning tab and system-back transition gate", () => {
  it("does not unmount or write any state on cancel, a busy recorder, or pause failure", async () => {
    const h = setup();
    for (const decision of [() => false, async () => false]) await h.navigate(decision);
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.read()).toEqual({ route: "craft", revision: 0 });
    await h.navigate(() => true);
    expect(h.commit).toHaveBeenCalledOnce();
  });
  it("only asks once across a concurrent footer/back press and uses the state after approval", async () => {
    const h = setup();
    const draw = pending();
    const ask = vi.fn(() => draw.wait);
    const go = h.navigate(ask);
    const second = h.navigate(ask);
    await second;
    h.publish({ route: "craft", revision: 12 });
    draw.answer(true);
    await go;
    expect(ask).toHaveBeenCalledOnce();
    expect(h.commit).toHaveBeenCalledOnce();
    expect(h.read()).toEqual({ route: "library", revision: 12 });
  });
  it("does not apply late approval to a different screen", async () => {
    const h = setup();
    const draw = pending();
    const go = h.navigate(() => draw.wait);
    h.publish({ route: "practice", revision: 5 });
    draw.answer(true);
    await go;
    expect(h.commit).not.toHaveBeenCalled();
  });
  it("does not start a second transition during a slow write and recovers after failure", async () => {
    const h = setup();
    const disk = pending();
    const slow = h.navigate(
      () => true,
      async () => {
        await disk.wait;
        throw Error("disk");
      },
    );
    const second = vi.fn(() => true);
    await h.navigate(second);
    expect(second).not.toHaveBeenCalled();
    disk.answer(true);
    await expect(slow).rejects.toThrow("disk");
    await h.navigate(second);
    expect(second).toHaveBeenCalledOnce();
    expect(h.commit).toHaveBeenCalledOnce();
  });
});
