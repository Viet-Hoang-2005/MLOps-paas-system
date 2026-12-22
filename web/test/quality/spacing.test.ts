// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SEMANTIC_SPACING_TOKENS = [
  "tight",
  "inline",
  "group",
  "section",
  "page",
  "relaxed",
] as const;

describe("Frontend Design Tokens - Spacing", () => {
  const sourceRoot = path.resolve("src");
  const tokenFile = path.resolve("src/app/styles/tokens.css");
  const tokensCss = fs.readFileSync(tokenFile, "utf8");

  it("defines all semantic spacing tokens in :root and @theme inline", () => {
    const themeStart = tokensCss.indexOf("@theme inline");
    expect(themeStart).toBeGreaterThan(-1);

    const rootBlock = tokensCss.slice(0, themeStart);
    const themeBlock = tokensCss.slice(themeStart);

    const missing: string[] = [];
    for (const token of SEMANTIC_SPACING_TOKENS) {
      if (!new RegExp(`--space-${token}\\s*:`).test(rootBlock)) {
        missing.push(`:root --space-${token}`);
      }
      if (!new RegExp(`--spacing-${token}\\s*:\\s*var\\(--space-${token}\\)`).test(themeBlock)) {
        missing.push(`@theme --spacing-${token}`);
      }
    }

    expect(missing).toEqual([]);
  });

  it("forbids space-y-* and off-scale spacing utilities unless annotated with spacing-ignore", () => {
    const sourceFiles: string[] = [];
    const visitDirectory = (directory: string) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          visitDirectory(absolute);
        } else if (
          /\.(ts|tsx)$/.test(entry.name) &&
          !/\.test\./.test(entry.name)
        ) {
          sourceFiles.push(absolute);
        }
      }
    };
    visitDirectory(sourceRoot);

    const disallowedSpacing =
      /(?:^|[\s"'`])(?:[a-z-]+:)*(?:space-y-[A-Za-z0-9_.[\]-]+|(?:gap|mt|mb|p)-(?:2\.5|3\.5|5|7))(?=$|[\s"'`])/g;
    const failures: string[] = [];

    for (const file of sourceFiles) {
      const source = fs.readFileSync(file, "utf8");
      const lines = source.split(/\r?\n/);
      const sourceFile = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );

      const walk = (node: ts.Node) => {
        if (
          ts.isStringLiteral(node) ||
          ts.isNoSubstitutionTemplateLiteral(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) ||
          ts.isTemplateTail(node)
        ) {
          const start = node.getStart(sourceFile);
          disallowedSpacing.lastIndex = 0;
          for (const match of node.text.matchAll(disallowedSpacing)) {
            const loc = sourceFile.getLineAndCharacterOfPosition(
              start + (match.index ?? 0),
            );
            const hasIgnore = [lines[loc.line], lines[loc.line - 1]]
              .filter(Boolean)
              .some((l) => l.includes("spacing-ignore:"));
            if (hasIgnore) continue;
            failures.push(
              `${path.relative(process.cwd(), file)}:${loc.line + 1}:${loc.character + 1} disallowed spacing utility: ${JSON.stringify(match[0].trim())}`,
            );
          }
        }
        ts.forEachChild(node, walk);
      };
      walk(sourceFile);
    }

    expect(failures).toEqual([]);
  });
});
