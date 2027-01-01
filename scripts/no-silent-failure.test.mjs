/** The lint rule that keeps a failed action from going unsaid (tools/eslint/no-silent-failure.mjs, docs/reliability/04-errors.md). */
import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import plugin from "../tools/eslint/no-silent-failure.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
const tester = new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } } });
const inside = (body) => `function Screen() { const quietly = useQuietly(); const save = useMutation(api.x.save); const load = useAction(api.x.load).withOptimisticUpdate(() => 1); ${body} }`;
const bad = (body, messageId) => ({ code: inside(body), errors: [{ messageId }] });

tester.run("no-silent-failure", plugin.rules["no-silent-failure"], {
  valid: [
    inside("const { busy, error, run } = useRun(); return <button onClick={() => void run(() => save({}))}>{error}</button>;"),
    inside("useEffect(() => { quietly(save({}), 'x.save'); }, []); return null;"),
    inside("const go = async () => { await save({}); }; return <button onClick={go} />;"),
    inside("useEffect(() => { void save({}).catch(() => { /* A read marker: marked the next time. */ }); }, []);"),
    inside("save({}).catch((caught) => setProblem(wordsOf(caught)));"),
    inside("const { busy } = useRun(); return busy;"),
    "try { keep(); } catch { /* This browser keeps nothing. */ }",
    // Another function that happens to be called the same is not a request.
    "function save() {} save();",
  ],
  invalid: [
    bad("return <button onClick={() => quietly(save({}), 'x.save')} />;", "quiet"),
    // By way of a named function, and a component's own on… prop.
    bad("const close = () => { quietly(save({}), 'x.save'); leave(); }; return <Dialog onClose={close} />;", "quiet"),
    bad("function close() { quietly(save({}), 'x.save'); } const both = () => { close(); }; return <button onClick={both} />;", "quiet"),
    bad("return <button onClick={() => void save({})} />;", "dropped"),
    bad("useEffect(() => { save({}); }, []);", "dropped"),
    bad("void save({}).catch(() => undefined);", "dropped"),
    bad("void load({}).catch(() => {});", "dropped"),
    bad("return <button onClick={() => void load({}).catch(() => null)} />;", "dropped"),
    bad("const { busy, run } = useRun(); return <button onClick={() => void run(() => save({}))} disabled={busy} />;", "unsaid"),
    { code: "try { keep(); } catch {}", errors: [{ messageId: "emptyCatch" }] },
    { code: "try { keep(); } catch (caught) {}", errors: [{ messageId: "emptyCatch" }] },
  ],
});
