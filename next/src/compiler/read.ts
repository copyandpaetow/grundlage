import { resolve } from "node:path";
import type {
	BindingElement,
	FunctionDeclaration,
	Node,
	SourceFile,
	Statement,
} from "typescript/ast";
import { SyntaxKind } from "typescript/ast";
import {
	isExpressionStatement,
	isFunctionDeclaration,
	isFunctionLike,
	isIdentifier,
	isObjectBindingPattern,
	isReturnStatement,
	isYieldExpression,
} from "typescript/ast/is";
import { API, type Checker, type Diagnostic } from "typescript/sync";
import { hasTag } from "./component.ts";
import type { ComponentDescription, FileDescription, Prop, Step } from "./description.ts";
import { fail, placeOf } from "./fail.ts";
import { ensureNestingIsKept } from "./nesting.ts";
import { readMarkup } from "./read-markup.ts";
import { findMarkup } from "./tsx.ts";

interface Context {
	checker: Checker;
	prefix: string | undefined;
}

//FoodRow → food-row. A custom element needs a hyphen, so Box → box-, or blog-box with a prefix
const tagOf = (name: string, prefix: string | undefined): string => {
	const words = name.replace(/(?<=[a-z\d])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, "-").toLowerCase();

	if (prefix) return `${prefix}-${words}`;

	return words.includes("-") ? words : `${words}-`;
};

const readProp = (element: BindingElement): Prop => {
	const { name, propertyName, dotDotDotToken } = element;

	if (!name || !isIdentifier(name) || dotDotDotToken) {
		return fail(element, "A prop that is taken apart further isn't supported yet.");
	}

	const markup = findMarkup(element);

	if (markup) fail(markup, "Markup as a value isn't supported yet.");

	return { name: (propertyName ?? name).getText(), source: element.getText() };
};

const readProps = ({ parameters }: FunctionDeclaration): Prop[] => {
	const [props, context] = parameters;

	if (context) fail(context, "The second parameter isn't supported yet.");
	if (!props) return [];

	if (!isObjectBindingPattern(props.name)) {
		return fail(props, "Props without { … } around their names aren't supported yet.");
	}

	return props.name.elements.map(readProp);
};

//a function inside the body has yields of its own
const hasYield = (node: Node): boolean =>
	isYieldExpression(node) ||
	(!isFunctionLike(node) && Boolean(node.forEachChild((child) => hasYield(child) || undefined)));

const ensureNoValueIsReturned = (node: Node): void => {
	if (isReturnStatement(node) && node.expression) {
		fail(node, "A return above the first yield expects no value. Yield the markup, then return.");
	}

	if (isFunctionLike(node)) return;

	node.forEachChild(ensureNoValueIsReturned);
};

const readStep = (checker: Checker, statement: Statement): Step => {
	if (isExpressionStatement(statement) && isYieldExpression(statement.expression)) {
		const { expression } = statement.expression;

		return { kind: "yield", markup: expression ? readMarkup(checker, expression) : [] };
	}

	if (hasYield(statement)) fail(statement, "A yield inside other code isn't supported yet.");

	const markup = findMarkup(statement);

	if (markup) fail(markup, "Markup outside of a yield isn't supported yet.");

	const kind = isFunctionDeclaration(statement) ? "function" : "statement";

	return { kind, source: statement.getText() };
};

const readSteps = (checker: Checker, statements: readonly Statement[]): Step[] => {
	for (const statement of statements) {
		if (hasYield(statement)) break;

		ensureNoValueIsReturned(statement);
	}

	return statements.map((statement) => readStep(checker, statement));
};

const nameOf = (declaration: FunctionDeclaration): string => declaration.name?.getText() ?? "";

const isComponent = (statement: Statement): statement is FunctionDeclaration =>
	isFunctionDeclaration(statement) &&
	Boolean(statement.asteriskToken) &&
	/^[A-Z]/.test(nameOf(statement));

