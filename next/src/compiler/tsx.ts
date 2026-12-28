import type {
	Expression,
	JsxAttribute,
	JsxAttributeLike,
	JsxChild,
	JsxElement,
	JsxExpression,
	JsxFragment,
	JsxOpeningElement,
	JsxSelfClosingElement,
	Node,
} from "typescript/ast";
import {
	isJsxAttribute,
	isJsxElement,
	isJsxExpression,
	isJsxFragment,
	isJsxSelfClosingElement,
	isJsxText,
	isParenthesizedExpression,
	isStringLiteral,
	isYieldExpression,
} from "typescript/ast/is";
import { fail } from "./fail.ts";

//questions about a piece of TSX that need no types

export type Element = JsxElement | JsxSelfClosingElement;
export type Markup = Element | JsxFragment;

export const isElement = (node: Node): node is Element =>
	isJsxElement(node) || isJsxSelfClosingElement(node);

export const isMarkup = (node: Node): node is Markup => isElement(node) || isJsxFragment(node);

export const findMarkup = (node: Node): Markup | undefined =>
	isMarkup(node) ? node : node.forEachChild(findMarkup);

export const withoutParentheses = (node: Expression): Expression =>
	isParenthesizedExpression(node) ? withoutParentheses(node.expression) : node;

export const openingOf = (node: Element): JsxOpeningElement | JsxSelfClosingElement =>
	isJsxElement(node) ? node.openingElement : node;

export const childrenOf = (node: Element): readonly JsxChild[] =>
	isJsxElement(node) ? node.children : [];

export const tagNameOf = (node: Element): string => openingOf(node).tagName.getText();

export const isComponentElement = (node: Element): boolean => /^[A-Z]/.test(tagNameOf(node));

//text

//as in all JSX: a line break and the indentation around it are no space
export const withoutIndentation = (text: string): string => {
	const lines = text.split(/\r?\n/);

	return lines
		.map((line, index) => {
			const start = index === 0 ? line : line.replace(/^[ \t]+/, "");

			return index === lines.length - 1 ? start : start.replace(/[ \t]+$/, "");
		})
		.filter((line) => line !== "")
		.join(" ");
};

//attributes

export const ensureSupported = (node: JsxAttributeLike): JsxAttribute => {
	if (!isJsxAttribute(node)) return fail(node, "{...spread} isn't supported yet.");

	const name = node.name.getText();

	if (name === "key") fail(node, "`key` isn't supported yet.");
	if (name === "innerHTML") fail(node, "Write HTML from a string as content: {trustedHTML(…)}.");

	return node;
};

export const attributesOf = (node: Element): JsxAttribute[] =>
	openingOf(node).attributes.properties.map(ensureSupported);

//slots

//like on the platform, only a direct child fills a slot. A fragment is no parent
export const isInComponent = ({ parent }: Node): boolean =>
	isJsxFragment(parent)
		? isInComponent(parent)
		: isJsxElement(parent) && isComponentElement(parent);

//the top of a component's markup, so its parent is the yield itself
export const isOutermost = ({ parent }: Node): boolean =>
	isJsxFragment(parent) || isParenthesizedExpression(parent)
		? isOutermost(parent)
		: isYieldExpression(parent);

//`<slot name="…">` and `slot="…"`: the compiler has to know the name
export const fixedNameOf = (node: Element, attributeName: string): string => {
	const found = attributesOf(node).find(({ name }) => name.getText() === attributeName);

	if (!found) return "";

	const value = found.initializer;

	if (value && isStringLiteral(value)) return value.text;

	return fail(found, `\`${attributeName}\` expects a fixed name here. Write ${attributeName}="…".`);
};

//renderPage is like a layout around the page, so the page's own top can fill its head
export const isForHead = (node: Element): boolean =>
	isOutermost(node) && fixedNameOf(node, "slot") === "head";

export const fillsSlot = (node: Element): boolean => isInComponent(node) || isForHead(node);

export const withoutFragments = (child: JsxChild): readonly JsxChild[] =>
	isJsxFragment(child) ? child.children.flatMap(withoutFragments) : [child];

const isSpace = (text: string): boolean => /^[ \t\r\n]*$/.test(text);

/** The formatter turns a space at the end of a line into `{" "}`, so both are the same to us. */
export const spaceOf = ({ expression }: JsxExpression): string | undefined =>
	expression && isStringLiteral(expression) && expression.text !== "" && isSpace(expression.text)
		? expression.text
		: undefined;

export const isVisible = (child: JsxChild): boolean => {
	if (isJsxText(child)) return !isSpace(child.getFullText());
	if (isJsxExpression(child)) return Boolean(child.expression) && spaceOf(child) === undefined;

	return !isElement(child) || !isForHead(child);
};
