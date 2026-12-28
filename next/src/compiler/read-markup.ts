import type { Expression, JsxAttribute, JsxChild, Node } from "typescript/ast";
import {
	isJsxExpression,
	isJsxFragment,
	isJsxText,
	isNoSubstitutionTemplateLiteral,
	isStringLiteral,
} from "typescript/ast/is";
import type { Checker } from "typescript/sync";
import { attribute } from "../server/runtime.ts";
import {
	declarationOf,
	isDeclaredProp,
	isTagless,
	isTrustedHTML,
	slotsOf,
	typesWithoutText,
} from "./component.ts";
import type { MarkupPiece, Prop } from "./description.ts";
import { fail } from "./fail.ts";
import { TAGS_THAT_DROP_A_LINE_BREAK, TAGS_WITH_RAW_TEXT, TAGS_WITHOUT_END } from "./html.ts";
import { ensureContentIsKept, ensureSlotContentIsKept, ensureTopIsKept } from "./placement.ts";
import {
	attributesOf,
	childrenOf,
	fillsSlot,
	findMarkup,
	fixedNameOf,
	isComponentElement,
	isForHead,
	isMarkup,
	isElement,
	isVisible,
	type Markup,
	type Element,
	spaceOf,
	tagNameOf,
	withoutFragments,
	withoutIndentation,
	withoutParentheses,
} from "./tsx.ts";

const joinStrings = (pieces: MarkupPiece[]): MarkupPiece[] => {
	const joined: MarkupPiece[] = [];

	for (const piece of pieces) {
		const last = joined.at(-1);

		if (piece === "") continue;

		if (typeof piece === "string" && typeof last === "string") {
			joined[joined.length - 1] = last + piece;
		} else {
			joined.push(piece);
		}
	}

	return joined;
};

//text

//JSX and HTML share `&amp;`, so we only escape an & that starts no such name
const escapeLoneAmpersands = (text: string): string =>
	text.replace(/&(?!#\d+;|#x[\da-f]+;|\w+;)/gi, "&amp;");

const readRawText = (node: Element, tag: string): string => {
	const [content, ...others] = childrenOf(node).filter(isVisible);

	if (!content) return "";

	if (others.length === 0 && isJsxExpression(content) && content.expression) {
		if (isNoSubstitutionTemplateLiteral(content.expression)) return content.expression.text;
	}

	return fail(content, `<${tag}> expects one template string without \${…}. Write {\`…\`}.`);
};

//attributes and props

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: "\u00a0",
};

//an attribute goes to the browser with its entities, a prop needs the characters
const withoutEntities = (node: Node, text: string): string =>
	text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (entity, decimal, hex, name) => {
		if (decimal) return String.fromCodePoint(Number(decimal));
		if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));

		return ENTITIES[name] ?? fail(node, `We don't know ${entity} in a prop. Write the character.`);
	});

const textBetweenQuotes = (node: Expression): string => node.getText().slice(1, -1);

const expressionOf = (node: JsxAttribute): Expression => {
	const value = node.initializer;

	if (!value || !isJsxExpression(value) || !value.expression || findMarkup(value.expression)) {
		return fail(node, "Markup as a value isn't supported yet.");
	}

	return value.expression;
};

const sourceOf = (node: JsxAttribute): string => {
	const value = node.initializer;

	if (!value) return "true";

	if (isStringLiteral(value)) {
		return JSON.stringify(withoutEntities(node, textBetweenQuotes(value)));
	}

	return expressionOf(node).getText();
};

const readAttribute = (checker: Checker, node: JsxAttribute): MarkupPiece => {
	const name = node.name.getText();

	if (name.startsWith("on")) fail(node, `The listener \`${name}\` isn't supported yet.`);

	const value = node.initializer;

	if (!value) return attribute(name, true);

	if (isStringLiteral(value)) {
		const text = escapeLoneAmpersands(textBetweenQuotes(value)).replaceAll('"', "&quot;");

		return ` ${name}="${text}"`;
	}

	const expression = expressionOf(node);

	if (typesWithoutText(checker, expression).length > 0) {
		fail(node, `\`${name}\` expects a text, a number or a boolean. Convert the value first.`);
	}

	return { kind: "attribute", name, source: expression.getText() };
};

//elements

const ensureHasText = (checker: Checker, value: Expression): void => {
	const type = typesWithoutText(checker, value).find((member) => !isTrustedHTML(member));

	if (!type) return;

	const name = checker.typeToString(type);
	const fix = name.startsWith("Promise<")
		? "Wait for it with `await` first."
		: "Read a field of it or convert it first.";

	fail(value, `Text expects a string or a number, not ${name}. ${fix}`);
};

const readChild = (checker: Checker, child: JsxChild): MarkupPiece[] => {
	if (isJsxText(child)) return [escapeLoneAmpersands(withoutIndentation(child.getFullText()))];

	//oxlint-disable-next-line no-use-before-define -- mutual recursion
	if (!isJsxExpression(child)) return readElement(checker, child);

	//{/* a comment */}
	if (!child.expression) return [];
	if (findMarkup(child.expression)) fail(child, "Markup inside {…} isn't supported yet.");

	const space = spaceOf(child);

	if (space !== undefined) return [space];

	ensureHasText(checker, child.expression);

	return [{ kind: "text", source: child.expression.getText() }];
};

