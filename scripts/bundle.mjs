// One bundle, with the bindings the engine can fold.
//
// esbuild makes a `var` of every top-level `const`, class and function of the
// modules it joins. To V8 those are variables: optimized code loads `stack` and
// checks its shape at every use, and before every call it loads the callee and
// compares it with the one it has inlined. A constant is a value in the code.
// So the bundle is made in two steps: esbuild joins the modules, whatever
// nothing assigns becomes a `const`, and esbuild minifies the result.
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const ts = require("typescript");

const { SyntaxKind } = ts;

/** Every name in a declaration, in the target of an assignment, or in what runs at once. */
function names(node, found = []) {
  if (ts.isIdentifier(node)) found.push(node.text);
  else if (ts.isBindingElement(node)) names(node.name, found);
  // The body of a function runs later, when all of the module is there.
  else if (!ts.isFunctionLike(node)) ts.forEachChild(node, (child) => void names(child, found));
  return found;
}

/** Names the program assigns after their declaration, in whatever scope. */
function assigned(tree) {
  const found = new Set();
  const add = (target) => names(target).forEach((name) => found.add(name));
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= SyntaxKind.FirstAssignment && node.operatorToken.kind <= SyntaxKind.LastAssignment) {
      if (!ts.isPropertyAccessExpression(node.left) && !ts.isElementAccessExpression(node.left)) add(node.left);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken)) {
      if (ts.isIdentifier(node.operand)) add(node.operand);
    } else if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) add(node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/**
 * The same program with a `const` for every top-level `var` that has a value
 * and for every function nothing assigns. A constant does not exist before its
 * text, so what an earlier statement needs stays as it is. Lines stay where
 * they are, so a source map of the program still leads to them.
 */
export function constants(code) {
  const tree = ts.createSourceFile("bundle.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const variable = assigned(tree);
  const needed = new Set();
  const free = (name) => !variable.has(name) && !needed.has(name);
  const edits = [];
  for (const statement of tree.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      if (!statement.name || !free(statement.name.text)) continue;
      const { name } = statement;
      const start = statement.getStart(tree);
      edits.push([start, name.end, `const ${name.text} = ${code.slice(start, name.getStart(tree)).trimEnd()}`], [statement.end, statement.end, ";"]);
    } else if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.BlockScoped) === 0) {
      const { declarations } = statement.declarationList;
      const constant = declarations.every(({ name, initializer }) => {
        const own = names(name);
        // An initializer that mentions its own name relies on `var`.
        return initializer !== undefined && own.every(free) && !names(initializer).some((it) => own.includes(it));
      });
      const start = statement.getStart(tree);
      if (constant) edits.push([start, start + "var".length, "const"]);
    }
    names(statement).forEach((name) => needed.add(name));
  }
  let out = "";
  let from = 0;
  for (const [start, end, text] of edits) {
    out += code.slice(from, start) + text;
    from = end;
  }
  return out + code.slice(from);
}

/**
 * esbuild.build of one entry into `outfile`. Returns the cache of mangled
 * property names and the names the entry exports.
 */
export async function bundle({ outfile, banner, legalComments, sourcemap = false, minify = false, minifySyntax = minify, minifyWhitespace = minify, minifyIdentifiers = minify, mangleProps, mangleCache, ...options }) {
  const { format, target, platform, logLevel } = options;
  // A name of its own for the program in between: esbuild refuses to write over what it reads.
  const sourcefile = `${path.basename(outfile)}.joined.js`;
  const joined = await esbuild.build({ ...options, bundle: true, metafile: true, write: false, outfile, sourcemap: sourcemap ? "inline" : false });
  const result = await esbuild.build({
    stdin: { contents: constants(joined.outputFiles[0].text), loader: "js", resolveDir: path.dirname(outfile), sourcefile },
    format, target, platform, logLevel, outfile, banner, legalComments, sourcemap,
    minifySyntax, minifyWhitespace, minifyIdentifiers,
    ...(mangleProps && { mangleProps, mangleCache }),
  });
  return { mangleCache: result.mangleCache, exports: Object.values(joined.metafile.outputs).find((output) => output.entryPoint)?.exports };
}
