import type { FunctionDeclaration, JsxChild } from "typescript/ast";
import { isJsxExpression } from "typescript/ast/is";
import type { Checker } from "typescript/sync";
import { canShowNothing, declarationOf, idOf, outermostOf } from "./component.ts";
import { fail } from "./fail.ts";
import {
	hasNestingRule,
	isAllowedAgainIn,
	isRefusedInside,
	TAGS_WITH_NESTING_RULE,
} from "./html.ts";
import {
	childrenOf,
	type Element,
	fixedNameOf,
	isComponentElement,
	isElement,
	isVisible,
	tagNameOf,
	withoutFragments,
} from "./tsx.ts";

//would the browser end an element early, because of something deeper inside it? placement.ts looks
//at two neighbors, but here the two can be far apart and in different components. So we look at
//each component once and keep what matters to the ones that use it

interface OpenElement {
	tag: string;
	//"outside" stands for an element that may be around the component where it's used
	from: "here" | "outside" | Element;
}

//the tag of an element outside → the first tag in here that would end it
type Refusals = Map<string, string>;

interface SlotNesting {
	open: readonly OpenElement[];
	fallback: Refusals;
}

interface Nesting {
	refusals: Refusals;
	//every yield can have a slot with the same name
	slots: Map<string, SlotNesting[]>;
}

const createNesting = (): Nesting => ({ refusals: new Map(), slots: new Map() });

interface Context {
	checker: Checker;
	known: Map<string, Nesting>;
}

const OUTSIDE: readonly OpenElement[] = TAGS_WITH_NESTING_RULE.map((tag) => ({
	tag,
	from: "outside",
}));

const contentOf = (node: Element): readonly JsxChild[] =>
	childrenOf(node).flatMap(withoutFragments).filter(isVisible);

const slotNameOf = (child: JsxChild): string =>
	isElement(child) ? fixedNameOf(child, "slot") : "";

const isSlot = (child: JsxChild): child is Element =>
	isElement(child) && tagNameOf(child) === "slot";

//then the fallback of the slot around it appears
const canBeEmpty = (checker: Checker, child: JsxChild): boolean => {
	if (isJsxExpression(child)) {
		return Boolean(child.expression && canShowNothing(checker, child.expression));
	}

	return isSlot(child) && contentOf(child).every((inner) => canBeEmpty(checker, inner));
};

const messageOf = (tag: string, node: Element, outer: OpenElement): string => {
	const inner = isComponentElement(node) ? `<${tag}> from <${tagNameOf(node)}>` : `<${tag}>`;
	const place =
		outer.from === "here" || outer.from === "outside"
			? `<${outer.tag}>`
			: `the <${outer.tag}> of <${tagNameOf(outer.from)}>`;

	return `${inner} can't be inside ${place}. The browser would move it.`;
};

const addRefusal = (
	refusals: Refusals,
	outer: OpenElement,
	tag: string | undefined,
	node: Element,
): void => {
	if (!tag) return;
	if (outer.from !== "outside") fail(node, messageOf(tag, node, outer));
	if (!refusals.has(outer.tag)) refusals.set(outer.tag, tag);
};

//what is around the content of a slot: elements of the used component, and those around its use
const openInSlot = (
	slot: SlotNesting,
	open: readonly OpenElement[],
	use: Element,
): readonly OpenElement[] =>
	slot.open.flatMap((element) =>
		element.from === "outside"
			? open.filter(({ tag }) => tag === element.tag)
			: [{ tag: element.tag, from: use }],
	);

const readNesting = ({ checker, known }: Context, declaration: FunctionDeclaration): Nesting => {
	const id = idOf(declaration);
	const nesting = known.get(id) ?? createNesting();

	if (known.has(id)) return nesting;

	//already now, because a component can contain itself
	known.set(id, nesting);

	const readFallbacks = (
		node: Element,
		{ slots }: Nesting,
		open: readonly OpenElement[],
		refusals: Refusals,
	): void => {
		for (const [slotName, places] of slots) {
			const content = contentOf(node).filter((child) => slotNameOf(child) === slotName);

			if (!content.every((child) => canBeEmpty(checker, child))) continue;

			//when our own slot is passed on, the fallback behind it appears only if ours is empty
			const passed = content.find(isSlot);
			const own = passed && nesting.slots.get(fixedNameOf(passed, "name"))?.at(-1);
			const target = own ? own.fallback : refusals;

			for (const outer of open) {
				for (const { fallback } of places) {
					addRefusal(target, outer, fallback.get(outer.tag), node);
				}
			}
		}
	};

	const readUse = (node: Element, open: readonly OpenElement[], refusals: Refusals): void => {
		const used = declarationOf(checker, node);
		const inside = used ? readNesting({ checker, known }, used) : createNesting();

		for (const outer of open) addRefusal(refusals, outer, inside.refusals.get(outer.tag), node);

		for (const [slotName, content] of Map.groupBy(contentOf(node), slotNameOf)) {
			const slots = inside.slots.get(slotName);
			const places = slots ? slots.map((slot) => openInSlot(slot, open, node)) : [open];

			//oxlint-disable-next-line no-use-before-define -- mutual recursion
			for (const place of places) readAll(content, place, refusals);
		}

		readFallbacks(node, inside, open, refusals);
	};

	const readElement = (node: Element, open: readonly OpenElement[], refusals: Refusals): void => {
		const tag = tagNameOf(node);

		for (const outer of open) {
			if (isRefusedInside(outer.tag, tag)) addRefusal(refusals, outer, tag, node);
		}

		const stillOpen = open.filter((outer) => !isAllowedAgainIn(outer.tag, tag));
		const opened: OpenElement[] = hasNestingRule(tag) ? [{ tag, from: "here" }] : [];

		//oxlint-disable-next-line no-use-before-define -- mutual recursion
		readAll(contentOf(node), [...stillOpen, ...opened], refusals);
	};

	const readAll = (
		children: readonly JsxChild[],
		open: readonly OpenElement[],
		refusals: Refusals,
	): void => {
		for (const node of children.filter(isElement)) {
			if (isComponentElement(node)) {
				readUse(node, open, refusals);
			} else if (isSlot(node)) {
				const slot: SlotNesting = { open, fallback: new Map() };
				const name = fixedNameOf(node, "name");

				nesting.slots.set(name, [...(nesting.slots.get(name) ?? []), slot]);
				readAll(contentOf(node), open, slot.fallback);
			} else {
				readElement(node, open, refusals);
			}
		}
	};

	readAll(outermostOf(declaration), OUTSIDE, nesting.refusals);

	return nesting;
};

/** Follows the markup through components and slots, the way the browser gets it. */
export const ensureNestingIsKept = (
	checker: Checker,
	declarations: readonly FunctionDeclaration[],
): void => {
	const context = { checker, known: new Map<string, Nesting>() };

	for (const declaration of declarations) readNesting(context, declaration);
};
