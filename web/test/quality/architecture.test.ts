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
        !/\.(?:test|spec|d)\.tsx?$/.test(entry.name)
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
  const sources = new Map<string, ts.SourceFile>();

  function sourceSpecifiers(tree: ts.SourceFile) {
    const specifiers: ts.StringLiteralLike[] = [];
    function visit(node: ts.Node) {
      let source: ts.Node | undefined;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        source = node.moduleSpecifier;
      } else if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) &&
            node.expression.text === "require"))
      ) {
        source = node.arguments[0];
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument)
      ) {
        source = node.argument.literal;
      } else if (ts.isExternalModuleReference(node)) {
        source = node.expression;
      }
      if (source && ts.isStringLiteralLike(source)) specifiers.push(source);
      ts.forEachChild(node, visit);
    }
    visit(tree);
    return specifiers;
  }

  for (const [moduleId, file] of modules) {
    const tree = ts.createSourceFile(
      file,
      fs.readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    sources.set(moduleId, tree);
    const dependencies = new Set<string>();
    for (const source of sourceSpecifiers(tree)) {
      const specifier = source.text;
      if (specifier.startsWith("../")) {
        architectureErrors.push(
          `${moduleId}: parent-relative import ${specifier}`,
        );
      }
      if (/^@\/(?:components|hooks|lib|pages|types)(?:\/|$)/.test(specifier)) {
        architectureErrors.push(`${moduleId}: legacy root import ${specifier}`);
      }
      let target: string;
      if (specifier.startsWith("@/"))
        target = path.posix.normalize(specifier.slice(2));
      else if (/^\.\.?\//.test(specifier))
        target = normalize(
          path.posix.join(path.posix.dirname(moduleId), specifier),
        );
      else continue;
      target = target.replace(/[?#].*$/, "").replace(/\.[jt]sx?$/, "");
      const resolved = modules.has(target) ? target : `${target}/index`;
      if (modules.has(resolved)) dependencies.add(resolved);
    }
    graph.set(moduleId, [...dependencies]);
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

  const featureOf = (id: string) => /^features\/([^/]+)\//.exec(id)?.[1];

  it("keeps shared, feature pages and API modules within their boundaries", () => {
    const boundaryErrors: string[] = [];

    for (const [moduleId, dependencies] of graph) {
      for (const dep of dependencies) {
        const owner = featureOf(moduleId);
        if (moduleId.startsWith("shared/") && /^(app|features)\//.test(dep)) {
          boundaryErrors.push(moduleId + " must not import " + dep);
        }
        if (
          owner &&
          owner !== featureOf(dep) &&
          /^features\/[^/]+\/pages\//.test(dep)
        ) {
          boundaryErrors.push(
            moduleId + " must not import another feature's page " + dep,
          );
        }
        if (
          /^(?:shared|features\/[^/]+)\/api(?:\/|$)/.test(moduleId) &&
          /^(?:(?:shared|features\/[^/]+)\/(?:components|pages|hooks)|app\/(?:layouts|pages|hooks|providers|router|theme))(?:\/|$)/.test(
            dep,
          )
        ) {
          boundaryErrors.push(
            moduleId + " must not import presentation module " + dep,
          );
        }
        if (
          /^features\/[^/]+\/lib\//.test(moduleId) &&
          /^features\/[^/]+\/(?:components|pages)\//.test(dep)
        ) {
          boundaryErrors.push(moduleId + " must not import UI module " + dep);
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

    for (const [id, tree] of sources) {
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
    for (const [id, tree] of sources) {
      if (/^features\/[^/]+\/queryKeys$/.test(id)) continue;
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

  it("uses a single name for each query key factory and member", () => {
    const violations: string[] = [];
    for (const [id, tree] of sources) {
      const definitions = new Map<string, string>();
      for (const statement of tree.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const { name, initializer } of statement.declarationList
          .declarations) {
          if (
            !ts.isIdentifier(name) ||
            !name.text.endsWith("QueryKeys") ||
            !initializer
          )
            continue;
          const factory = unwrap(initializer);
          if (
            !/^features\/[^/]+\/queryKeys$/.test(id) ||
            !ts.isObjectLiteralExpression(factory)
          ) {
            violations.push(
              id +
                ": declare " +
                name.text +
                " directly in the owner's queryKeys.ts",
            );
            continue;
          }
          for (const member of factory.properties) {
            if (
              !ts.isPropertyAssignment(member) &&
              !ts.isShorthandPropertyAssignment(member)
            )
              continue;
            const label = name.text + "." + member.name.getText(tree);
            const value = unwrap(
              ts.isPropertyAssignment(member)
                ? member.initializer
                : member.name,
            );
            const expression =
              ts.isArrowFunction(value) && !ts.isBlock(value.body)
                ? unwrap(value.body)
                : value;
            const delegated = ts.isCallExpression(expression)
              ? expression.expression
              : expression;
            const forwardsArguments =
              !ts.isCallExpression(expression) ||
              (ts.isArrowFunction(value) &&
                expression.arguments.length === value.parameters.length &&
                value.parameters.every(
                  ({ name, initializer, dotDotDotToken }, index) =>
                    !initializer &&
                    !dotDotDotToken &&
                    name.getText(tree) ===
                      expression.arguments[index].getText(tree),
                ));
            if (
              forwardsArguments &&
              ts.isPropertyAccessExpression(delegated) &&
              ts.isIdentifier(delegated.expression) &&
              delegated.expression.text.endsWith("QueryKeys")
            ) {
              violations.push(
                id + ": " + label + " aliases " + delegated.getText(tree),
              );
            }
            const definition = factorySignature(value, tree);
            const previous = definitions.get(definition);
            if (previous) {
              violations.push(id + ": " + label + " duplicates " + previous);
            } else {
              definitions.set(definition, label);
            }
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("does not introduce two-way feature dependencies", () => {
    // Existing cache invalidation and training-source dependencies. Remove a
    // pair once either direction is gone so it cannot be reintroduced.
    const existingPairs = [
      "ct <-> projects",
      "deployments <-> evolution",
      "deployments <-> projects",
      "deployments <-> training",
      "evolution <-> monitoring",
      "evolution <-> projects",
      "monitoring <-> projects",
      "overview <-> projects",
    ];
    const edges = new Map<string, string[]>();
    for (const [source, dependencies] of graph) {
      const from = featureOf(source);
      if (!from) continue;
      for (const dependency of dependencies) {
        const to = featureOf(dependency);
        if (!to || to === from) continue;
        const direction = from + " -> " + to;
        const callers = edges.get(direction) ?? [];
        callers.push(source + " -> " + dependency);
        edges.set(direction, callers);
      }
    }

    const actualPairs = new Set<string>();
    const newDependencies: string[] = [];
    for (const [direction, callers] of edges) {
      const [from, to] = direction.split(" -> ");
      const reverse = edges.get(to + " -> " + from);
      if (!reverse || from >= to) continue;
      const pair = from + " <-> " + to;
      actualPairs.add(pair);
      if (!existingPairs.includes(pair))
        newDependencies.push(...callers, ...reverse);
    }
    expect(newDependencies, "New two-way feature dependency").toEqual([]);
    expect(
      existingPairs.filter((pair) => !actualPairs.has(pair)),
      "Remove obsolete feature dependency exceptions",
    ).toEqual([]);
  });

  it("keeps production modules reachable from the Web entry point", () => {
    const reachable = new Set<string>();
    function visit(id: string) {
      if (reachable.has(id)) return;
      reachable.add(id);
      for (const dependency of graph.get(id) ?? []) visit(dependency);
    }

    const html = fs.readFileSync(path.resolve("index.html"), "utf8");
    const entry =
      /<script\b[^>]*\btype="module"[^>]*\bsrc="\/?src\/([^"]+)\.tsx?"/.exec(
        html,
      )?.[1];
    if (!entry || !modules.has(entry))
      throw new Error("Missing Web module entry in index.html");
    visit(entry);
    expect([...modules.keys()].filter((id) => !reachable.has(id))).toEqual([]);
  });
});

function unwrap(node: ts.Expression): ts.Expression {
  if (
    ts.isAsExpression(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    return unwrap(node.expression);
  }
  return node;
}

function factorySignature(value: ts.Expression, tree: ts.SourceFile) {
  const parameters = new Map<string, string>();
  let body = value;
  let defaults: string[] = [];
  if (
    ts.isArrowFunction(value) &&
    !ts.isBlock(value.body) &&
    value.parameters.every(
      ({ name, dotDotDotToken }) => ts.isIdentifier(name) && !dotDotDotToken,
    )
  ) {
    value.parameters.forEach(({ name }, index) =>
      parameters.set(name.getText(tree), "parameter:" + index),
    );
    defaults = value.parameters.map(
      ({ initializer }) => initializer?.getText(tree) ?? "",
    );
    body = unwrap(value.body);
  }
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    body.getText(tree),
  );
  const tokens: string[] = [];
  for (
    let kind = scanner.scan();
    kind !== ts.SyntaxKind.EndOfFileToken;
    kind = scanner.scan()
  ) {
    const text = scanner.getTokenText();
    tokens.push(
      kind === ts.SyntaxKind.Identifier ? (parameters.get(text) ?? text) : text,
    );
  }
  return JSON.stringify([defaults, tokens]);
}
