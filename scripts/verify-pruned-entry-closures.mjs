// One-off audit tool, not part of the app bundle. See docs/verification/pruned-ui.md.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const [base, work] = process.argv.slice(2);
if (!base || !work) {
  throw new Error(
    "Usage: node scripts/verify-pruned-entry-closures.mjs <baseline-tree> <pruned-tree>",
  );
}
const entries = [
  "index.ts",
  "services/agent-worker/main.ts",
  "modules/inkstone-workspace-access/src/index.ts",
  "app.config.ts",
];
function walk(root, platform, entry) {
  const seen = new Map(),
    dangling = [],
    dynamic = [];
  const add = (p) => {
    if (seen.has(p)) return;
    const code = fs.readFileSync(path.join(root, p));
    seen.set(p, crypto.createHash("sha256").update(code).digest("hex"));
    if (!/\.(?:[mc]?[jt]sx?)$/u.test(p)) return;
    const source = ts.createSourceFile(p, code.toString(), ts.ScriptTarget.Latest, true);
    const edge = (s) => {
      if (s === "inkstone-workspace-access")
        return add("modules/inkstone-workspace-access/src/index.ts");
      if (!s.startsWith(".")) return;
      let unresolved = path.posix.normalize(path.posix.join(path.posix.dirname(p), s));
      const stems = [unresolved];
      // Node ESM entry points can spell .js for a TypeScript source module.
      if (unresolved.endsWith(".js")) stems.push(unresolved.slice(0, -3));
      const candidates = [];
      const exts = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", ".json", ".css"];
      for (const f of stems)
        for (const prefix of [f, f + "/index"]) {
          candidates.push(prefix);
          for (const v of [platform, ...(platform === "web" ? [] : ["native"]), ""])
            for (const ext of exts) candidates.push(prefix + (v ? "." + v : "") + ext);
        }
      for (const k of candidates) {
        const full = path.join(root, k);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          add(k);
          return;
        }
      }
      dangling.push([p, s]);
    };
    const visit = (n) => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier)
        edge(n.moduleSpecifier.text);
      if (
        ts.isImportEqualsDeclaration(n) &&
        ts.isExternalModuleReference(n.moduleReference) &&
        n.moduleReference.expression
      )
        edge(n.moduleReference.expression.text);
      if (ts.isCallExpression(n)) {
        const e = n.expression,
          isReq =
            (ts.isIdentifier(e) && e.text === "require") || e.kind === ts.SyntaxKind.ImportKeyword;
        if (isReq) {
          const a = n.arguments[0];
          if (a && ts.isStringLiteralLike(a)) edge(a.text);
          else dynamic.push(p + ":" + n.getText(source).slice(0, 96));
        }
        if (
          ts.isPropertyAccessExpression(e) &&
          ["require.context", "import.meta.glob"].includes(e.getText(source))
        )
          dynamic.push(p + ":" + n.getText(source).slice(0, 96));
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
  };
  add(entry);
  const pairs = [...seen].sort(([a], [b]) => a.localeCompare(b, "en"));
  return {
    files: pairs.length,
    digest: crypto.createHash("sha256").update(JSON.stringify(pairs)).digest("hex"),
    dangling,
    dynamic,
  };
}
for (const platform of ["android", "ios", "web"])
  for (const entry of entries) {
    const a = walk(base, platform, entry),
      b = walk(work, platform, entry);
    assert.deepEqual(a, b, platform + ": entry graph changed for " + entry);
    assert.deepEqual(a.dangling, [], "Unresolved local module");
    assert.deepEqual(a.dynamic, [], "Computed imports require manual review");
    console.log(platform, entry, a.files, a.digest);
  }
