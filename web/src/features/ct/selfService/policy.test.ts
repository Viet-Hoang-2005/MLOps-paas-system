import { expect, it } from "vitest";
import { parsePolicy } from "./policy";
import { published } from "test/fixtures/selfService";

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
