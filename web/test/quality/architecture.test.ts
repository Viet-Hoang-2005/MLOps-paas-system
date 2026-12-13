// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

describe("Frontend Architecture Boundaries", () => {
  const root = path.resolve("src");
  const normalize = (value: string) => value.replaceAll("\\", "/");
  const files: string[] = [];
  const architectureErrors: string[] = [];
  const allowedRootEntries = new Set([
    "app",
    "assets",
    "features",
    "shared",
    "main.tsx",
  ]);

  it("should only contain allowed root entries in src", () => {
    const rootErrors: string[] = [];
    for (const entry of fs.readdirSync(root)) {
      if (!allowedRootEntries.has(entry)) {
        rootErrors.push(`Unexpected src root entry: ${entry}`);
      }
    }
    expect(rootErrors).toEqual([]);
  });

  function walk(directory: string) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(fullPath);
      else if (
        /\.(?:ts|tsx)$/.test(entry.name) &&
        !/\.test\./.test(entry.name)
      ) {
        files.push(fullPath);
      }
    }
  }

  walk(root);
  const modules = new Map(
    files.map((file) => [
      normalize(path.relative(root, file)).replace(/\.tsx?$/, ""),
      file,
    ]),
  );
  const graph = new Map<string, string[]>();

  for (const [moduleId, file] of modules) {
    const source = fs.readFileSync(file, "utf8");
    const dependencies: string[] = [];
    const matcher = /(?:from\s+|import\s*\(\s*|import\s+)(['"])([^'"]+)\1/g;
    for (const match of source.matchAll(matcher)) {
      const specifier = match[2];
      if (specifier.startsWith("../")) {
        architectureErrors.push(
          `${moduleId}: parent-relative import ${specifier}`,
        );
      }
      if (/^@\/(?:components|hooks|lib|pages|types)(?:\/|$)/.test(specifier)) {
        architectureErrors.push(`${moduleId}: legacy root import ${specifier}`);
      }
      let target: string;
      if (specifier.startsWith("@/")) target = specifier.slice(2);
      else if (specifier.startsWith("./"))
        target = normalize(
          path.posix.join(path.posix.dirname(moduleId), specifier),
        );
      else continue;
      const resolved = modules.has(target) ? target : `${target}/index`;
      if (modules.has(resolved)) dependencies.push(resolved);
    }
    graph.set(moduleId, dependencies);
  }

  it("should not have parent-relative imports or legacy root imports", () => {
    expect(architectureErrors).toEqual([]);
  });

  it("should not contain circular dependencies", () => {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const stack: string[] = [];
    const cycles: string[][] = [];

    function visit(moduleId: string) {
      if (visiting.has(moduleId)) {
        const start = stack.indexOf(moduleId);
        cycles.push([...stack.slice(start), moduleId]);
        return;
      }
      if (visited.has(moduleId)) return;
      visiting.add(moduleId);
      stack.push(moduleId);
      for (const dependency of graph.get(moduleId) ?? []) visit(dependency);
      stack.pop();
      visiting.delete(moduleId);
      visited.add(moduleId);
    }

    for (const moduleId of modules.keys()) visit(moduleId);

    const cycleMessages = cycles.map(
      (cycle) => `Circular dependency: ${cycle.join(" -> ")}`,
    );
    expect(cycleMessages).toEqual([]);
  });

  it("should respect layer boundaries (shared UI/lib/hooks -> no features/app; api/lib -> no components/pages)", () => {
    const boundaryErrors: string[] = [];

    for (const [moduleId, dependencies] of graph) {
      if (
        moduleId.startsWith("shared/components/") ||
        moduleId.startsWith("shared/hooks/") ||
        moduleId.startsWith("shared/lib/")
      ) {
        for (const dep of dependencies) {
          if (dep.startsWith("features/") || dep.startsWith("app/")) {
            boundaryErrors.push(`${moduleId} must not import ${dep}`);
          }
        }
      }

      const featureApiOrLib = moduleId.match(
        /^features\/([^/]+)\/(?:api|lib)\//,
      );
      if (featureApiOrLib) {
        for (const dep of dependencies) {
          if (/^features\/[^/]+\/(?:components|pages)\//.test(dep)) {
            boundaryErrors.push(`${moduleId} must not import UI module ${dep}`);
          }
        }
      }
    }

    expect(boundaryErrors).toEqual([]);
  });

  it("keeps domain transport and server state in their owning features", () => {
    const migrated = new Set([
      "projects",
      "overview",
      "evolution",
      "deployments",
      "training",
    ]);
    const paths = new Set([
      "projectPreviewReferenceDownloadPath",
      "versionReferenceDownloadPath",
    ]);
    const violations: string[] = [];
    expect(modules.has("shared/api/catalogApi")).toBe(false);

    for (const [id, file] of modules) {
      const tree = ts.createSourceFile(
        file,
        fs.readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      const owner = /^features\/([^/]+)\//.exec(id)?.[1];
      const migratedUi =
        owner && migrated.has(owner) && /\/(pages|components)\//.test(id);
      for (const statement of tree.statements) {
        if (
          !ts.isImportDeclaration(statement) ||
          !ts.isStringLiteral(statement.moduleSpecifier)
        )
          continue;
        const target = statement.moduleSpecifier.text;
        const named = statement.importClause?.namedBindings;
        const symbols = named && ts.isNamedImports(named) ? named.elements : [];
        if (
          migratedUi &&
          target === "@tanstack/react-query" &&
          symbols.some((symbol) =>
            ["useQuery", "useQueries", "useMutation"].includes(
              (symbol.propertyName ?? symbol.name).text,
            ),
          )
        ) {
          violations.push(id + " declares server state in UI");
        }
        const foreignApi = /^@\/features\/([^/]+)\/api\//.exec(target)?.[1];
        if (
          owner &&
          foreignApi &&
          foreignApi !== owner &&
          (migrated.has(owner) || migrated.has(foreignApi)) &&
          !statement.importClause?.isTypeOnly &&
          !(
            symbols.length &&
            symbols.every(
              (symbol) =>
                symbol.isTypeOnly ||
                paths.has((symbol.propertyName ?? symbol.name).text),
            )
          )
        ) {
          violations.push(
            id + " imports another feature's transport " + target,
          );
        }
      }
      for (const target of graph.get(id) ?? []) {
        if (
          /^shared\/(api|types)\//.test(id) &&
          /^(features|app)\//.test(target)
        ) {
          violations.push(id + " imports " + target);
        }
        if (/^features\/[^/]+\/api\//.test(id) && /\/hooks\//.test(target)) {
          violations.push(id + " imports hook " + target);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps query key factories and literals in feature queryKeys modules", () => {
    const violations: string[] = [];
    const directMethods = new Set([
      "setQueryData",
      "getQueryData",
      "getQueryState",
      "setQueryDefaults",
      "getQueryDefaults",
    ]);
    for (const [id, file] of modules) {
      if (/^features\/[^/]+\/queryKeys$/.test(id)) continue;
      const source = fs.readFileSync(file, "utf8");
      if (!/queryKey|Keys\b|QueryData|QueryState|QueryDefaults/i.test(source))
        continue;
      const tree = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
      );
      function report(node: ts.Node) {
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
        violations.push(
          id + ":" + (line + 1) + " " + node.getText().slice(0, 90),
        );
      }
      function isArray(node: ts.Expression): boolean {
        if (
          ts.isAsExpression(node) ||
          ts.isParenthesizedExpression(node) ||
          ts.isSatisfiesExpression(node)
        )
          return isArray(node.expression);
        return ts.isArrayLiteralExpression(node);
      }
      function visit(node: ts.Node) {
        if (
          ts.isPropertyAssignment(node) &&
          node.name.getText() === "queryKey" &&
          isArray(node.initializer)
        )
          report(node);
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          directMethods.has(node.expression.name.text) &&
          node.arguments[0] &&
          isArray(node.arguments[0])
        )
          report(node);
        if (
          ts.isVariableDeclaration(node) &&
          node.initializer &&
          ((/Key$/.test(node.name.getText()) && isArray(node.initializer)) ||
            (/Keys$/.test(node.name.getText()) &&
              ts.isObjectLiteralExpression(node.initializer)))
        ) {
          report(node);
        }
        if (
          ts.isImportDeclaration(node) &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          /(?:^|\/)use[A-Z]|\/hooks\//.test(node.moduleSpecifier.text)
        ) {
          const bindings = node.importClause?.namedBindings;
          if (
            bindings &&
            ts.isNamedImports(bindings) &&
            bindings.elements.some((item) =>
              /Keys$/.test((item.propertyName ?? item.name).text),
            )
          ) {
            report(node);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(tree);
    }
    expect(violations).toEqual([]);
  });

  it("should not leave orphan component files with zero importers", () => {
    const inboundCount = new Map<string, number>();
    for (const dependencies of graph.values()) {
      for (const dep of dependencies) {
        inboundCount.set(dep, (inboundCount.get(dep) ?? 0) + 1);
      }
    }

    const orphans: string[] = [];
    for (const moduleId of modules.keys()) {
      const isComponentFile =
        moduleId.startsWith("shared/components/") ||
        /^features\/[^/]+\/components\//.test(moduleId);
      if (isComponentFile && (inboundCount.get(moduleId) ?? 0) === 0) {
        orphans.push(`Unused component module: ${moduleId}`);
      }
    }

    expect(orphans).toEqual([]);
  });
});
