import path from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const featureOf = (id) => /^features\/([^/]+)\//u.exec(id)?.[1];
const apiModule = /^(?:shared|features\/[^/]+)\/api(?:\/|(?:\.[jt]sx?)?$)/u;
const uiModule =
  /^(?:(?:shared|features\/[^/]+)\/(?:components|pages|hooks)|app\/(?:layouts|pages|hooks|providers|router|theme))(?:\/|$)/u;
const page = /^features\/[^/]+\/pages(?:\/|$)/u;

function relativeToSource(file) {
  return path.relative(src, file).split(path.sep).join("/");
}

const importBoundaries = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      shared: "Shared modules cannot depend on {{ target }}.",
      page: "Import a component or hook instead of another feature's page ({{ target }}).",
      api: "API modules cannot depend on presentation modules ({{ target }}).",
    },
  },
  create(context) {
    const owner = relativeToSource(context.physicalFilename);

    function check(node) {
      const value =
        node?.type === "TemplateLiteral" && node.expressions.length === 0
          ? node.quasis[0].value.cooked
          : node?.type === "Literal"
            ? node.value
            : undefined;
      if (typeof value !== "string") return;
      const specifier = value.replace(/[?#].*$/u, "");
      const target = specifier.startsWith("@/")
        ? path.posix.normalize(specifier.slice(2))
        : specifier.startsWith(".")
          ? path.posix.join(path.posix.dirname(owner), specifier)
          : undefined;
      if (!target) return;

      let messageId;
      if (
        owner.startsWith("shared/") &&
        /^(?:app|features)(?:\/|$)/u.test(target)
      ) {
        messageId = "shared";
      } else if (
        page.test(target) &&
        featureOf(owner) &&
        featureOf(owner) !== featureOf(target)
      ) {
        messageId = "page";
      } else if (apiModule.test(owner) && uiModule.test(target)) {
        messageId = "api";
      }
      if (messageId) context.report({ node, messageId, data: { target } });
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source?.literal ?? node.source),
      TSExternalModuleReference: (node) => check(node.expression),
      'CallExpression[callee.name="require"]': (node) =>
        check(node.arguments[0]),
    };
  },
};

const directCacheMethods = new Set([
  "getQueryData",
  "getQueryState",
  "getQueryDefaults",
  "setQueryData",
  "setQueryDefaults",
]);

function propertyName(node, computed) {
  if (node.type === "Literal") return node.value;
  if (!computed && node.type === "Identifier") return node.name;
}

const canonicalQueryKey = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      inline: "Use the owning feature's queryKeys factory for this query key.",
      alias: "Use the canonical query key factory name {{ name }}.",
    },
  },
  create(context) {
    const factoryFile = /^features\/[^/]+\/queryKeys\.tsx?$/u.test(
      relativeToSource(context.physicalFilename),
    );
    const reported = new Set();

    function checkKey(node, visited = new Set()) {
      if (!node || visited.has(node)) return;
      visited.add(node);
      if (node.type === "ConditionalExpression") {
        checkKey(node.consequent, visited);
        checkKey(node.alternate, visited);
      } else if (node.type === "LogicalExpression") {
        checkKey(node.left, visited);
        checkKey(node.right, visited);
      } else if (
        [
          "TSAsExpression",
          "TSSatisfiesExpression",
          "TSTypeAssertion",
          "TSNonNullExpression",
        ].includes(node.type)
      ) {
        checkKey(node.expression, visited);
      } else if (node.type === "Identifier") {
        for (
          let scope = context.sourceCode.getScope(node);
          scope;
          scope = scope.upper
        ) {
          const variable = scope.set.get(node.name);
          if (!variable) continue;
          for (const definition of variable.defs) {
            if (definition.type === "Variable")
              checkKey(definition.node.init, visited);
          }
          break;
        }
      } else if (node.type === "ArrayExpression" && !reported.has(node)) {
        reported.add(node);
        context.report({ node, messageId: "inline" });
      }
    }

    return {
      Property(node) {
        if (
          !factoryFile &&
          propertyName(node.key, node.computed) === "queryKey"
        ) {
          checkKey(node.value);
        }
      },
      CallExpression({ callee, arguments: args }) {
        if (
          !factoryFile &&
          callee.type === "MemberExpression" &&
          directCacheMethods.has(propertyName(callee.property, callee.computed))
        ) {
          checkKey(args[0]);
        }
      },
      ImportSpecifier(node) {
        const name = propertyName(node.imported, false);
        if (
          typeof name === "string" &&
          /QueryKeys$/u.test(name) &&
          name !== node.local.name
        ) {
          context.report({ node, messageId: "alias", data: { name } });
        }
      },
      ExportSpecifier(node) {
        const name = propertyName(node.local, false);
        if (typeof name === "string" && /QueryKeys$/u.test(name)) {
          context.report({ node, messageId: "alias", data: { name } });
        }
      },
    };
  },
};

export default {
  rules: {
    "import-boundaries": importBoundaries,
    "canonical-query-key": canonicalQueryKey,
  },
};
