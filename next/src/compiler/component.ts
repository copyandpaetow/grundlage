import type { Expression, FunctionDeclaration, JsxChild, Node, Statement } from "typescript/ast";
import { isExpressionStatement, isFunctionDeclaration, isYieldExpression } from "typescript/ast/is";
import { type Checker, SignatureKind, type Type, TypeFlags } from "typescript/sync";
import { TAGS_WITHOUT_OWNER } from "./html.ts";
import {
	type Element,
	fixedNameOf,
	isComponentElement,
	isElement,
	isMarkup,
	isVisible,
	openingOf,
	tagNameOf,
	withoutFragments,
	withoutParentheses,
} from "./tsx.ts";

//what we find out about a component where it is used, also when it stands in another file

const membersOf = (type: Type): readonly Type[] => (type.isUnionType() ? type.getTypes() : [type]);

interface Use {
	declaration: FunctionDeclaration | undefined;
	//with a default, as in `({ day }: Props = {})`, there is a second one: `undefined`
	propsTypes: readonly Type[];
}

const findUse = (checker: Checker, node: Element): Use => {
	const type = checker.getTypeAtLocation(openingOf(node).tagName);
	const signature = type && checker.getSignaturesOfType(type, SignatureKind.Call)[0];

	if (!signature) return { declaration: undefined, propsTypes: [] };

	const declaration = signature.declaration?.resolve();
	const props = checker.getParameterType(signature, 0);

	return {
		declaration: declaration && isFunctionDeclaration(declaration) ? declaration : undefined,
		propsTypes: props ? membersOf(props) : [],
	};
};

//TypeScript runs in another process, so each question costs time and we ask once per element
const uses = new WeakMap<Element, Use>();

const useOf = (checker: Checker, node: Element): Use => {
	const use = uses.get(node) ?? findUse(checker, node);

	uses.set(node, use);

	return use;
};

/** `undefined` for a component we can't look into, such as one that arrives as a prop. */
export const declarationOf = (checker: Checker, node: Element): FunctionDeclaration | undefined =>
	useOf(checker, node).declaration;

export const idOf = (declaration: FunctionDeclaration): string =>
	`${declaration.getSourceFile().fileName}:${declaration.pos}`;

const isFunction = (checker: Checker, type: Type): boolean =>
	membersOf(type).some(
		(member) => checker.getSignaturesOfType(member, SignatureKind.Call).length > 0,
	);

const typeOfProp = (checker: Checker, node: Element, name: string): Type | undefined => {
	for (const type of useOf(checker, node).propsTypes) {
		const prop = checker.getPropertyOfType(type, name);

		if (prop) return checker.getTypeOfSymbol(prop);
	}

	return undefined;
};

/** `onremove` with a function is a listener even when it's declared, `online` can be a prop. */
export const isDeclaredProp = (checker: Checker, node: Element, name: string): boolean => {
	const type = typeOfProp(checker, node, name);

	return Boolean(type && !(name.startsWith("on") && isFunction(checker, type)));
};

const hasText = (type: Type): boolean => {
	//a string with a brand, `string & { … }`, is still a string
	if (type.isIntersectionType()) return type.getTypes().some(hasText);

	return !(type.flags & (TypeFlags.Object | TypeFlags.NonPrimitive | TypeFlags.ESSymbolLike));
};

const typesOf = (checker: Checker, value: Expression): readonly Type[] => {
	const type = checker.getTypeAtLocation(value);

	if (!type) return [];

	return membersOf(type).flatMap((member) =>
		membersOf(checker.getBaseConstraintOfType(member) ?? member),
	);
};

/** Objects and functions have no text. TypeScript doesn't check children and `data-*`. */
export const typesWithoutText = (checker: Checker, value: Expression): readonly Type[] =>
	//`unknown` becomes {} after a `??`, and that can still be a text
	typesOf(checker, value).filter((type) => !hasText(type) && checker.typeToString(type) !== "{}");

const TYPES_THAT_SHOW_NOTHING =
	TypeFlags.Any |
	TypeFlags.Unknown |
	TypeFlags.Undefined |
	TypeFlags.Null |
	TypeFlags.Void |
	TypeFlags.BooleanLike;

/** A slot shows its fallback for `undefined`, `null` and booleans. */
export const canShowNothing = (checker: Checker, value: Expression): boolean =>
	typesOf(checker, value).some((type) => Boolean(type.flags & TYPES_THAT_SHOW_NOTHING));

/** Our own type. The DOM has one with the same name. */
export const isTrustedHTML = (type: Type): boolean => {
	const symbol = type.getSymbol();

	return (
		symbol?.name === "TrustedHTML" &&
		symbol.declarations.some(({ path }) => /\/trusted-html\.[^/]+$/.test(path))
	);
};

/** The slots by name, one from each yield that has it. The ones without a name are under "". */
export const slotsOf = (declaration: FunctionDeclaration): Map<string, Element[]> => {
	const slots: Element[] = [];
	const visit = (node: Node): void => {
		if (isElement(node) && tagNameOf(node) === "slot") slots.push(node);
		node.forEachChild(visit);
	};

	visit(declaration);

	return Map.groupBy(slots, (slot) => fixedNameOf(slot, "name"));
};

//components without a tag

const outermostOfStatement = (statement: Statement): readonly JsxChild[] => {
	if (!isExpressionStatement(statement) || !isYieldExpression(statement.expression)) return [];

	const yielded = statement.expression.expression;
	const markup = yielded && withoutParentheses(yielded);

	return markup && isMarkup(markup) ? withoutFragments(markup) : [];
};

/** What a component yields at its top, without fragments, comments and content for the head. */
export const outermostOf = (declaration: FunctionDeclaration): readonly JsxChild[] =>
	(declaration.body?.statements ?? []).flatMap(outermostOfStatement).filter(isVisible);

export const isTagless = (
	checker: Checker,
	node: Element,
	path: readonly string[] = [],
): boolean => {
	const declaration = declarationOf(checker, node);

	if (!declaration) return false;

	//a component inside itself decides nothing, its other elements do
	const id = idOf(declaration);

	//oxlint-disable-next-line no-use-before-define -- mutual recursion
	return path.includes(id) || !hasTag(checker, declaration, [...path, id]);
};

const needsOwner = (checker: Checker, child: JsxChild, path: readonly string[]): boolean => {
	if (!isElement(child)) return true;
	if (!isComponentElement(child)) return !TAGS_WITHOUT_OWNER.has(tagNameOf(child));

	return !isTagless(checker, child, path);
};

/** A component has no tag when all of its outermost elements are <html>, a table row or similar. */
export const hasTag = (
	checker: Checker,
	declaration: FunctionDeclaration,
	path: readonly string[] = [],
): boolean => {
	const outermost = outermostOf(declaration);

	return outermost.length === 0 || outermost.some((child) => needsOwner(checker, child, path));
};
