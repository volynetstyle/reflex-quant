// esbuild mangles by name, not by TypeScript type. Derive the whitelist from
// the graph schema and reject uses where those names belong to another shape.
import path from "node:path";
import { createRequire } from "node:module";

export function graphFields(root) {
  const ts = createRequire(path.join(root, "package.json"))("typescript");
  const configFile = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
  if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"));
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
  if (config.errors.length) throw new Error(ts.flattenDiagnosticMessageText(config.errors[0].messageText, "\n"));
  const program = ts.createProgram(config.fileNames, config.options);
  const checker = program.getTypeChecker();
  const graph = program.getSourceFile(path.join(root, "src/graph.ts"));
  if (!graph) throw new Error("property mangling: cannot find graph.ts");

  const declarations = new Set();
  const types = new Set();
  const shapes = {};
  for (const name of ["Node", "Edge"]) {
    const shape = graph.statements.find((statement) => (ts.isInterfaceDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name);
    if (!shape || shape.heritageClauses?.length) throw new Error(`property mangling: cannot inspect ${name}`);
    types.add(checker.getSymbolAtLocation(shape.name));
    shapes[name] = shape.members.filter((member) => !ts.isConstructorDeclaration(member)).map((member) => {
      if (!(ts.isPropertySignature(member) || ts.isPropertyDeclaration(member)) || !member.name || !ts.isIdentifier(member.name)) {
        throw new Error(`property mangling: ${name} must contain named properties only`);
      }
      declarations.add(member);
      return member.name.text;
    });
    if (!shapes[name].length) throw new Error(`property mangling: ${name} has no fields`);
  }
  // The public handle types are brands over Node, even though their fields
  // are deliberately hidden from the type checker.
  const entry = program.getSourceFile(path.join(root, "src/index.ts"));
  for (const statement of entry?.statements ?? []) {
    if (ts.isInterfaceDeclaration(statement) && ["Readable", "Signal", "Computed", "Effect"].includes(statement.name.text)) {
      types.add(checker.getSymbolAtLocation(statement.name));
    }
  }
  const fields = [...new Set([...shapes.Node, ...shapes.Edge])];
  const fieldSet = new Set(fields);
  const isGraphType = (type) => type.isUnionOrIntersection()
    ? type.types.some(isGraphType)
    : types.has(type.symbol) || types.has(type.aliasSymbol);
  const isGraphField = (symbol) => symbol?.declarations?.some((declaration) => declarations.has(declaration)) ?? false;

  for (const file of program.getSourceFiles().filter((source) => !source.isDeclarationFile)) {
    const reject = (node, reason) => {
      const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
      throw new Error(`property mangling: ${path.relative(root, file.fileName)}:${line + 1}:${character + 1}: ${reason}`);
    };
    function visit(node) {
      if (ts.isPropertyAccessExpression(node) && fieldSet.has(node.name.text) && !isGraphField(checker.getSymbolAtLocation(node.name))) {
        reject(node, `.${node.name.text} is reserved for Node and Edge`);
      }
      if (ts.isElementAccessExpression(node) && isGraphType(checker.getTypeAtLocation(node.expression))) {
        reject(node, "use direct property access on Node and Edge");
      }
      if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) && ts.isObjectLiteralExpression(node.parent)) {
        const name = node.name;
        const context = checker.getContextualType(node.parent);
        if (ts.isIdentifier(name) && fieldSet.has(name.text) && !isGraphField(context && checker.getPropertyOfType(context, name.text))) {
          reject(node, `${name.text} is reserved for Node and Edge`);
        }
        if (!ts.isIdentifier(name) && context && isGraphType(context)) {
          reject(node, "use unquoted, non-computed Node and Edge property names");
        }
      }
      if (ts.isClassElement(node) && !declarations.has(node) && node.name && ts.isIdentifier(node.name) && fieldSet.has(node.name.text)) {
        reject(node, `${node.name.text} is reserved for Node and Edge`);
      }
      if (ts.isEnumMember(node) && ts.isIdentifier(node.name) && fieldSet.has(node.name.text)) {
        reject(node, `${node.name.text} is reserved for Node and Edge`);
      }
      if (ts.isParameter(node) && ts.isConstructorDeclaration(node.parent) && node.modifiers?.length &&
          ts.isIdentifier(node.name) && fieldSet.has(node.name.text)) {
        reject(node, `${node.name.text} is reserved for Node and Edge`);
      }
      if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
        const name = node.propertyName ?? node.name;
        if (ts.isIdentifier(name) && fieldSet.has(name.text)) reject(node, `do not destructure reserved property ${name.text}`);
        if (isGraphType(checker.getTypeAtLocation(node.parent))) reject(node, "do not destructure Node or Edge");
      }
      if (ts.isSpreadAssignment(node) && isGraphType(checker.getTypeAtLocation(node.expression))) {
        reject(node, "do not spread Node or Edge");
      }
      if (ts.isForInStatement(node) && isGraphType(checker.getTypeAtLocation(node.expression))) {
        reject(node, "do not enumerate Node or Edge");
      }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword && isGraphType(checker.getTypeAtLocation(node.right))) {
        reject(node, "do not inspect property names on Node or Edge");
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
          ["Object", "Reflect", "JSON"].includes(node.expression.expression.text) &&
          node.arguments.some((argument) => isGraphType(checker.getTypeAtLocation(argument)))) {
        reject(node, "do not reflect on Node or Edge");
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }

  return { shapes, fields };
}
