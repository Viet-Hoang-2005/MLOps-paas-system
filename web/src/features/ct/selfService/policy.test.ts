import { expect, it } from "vitest";
import { parsePolicy, saveRevision, validate } from "./policy";
import { loadWorkspace, published } from "./fixtures";

it("rejects ambiguous and oversized JSON before editing or import", () => {
  expect(parsePolicy('{"seed":1,"\\u0073eed":2}')).toBeNull();
  expect(parsePolicy('{"seed":1e999}')).toBeNull();
  expect(
    parsePolicy('{"data":' + "[".repeat(12) + "0" + "]".repeat(12) + "}"),
  ).toBeNull();
  expect(parsePolicy('{"title":"' + "x".repeat(262144) + '"}')).toBeNull();
  expect(parsePolicy(JSON.stringify(published.document))).toEqual(
    published.document,
  );
});
it("keeps published data immutable and reports pool sums at their P0 pointer", () => {
  const workspace = loadWorkspace("p");
  expect(
    saveRevision(
      workspace,
      { ...published, state: "draft" },
      published.version,
    ),
  ).toBe(workspace);
  const doc = structuredClone(published.document);
  doc.label_budget.pool_percent.gate = 19;
  expect(validate(doc, workspace).errors[0].path).toBe(
    "/label_budget/pool_percent",
  );
});
