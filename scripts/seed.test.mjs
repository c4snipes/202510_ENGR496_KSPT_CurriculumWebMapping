import { describe, test, expect } from "vitest";
import { toFirestoreFields } from "./seed.mjs";

describe("toFirestoreFields", () => {
  test("handles primitives and arrays", () => {
    const result = toFirestoreFields({
      name: "Anatomy I",
      count: 42,
      score: 3.14,
      active: true,
      deletedAt: null,
      standards: ["7D", "7D1"],
    });
    expect(result.name).toEqual({ stringValue: "Anatomy I" });
    expect(result.count).toEqual({ integerValue: "42" });
    expect(result.score).toEqual({ doubleValue: 3.14 });
    expect(result.active).toEqual({ booleanValue: true });
    expect(result.deletedAt).toEqual({ nullValue: null });
    expect(result.standards).toEqual({
      arrayValue: { values: [{ stringValue: "7D" }, { stringValue: "7D1" }] },
    });
  });

  test("ignores unsupported nested objects", () => {
    const result = toFirestoreFields({ name: "Test", nested: { foo: "bar" } });
    expect(result).toEqual({ name: { stringValue: "Test" } });
  });
});
