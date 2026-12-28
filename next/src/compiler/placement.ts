import type { FunctionDeclaration, JsxChild, Node } from "typescript/ast";
import { isFunctionDeclaration, isJsxExpression, isYieldExpression } from "typescript/ast/is";
import type { Checker } from "typescript/sync";
import { declarationOf, hasTag, idOf, isTagless, outermostOf, slotsOf } from "./component.ts";
import { fail } from "./fail.ts";
import { contentTagsOf, isAllowedIn, isHeading, parentTagsOf } from "./html.ts";
import {
	childrenOf,
	type Element,
	fixedNameOf,
	isComponentElement,
	isElement,
	isForHead,
	isVisible,
	type Markup,
	tagNameOf,
	withoutFragments,
} from "./tsx.ts";

//would the browser move a piece of markup somewhere else?

//no tag looks like these. SVG has a <text>
const TEXT = "#text";
const CUSTOM_ELEMENT = "#custom-element";
const OWN_TAG = "#own-tag";

const visibleOf = (children: readonly JsxChild[]): readonly JsxChild[] =>
	children.flatMap(withoutFragments).filter(isVisible);

//a slot stands for its fallback here. What fills it is written somewhere else
const withoutSlots = (child: JsxChild): readonly JsxChild[] =>
	isElement(child) && tagNameOf(child) === "slot"
		? visibleOf(childrenOf(child)).flatMap(withoutSlots)
		: [child];

//the tags that the browser gets for a child. A {value} can be anything
const tagsOf = (checker: Checker, child: JsxChild, path: readonly string[] = []): string[] => {
	if (isJsxExpression(child)) return [];
	if (!isElement(child)) return [TEXT];
	if (!isComponentElement(child)) return [tagNameOf(child)];

	const declaration = declarationOf(checker, child);

	if (!declaration || !isTagless(checker, child)) return [CUSTOM_ELEMENT];

	const id = idOf(declaration);

	if (path.includes(id)) return [];

	return outermostOf(declaration)
		.flatMap(withoutSlots)
		.flatMap((outermost) => tagsOf(checker, outermost, [...path, id]));
};

const declarationAround = (node: Node): FunctionDeclaration =>
	isFunctionDeclaration(node) ? node : declarationAround(node.parent);

//the tags around a piece of markup in the browser: several for a slot that more than one yield has,
//and none at the top of a component without a tag, because we can't know them there
const surroundingTagsOf = (
	checker: Checker,
	node: Node,
	path: readonly string[] = [],
): readonly string[] => {
	const { parent } = node;

	if (isYieldExpression(parent)) {
		return hasTag(checker, declarationAround(parent)) ? [OWN_TAG] : [];
	}

	if (!isElement(parent) || tagNameOf(parent) === "slot") {
		return surroundingTagsOf(checker, parent, path);
	}

	if (!isComponentElement(parent)) return [tagNameOf(parent)];

	const slotName = isElement(node) ? fixedNameOf(node, "slot") : "";

	//oxlint-disable-next-line no-use-before-define -- mutual recursion
	return surroundingTagsOfSlot(checker, parent, slotName, path);
};

const surroundingTagsOfSlot = (
	checker: Checker,
	node: Element,
	slotName: string,
	path: readonly string[] = [],
): readonly string[] => {
	const declaration = declarationOf(checker, node);

	if (!declaration || path.includes(idOf(declaration))) return [];

	const slots = slotsOf(declaration).get(slotName) ?? [];

	return slots.flatMap((slot) => surroundingTagsOf(checker, slot, [...path, idOf(declaration)]));
};

const listOf = (tags: readonly string[]): string => tags.map((tag) => `<${tag}>`).join(" or ");

const messageOf = (parent: string, child: JsxChild, wrong: string): string => {
	const name = isElement(child) ? `<${tagNameOf(child)}>` : "Text";

	if (parent === "head") {
		return `${name} can't be in the <head>. The browser would move it, and everything after it, into the <body>.`;
	}

	if (isHeading(parent)) {
		return `${name} can't be directly in <${parent}>. The browser would move it.`;
	}

	const place = parent === OWN_TAG ? "the component's own tag" : `<${parent}>`;
	const parents = parentTagsOf(wrong);
	const expected =
		parents.length > 0
			? `${name} expects ${listOf(parents)} around it, not ${place}.`
			: `${place} expects ${listOf(contentTagsOf(parent))} in it, not ${name}.`;

	return `${expected} The browser would move it.`;
};

const ensureKept = (checker: Checker, parent: string, children: readonly JsxChild[]): void => {
	for (const child of children.flatMap(withoutSlots)) {
		const wrong = tagsOf(checker, child).find((tag) => !isAllowedIn(parent, tag));

		if (wrong) fail(child, messageOf(parent, child, wrong));
	}
};

export const ensureContentIsKept = (checker: Checker, node: Element): void => {
	ensureKept(checker, tagNameOf(node), visibleOf(childrenOf(node)));
};

export const ensureSlotContentIsKept = (
	checker: Checker,
	node: Element,
	slotName: string,
	children: readonly JsxChild[],
): void => {
	for (const parent of surroundingTagsOfSlot(checker, node, slotName)) {
		ensureKept(checker, parent, visibleOf(children));
	}
};

export const ensureTopIsKept = (checker: Checker, node: Markup): void => {
	const forHead = withoutFragments(node).filter((child) => isElement(child) && isForHead(child));

	ensureKept(checker, "head", forHead);

	for (const parent of surroundingTagsOf(checker, node)) {
		ensureKept(checker, parent, visibleOf([node]));
	}
};
