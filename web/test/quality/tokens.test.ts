// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

describe("Frontend Design Tokens - Integrity & Elevation", () => {
  const sourceRoot = path.resolve("src");
  const tokenFile = path.resolve("src/app/styles/tokens.css");
  const tokensCss = fs.readFileSync(tokenFile, "utf8");

  it("should define every CSS variable referenced inside tokens.css", () => {
    const defined = new Set(
      [...tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    );
    const referenced = [
      ...new Set(
        [...tokensCss.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]),
      ),
    ];
    const missing = referenced.filter((name) => !defined.has(name));
    expect(missing).toEqual([]);
  });

  it("should not leak raw hex colors into semantic light/dark sections of tokens.css", () => {
    const semanticStart = tokensCss.indexOf("2. SEMANTIC TOKENS");
    const themeStart = tokensCss.indexOf("@theme inline");
    expect(semanticStart).toBeGreaterThan(-1);
    expect(themeStart).toBeGreaterThan(semanticStart);

    const semanticBlock = tokensCss.slice(semanticStart, themeStart);
    const leakedHex = [...semanticBlock.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(
      (m) => m[0],
    );
    expect(leakedHex).toEqual([]);
  });

  it("should only use semantic shadow utilities (shadow-control, shadow-card, shadow-overlay, shadow-none)", () => {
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

    const disallowedShadow =
      /(?:^|[\s"'`])(?:[a-z-]+:)*shadow-(?:2xs|xs|sm|md|lg|xl|2xl|\(--[^)]+\)|\[[^\]]+\])(?=$|[\s"'`])/g;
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
          disallowedShadow.lastIndex = 0;
          for (const match of node.text.matchAll(disallowedShadow)) {
            const loc = sourceFile.getLineAndCharacterOfPosition(
              start + (match.index ?? 0),
            );
            const hasIgnore = [lines[loc.line], lines[loc.line - 1]]
              .filter(Boolean)
              .some((l) => l.includes("shadow-ignore:"));
            if (hasIgnore) continue;
            failures.push(
              `${path.relative(process.cwd(), file)}:${loc.line + 1}:${loc.character + 1} non-semantic shadow utility: ${JSON.stringify(match[0].trim())}`,
            );
          }
        }
        ts.forEachChild(node, walk);
      };
      walk(sourceFile);
    }

    expect(failures).toEqual([]);
  });

  it("should not reference undefined semantic bg/border/text-color tokens", () => {
    const themeBlock = tokensCss.slice(tokensCss.indexOf("@theme inline"));
    const themeColors = new Set(
      [...themeBlock.matchAll(/--color-([a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    );
    const standardColors = new Set([
      "transparent",
      "current",
      "inherit",
      "none",
      "auto",
    ]);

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

    const failures: string[] = [];
    const bgBorderPattern =
      /(?:^|[\s"'`])(?:[a-z-]+:)*(bg|border)-([a-z][a-z0-9-]+)(?:\/\d+)?(?=$|[\s"'`])/g;
    const textColorPattern =
      /(?:^|[\s"'`])(?:[a-z-]+:)*text-color-([a-z][a-z0-9-]+)(?:\/\d+)?(?=$|[\s"'`])/g;

    for (const file of sourceFiles) {
      const source = fs.readFileSync(file, "utf8");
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
          bgBorderPattern.lastIndex = 0;
          for (const match of node.text.matchAll(bgBorderPattern)) {
            const [, prefix, name] = match;
            if (
              prefix === "bg" &&
              /^(opacity|gradient|linear|radial|conic|clip|origin|fixed|local|scroll|no-repeat|repeat|cover|contain|auto|center|top|bottom|left|right|none|blend)/.test(
                name,
              )
            ) {
              continue;
            }
            if (
              prefix === "border" &&
              /^(0|2|4|8|t|b|l|r|x|y|s|e|solid|dashed|dotted|double|hidden|none|collapse|separate|spacing)(?:-|$)/.test(
                name,
              )
            ) {
              continue;
            }
            if (standardColors.has(name) || themeColors.has(name)) continue;
            const loc = sourceFile.getLineAndCharacterOfPosition(
              start + (match.index ?? 0),
            );
            failures.push(
              `${path.relative(process.cwd(), file)}:${loc.line + 1}:${loc.character + 1} undefined token utility: "${prefix}-${name}"`,
            );
          }

          textColorPattern.lastIndex = 0;
          for (const match of node.text.matchAll(textColorPattern)) {
            const name = `color-${match[1]}`;
            if (themeColors.has(name)) continue;
            const loc = sourceFile.getLineAndCharacterOfPosition(
              start + (match.index ?? 0),
            );
            failures.push(
              `${path.relative(process.cwd(), file)}:${loc.line + 1}:${loc.character + 1} undefined token utility: "text-color-${match[1]}"`,
            );
          }
        }
        ts.forEachChild(node, walk);
      };
      walk(sourceFile);
    }

    expect(failures).toEqual([]);
  });

  it("should only reference defined text-style-* typography utilities", () => {
    const themeBlock = tokensCss.slice(tokensCss.indexOf("@theme inline"));
    const definedTextStyles = new Set(
      [...themeBlock.matchAll(/--text-style-([a-z0-9-]+)\s*:/g)]
        .map((m) => m[1])
        .filter((name) => !name.includes("--")),
    );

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

    const textStylePattern =
      /(?:^|[\s"'`])(?:[a-z-]+:)*text-style-([a-z0-9-]+)(?=$|[\s"'`])/g;
    const failures: string[] = [];

    for (const file of sourceFiles) {
      const source = fs.readFileSync(file, "utf8");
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
          textStylePattern.lastIndex = 0;
          for (const match of node.text.matchAll(textStylePattern)) {
            if (definedTextStyles.has(match[1])) continue;
            const loc = sourceFile.getLineAndCharacterOfPosition(
              start + (match.index ?? 0),
            );
            failures.push(
              `${path.relative(process.cwd(), file)}:${loc.line + 1}:${loc.character + 1} undefined typography token: "text-style-${match[1]}"`,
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
