// @vitest-environment node
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import architecture from "../../eslint/architecture.js";

function violations(filename, code) {
  const messages = new Linter().verify(
    code,
    {
      files: ["**/*.ts"],
      languageOptions: { parser: tseslint.parser },
      plugins: { architecture },
      rules: {
        "architecture/import-boundaries": "error",
        "architecture/canonical-query-key": "error",
      },
    },
    filename,
  );
  return messages.map(({ messageId, message }) => messageId ?? message);
}

describe("ESLint architecture rules", () => {
  it.each([
    ["shared/types/model.ts", 'type T = import("@/app/types").T;', "shared"],
    [
      "shared/api/index.ts",
      'export * from "@/features/training/types";',
      "shared",
    ],
    [
      "shared/utils/helpers.ts",
      'import("../../features/training/types");',
      "shared",
    ],
    [
      "features/projects/entry.ts",
      "import(`@/features/training/pages/TrainingJobsPage`);",
      "page",
    ],
    [
      "features/training/api.ts",
      'import { useAuth } from "@/features/auth/hooks/useAuth";',
      "api",
    ],
    [
      "shared/api/files.ts",
      'import type { Props } from "@/shared/components/Viewer";',
      "api",
    ],
  ])("rejects forbidden dependencies from %s", (file, code, message) => {
    expect(violations("src/" + file, code)).toEqual([message]);
  });

  it("allows a feature to compose its own page and use another feature's component", () => {
    expect(
      violations(
        "src/features/training/router.ts",
        [
          'import("./pages/TrainingJobsPage");',
          'import("@/features/projects/components/ProjectPageSelect");',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it.each([
    'useQuery({ queryKey: ["projects"] });',
    'client["getQueryData"](["projects"] as const);',
    'const local = ["projects"]; client.ensureQueryData({ queryKey: local });',
    'const queryKey = ["projects"]; useQuery({ queryKey });',
    'client.invalidateQueries({ "queryKey": condition ? projectQueryKeys.all : ["projects"] });',
  ])("rejects an inline key in %s", (code) => {
    expect(violations("src/features/projects/cache.ts", code)).toEqual([
      "inline",
    ]);
  });

  it("allows factory definitions and local references to canonical keys", () => {
    expect(
      violations(
        "src/features/projects/queryKeys.ts",
        'useQuery({ queryKey: ["projects"] });',
      ),
    ).toEqual([]);
    expect(
      violations(
        "src/features/projects/cache.ts",
        [
          "const queryKey = projectQueryKeys.list();",
          "client.invalidateQueries({ queryKey });",
          'const queryResult = ["my", "records"];',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("rejects renaming and re-exporting query key factories", () => {
    expect(
      violations(
        "src/features/projects/cache.ts",
        [
          'import { trainingQueryKeys as jobKeys } from "@/features/training/queryKeys";',
          'export { trainingQueryKeys } from "@/features/training/queryKeys";',
        ].join("\n"),
      ),
    ).toEqual(["alias", "alias"]);
  });
});
