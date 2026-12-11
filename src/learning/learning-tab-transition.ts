import type { Ref } from "react";

export type LearningLeaveGuard = () => boolean | Promise<boolean>;
export type LearningLeaveRef = Ref<LearningLeaveGuard>;

/** Ignore repeated taps and never use a pre-confirmation snapshot for the route write. */
export function createLearningTabGate<T>() {
  let pending = false;
  return async function run({
    read,
    ownsRoute,
    allow,
    commit,
  }: {
    read: () => T | null;
    ownsRoute: (state: T) => boolean;
    allow: LearningLeaveGuard;
    commit: (state: T) => void | Promise<void>;
  }): Promise<void> {
    const initial = read();
    if (pending || !initial || !ownsRoute(initial)) return;
    pending = true;
    try {
      const decision = allow();
      if (!(typeof decision === "boolean" ? decision : await decision)) return;
      const latest = read();
      if (latest && ownsRoute(latest)) await commit(latest);
    } finally {
      pending = false;
    }
  };
}
