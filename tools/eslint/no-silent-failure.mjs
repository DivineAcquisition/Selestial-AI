/**
 * A failed action says so (docs/reliability/04-errors.md, "What a press must do").
 *
 * Four ways a failure can go unsaid, each refused here:
 *
 * 1. `quiet` A press that hands its work to `quietly()`. That helper is for work the person didn't ask for (a read
 *    marker, a refresh that runs again on its own). What they pressed shows its failure: `useRun()` with
 *    <FormError message={error} onRetry={again} />.
 * 2. `dropped` A mutation or action whose promise nobody reads: `void save(...)`, `save(...)` as a statement, or
 *    `save(...).catch(() => undefined)`. Await it in `run()`, or give it to `quietly()` if nobody asked for it.
 * 3. `emptyCatch` A catch with nothing in it, not even the reason.
 * 4. `unsaid` `useRun()` used without its `error`: it keeps what went wrong, and nothing shows it.
 *
 * Where silence is right, the reason is written where the failure is dropped, as a comment in the empty block.
 */
const PRESSED = /^on[A-Z]/;
const HOOKS = new Set(["useMutation", "useAction"]);
const FUNCTION = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);

/** `() => undefined`, `() => null`, `() => {}`, `() => false`: a handler that says nothing, not even why. */
function saysNothing(node, source) {
  if (!node || !FUNCTION.has(node.type)) return false;
  const { body } = node;
  if (body.type === "BlockStatement") return body.body.length === 0 && source.getCommentsInside(body).length === 0;
  return (body.type === "Identifier" && body.name === "undefined") || (body.type === "Literal" && !body.value) || (body.type === "UnaryExpression" && body.operator === "void") || (body.type === "ObjectExpression" && body.properties.length === 0);
}

const rule = {
  meta: {
    type: "problem",
    docs: { description: "A failed action says so" },
    schema: [],
    messages: {
      quiet: "What a person pressed must say when it fails. Use useRun() and <FormError message={error} onRetry={again} />; quietly() is for work they didn't ask for.",
      dropped: "Nobody hears if {{name}} fails. Await it in run(), or give it to quietly() if the person didn't ask for it.",
      emptyCatch: "An empty catch hides the failure. Say it, report it, or write in the block why nothing needs saying.",
      unsaid: "useRun() keeps what went wrong, and nothing here shows it. Take its `error` and show it with <FormError>.",
    },
  },
  create(context) {
    const source = context.sourceCode;

    /** The variable a name stands for, looked up from where it is used. */
    function variableOf(identifier) {
      for (let scope = source.getScope(identifier); scope; scope = scope.upper) {
        const found = scope.set.get(identifier.name);
        if (found) return found;
      }
      return null;
    }
    const definitionOf = (identifier) => variableOf(identifier)?.defs[0]?.node ?? null;
    function fromHook(identifier, hooks) {
      let init = definitionOf(identifier)?.init;
      // useMutation(...).withOptimisticUpdate(...)
      while (init?.type === "CallExpression" && init.callee.type === "MemberExpression") init = init.callee.object;
      return init?.type === "CallExpression" && init.callee.type === "Identifier" && hooks.has(init.callee.name);
    }

    /** Whether this code runs because of a press: in an `on…` attribute, or in a function only used from one. */
    function pressed(node, seen = new Set()) {
      for (let at = node; at.parent; at = at.parent) {
        const up = at.parent;
        if (up.type === "JSXAttribute") return PRESSED.test(up.name.name?.name ?? up.name.name);
        if (up.type === "Property" && up.value === at && up.key.type === "Identifier" && PRESSED.test(up.key.name) && FUNCTION.has(at.type)) return true;
        if (FUNCTION.has(at.type)) {
          const name = at.type === "FunctionDeclaration" ? at.id : up.type === "VariableDeclarator" && up.id.type === "Identifier" ? up.id : null;
          if (name) {
            const variable = variableOf(name);
            if (!variable || seen.has(variable)) return false;
            seen.add(variable);
            return variable.references.some((reference) => reference.identifier !== name && pressed(reference.identifier, seen));
          }
          if (up.type === "CallExpression" && up.callee.type === "Identifier" && /^use[A-Z]/.test(up.callee.name) && up.callee.name !== "useCallback") return false;
        }
      }
      return false;
    }

    return {
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || node.init?.type !== "CallExpression" || node.init.callee.name !== "useRun") return;
        const names = new Set(node.id.properties.map((property) => property.key?.name));
        if (names.has("run") && !names.has("error")) context.report({ node, messageId: "unsaid" });
      },
      CatchClause(node) {
        if (node.body.body.length === 0 && source.getCommentsInside(node.body).length === 0) context.report({ node, messageId: "emptyCatch" });
      },
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === "Identifier" && fromHook(callee, new Set(["useQuietly"]))) {
          if (pressed(node)) context.report({ node, messageId: "quiet" });
          return;
        }
        if (callee.type !== "Identifier" || !fromHook(callee, HOOKS)) return;
        let at = node;
        if (at.parent.type === "MemberExpression" && at.parent.property.name === "catch" && at.parent.parent.type === "CallExpression" && saysNothing(at.parent.parent.arguments[0], source)) {
          context.report({ node, messageId: "dropped", data: { name: callee.name } });
          return;
        }
        if (at.parent.type === "UnaryExpression" && at.parent.operator === "void") at = at.parent;
        if (at.parent.type === "ExpressionStatement" || (at !== node && at.parent.type === "ArrowFunctionExpression")) context.report({ node, messageId: "dropped", data: { name: callee.name } });
      },
    };
  },
};

const plugin = { rules: { "no-silent-failure": rule } };
export default plugin;