const readComponent = (
	{ checker, prefix }: Context,
	node: FunctionDeclaration,
): ComponentDescription => {
	const name = nameOf(node);
	const modifiers = (node.modifiers ?? []).map(({ kind }) => kind);
	const statements = node.body?.statements ?? [];

	if (modifiers.includes(SyntaxKind.DefaultKeyword)) {
		fail(node, `\`${name}\` expects a named export, not a default one. Remove \`default\`.`);
	}

	return {
		name,
		isExported: modifiers.includes(SyntaxKind.ExportKeyword),
		isAsync: modifiers.includes(SyntaxKind.AsyncKeyword),
		tag: hasTag(checker, node) ? tagOf(name, prefix) : undefined,
		props: readProps(node),
		steps: readSteps(checker, statements),
	};
};

const ensureNoMarkup = (statement: Statement): void => {
	const markup = findMarkup(statement);

	if (markup) {
		fail(markup, "Markup expects a component around it: `function* FoodRow() { yield … }`.");
	}
};

const readFile = (context: Context, file: SourceFile): FileDescription => {
	const { text } = file;
	const pieces: FileDescription["pieces"] = [];
	let end = 0;

	for (const statement of file.statements) {
		if (!isComponent(statement)) {
			ensureNoMarkup(statement);

			continue;
		}

		pieces.push(text.slice(end, statement.getStart()), readComponent(context, statement));
		end = statement.end;
	}

	return { path: file.fileName, pieces: [...pieces, text.slice(end)] };
};

//the browser takes each tag once
const ensureTagsAreUnique = (
	{ checker, prefix }: Context,
	declarations: readonly FunctionDeclaration[],
): void => {
	const owners = new Map<string, FunctionDeclaration>();

	for (const declaration of declarations) {
		if (!hasTag(checker, declaration)) continue;

		const name = nameOf(declaration);
		const tag = tagOf(name, prefix);
		const owner = owners.get(tag);

		if (owner) {
			fail(
				declaration,
				`\`${name}\` expects a tag of its own, but <${tag}> belongs to \`${nameOf(owner)}\` in ${placeOf(owner)}. Rename one of them.`,
			);
		}

		owners.set(tag, declaration);
	}
};

//the first message only says that two types differ, the ones below it say where
const detailsOf = ({ text, messageChain }: Diagnostic): string => {
	const next = messageChain?.at(-1);

	return next ? `${text} ${detailsOf(next)}` : text;
};

const lineOf = (error: Diagnostic): string => {
	const { fileName, startPosition, messageChain } = error;
	const line = (startPosition?.line ?? 0) + 1;

	return `${fileName}:${line}: ${detailsOf(messageChain?.at(-1) ?? error)}`;
};

const ensureNoErrors = (errors: readonly Diagnostic[]): void => {
	if (errors.length > 0) throw new Error(errors.map(lineOf).join("\n"));
};

export interface ReadOptions {
	/** The path of the project's tsconfig.json. We compile every .tsx file that belongs to it. */
	tsconfig: string;
	/** Starts the tag of every component: with "blog", Box is <blog-box>. */
	prefix?: string;
}

export const readProject = ({ tsconfig, prefix }: ReadOptions): FileDescription[] => {
	const typescript = new API();

	try {
		const snapshot = typescript.createSnapshot({ openProjects: [resolve(tsconfig)] });
		const [project] = snapshot.getProjects();

		if (!project) throw new Error(`We found no project at ${tsconfig}.`);

		const { program, checker } = project;
		const paths = program
			.getSourceFileNames()
			.filter((path) => path.endsWith(".tsx") && !path.includes("/node_modules/"));

		//the parser repairs broken TSX without a word, so we ask for its errors before we read a file
		ensureNoErrors(program.getSyntacticDiagnostics(paths));

		const context = { checker, prefix };
		const files = paths
			.map((path) => program.getSourceFile(path))
			.filter((file) => file !== undefined);
		const descriptions = files.map((file) => readFile(context, file));

		const declarations = files.flatMap(({ statements }) => statements.filter(isComponent));

		ensureNestingIsKept(checker, declarations);
		ensureTagsAreUnique(context, declarations);

		//last, because our own errors say more about the markup
		ensureNoErrors(program.getSemanticDiagnostics(paths));

		return descriptions;
	} finally {
		typescript.close();
	}
};
