import { describe, expect, it } from "vitest";
import { addLostSave, MAX_LOST_SAVES, reaskOutcome } from "./lost-saves";

describe("reaskOutcome", () => {
  it("a stored answer with its version: the lost save went through", () => {
    expect(reaskOutcome({ ok: true, data: { version: 7 } })).toBe("went-through");
  });

  it("only a definite refusal says the lost save never applied", () => {
    expect(reaskOutcome({ ok: false, code: "conflict" })).toBe("refused");
    expect(reaskOutcome({ ok: false, code: "not_found" })).toBe("refused");
  });

  it("an answer that says nothing about the save leaves it unknown", () => {
    // Regression (review): busy, internal and rate_limited were taken for a refusal, so kept edits
    // were deleted on reload and the page said "changed elsewhere" about its own save.
    for (const code of ["busy", "internal", "rate_limited", "in_progress", "network", "timeout", "offline", "blocked", undefined]) {
      expect(reaskOutcome({ ok: false, code })).toBe("unknown");
    }
    expect(reaskOutcome({ ok: true, data: {} })).toBe("unknown");
  });
});

describe("addLostSave", () => {
  it("a retry of the same save replaces its entry, so it can't push out an earlier lost save", () => {
    // Regression (review): four offline retries of B filled the four slots and dropped A, the save
    // that had gone through.
    let list = addLostSave([], { key: "A" });
    for (let i = 0; i < 5; i++) list = addLostSave(list, { key: "B" });
    expect(list.map((l) => l.key)).toEqual(["A", "B"]);
  });

  it("keeps the newest few distinct saves", () => {
    let list: { key: string }[] = [];
    for (let i = 0; i < MAX_LOST_SAVES + 2; i++) list = addLostSave(list, { key: `k${i}` });
    expect(list.map((l) => l.key)).toEqual(Array.from({ length: MAX_LOST_SAVES }, (_, i) => `k${i + 2}`));
  });

  it("a retry moves to the end with its latest request", () => {
    const list = addLostSave(addLostSave(addLostSave([], { key: "A", n: 1 }), { key: "B", n: 1 }), { key: "A", n: 2 });
    expect(list).toEqual([{ key: "B", n: 1 }, { key: "A", n: 2 }]);
  });
});