const readChildren = (checker: Checker, children: readonly JsxChild[]): MarkupPiece[] => {
	const pieces = children.flatMap((child) => readChild(checker, child));

	return joinStrings(pieces);
};

//content without its slot would disappear
const ensureSlotsExist = (checker: Checker, node: Element, children: readonly JsxChild[]): void => {
	const declaration = declarationOf(checker, node);

	if (!declaration) return;

	const slots = slotsOf(declaration);

	for (const child of children.filter(isVisible)) {
		const name = isElement(child) ? fixedNameOf(child, "slot") : "";

		if (slots.has(name)) continue;

		const tag = tagNameOf(node);

		if (!name) fail(child, `<${tag}> expects no content here. Give the component a <slot />.`);

		const known = [...slots.keys()].filter(Boolean).map((known) => `"${known}"`);

		fail(
			child,
			`<${tag}> has no slot "${name}". Its slots with a name: ${known.join(", ") || "none"}.`,
		);
	}
};

const readSlots = (checker: Checker, node: Element): Record<string, MarkupPiece[]> => {
	const children = childrenOf(node).flatMap(withoutFragments);

	ensureSlotsExist(checker, node, children);

	const groups = Object.groupBy(children, (child) =>
		isElement(child) ? fixedNameOf(child, "slot") : "",
	);

	for (const [name, group = []] of Object.entries(groups)) {
		ensureSlotContentIsKept(checker, node, name, group);
	}

	return Object.fromEntries(
		Object.entries(groups)
			.map(([name, group = []]) => [name, readChildren(checker, group)] as const)
			.filter(([, markup]) => markup.length > 0),
	);
};

const readComponentUse = (checker: Checker, node: Element): MarkupPiece => {
	const tag = tagNameOf(node);
	const props: Prop[] = [];
	const attributes: MarkupPiece[] = [];

	for (const item of attributesOf(node)) {
		const name = item.name.getText();

		if (name === "slot" && fillsSlot(node)) continue;

		if (isDeclaredProp(checker, node, name)) {
			props.push({ name, source: sourceOf(item) });

			continue;
		}

		if (isTagless(checker, node)) {
			fail(item, `\`${name}\` expects a tag, but <${tag}> has none. Declare it as a prop.`);
		}

		attributes.push(readAttribute(checker, item));
	}

	return {
		kind: "component",
		name: tag,
		props,
		attributes: joinStrings(attributes),
		slots: readSlots(checker, node),
	};
};

const readNative = (checker: Checker, node: Element): MarkupPiece[] => {
	const tag = tagNameOf(node);
	const children = childrenOf(node);
	const attributes = attributesOf(node)
		.filter(({ name }) => name.getText() !== "slot" || !fillsSlot(node))
		.map((item) => readAttribute(checker, item));

	ensureContentIsKept(checker, node);

	const start = [`<${tag}`, ...attributes, ">"];

	if (TAGS_WITHOUT_END.has(tag)) {
		if (children.length > 0) fail(node, `<${tag}> expects no content. Move it next to the tag.`);

		return start;
	}

	const content = TAGS_WITH_RAW_TEXT.has(tag)
		? [readRawText(node, tag)]
		: readChildren(checker, children);
	const startsWithValue = content.length > 0 && typeof content[0] !== "string";
	const lineBreak = TAGS_THAT_DROP_A_LINE_BREAK.has(tag) && startsWithValue ? "\n" : "";

	return [...start, lineBreak, ...content, `</${tag}>`];
};

const readSlot = (checker: Checker, node: Element): MarkupPiece => {
	for (const item of attributesOf(node)) {
		const name = item.name.getText();

		if (name === "name" || (name === "slot" && fillsSlot(node))) continue;

		fail(
			item,
			`<slot> expects only a name, not \`${name}\`. Put it on an element around the slot.`,
		);
	}

	const fallback = readChildren(checker, childrenOf(node));

	return { kind: "slot", name: fixedNameOf(node, "name"), fallback };
};

const readTag = (checker: Checker, node: Element): MarkupPiece[] => {
	const tag = tagNameOf(node);

	if (tag === "slot") return [readSlot(checker, node)];
	if (tag.includes(".")) fail(node, `The tag <${tag}> isn't supported yet.`);

	return isComponentElement(node) ? [readComponentUse(checker, node)] : readNative(checker, node);
};

const readElement = (checker: Checker, node: Markup): MarkupPiece[] => {
	if (isJsxFragment(node)) return readChildren(checker, node.children);

	const markup = readTag(checker, node);

	return isForHead(node) ? [{ kind: "head", markup: joinStrings(markup) }] : markup;
};

const ensureSlotsAreUnique = (node: Node, names = new Set<string>()): void => {
	if (isElement(node) && tagNameOf(node) === "slot") {
		const name = fixedNameOf(node, "name");

		if (names.has(name)) fail(node, `A component expects each <slot> once, not "${name}" twice.`);

		names.add(name);
	}

	node.forEachChild((child) => {
		ensureSlotsAreUnique(child, names);
	});
};

export const readMarkup = (checker: Checker, yielded: Expression): MarkupPiece[] => {
	const node = withoutParentheses(yielded);

	if (!isMarkup(node)) return fail(node, "A yield without its own markup isn't supported yet.");

	ensureSlotsAreUnique(node);
	ensureTopIsKept(checker, node);

	return joinStrings(readElement(checker, node));
};
