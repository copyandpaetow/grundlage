import { htmlOf, isTrustedHTML } from "../trusted-html.ts";

//the functions that generated server code calls

const kindOf = (value: unknown): string => (Array.isArray(value) ? "array" : typeof value);

const isPlain = (value: unknown): value is string | number | bigint =>
	typeof value === "string" || typeof value === "number" || typeof value === "bigint";

const isNothing = (value: unknown): value is boolean | null | undefined =>
	typeof value === "boolean" || value === null || value === undefined;

const escapeText = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

//quotes don't protect inside <noscript>, so an attribute escapes the < as well
const escapeAttribute = (text: string): string => escapeText(text).replaceAll('"', "&quot;");

/** `undefined` for a value that shows nothing, so a slot can tell it from an empty text. */
export const text = (value: unknown): string | undefined => {
	if (isPlain(value)) return escapeText(String(value));
	if (isNothing(value)) return undefined;
	if (isTrustedHTML(value)) return htmlOf(value);

	throw new TypeError(
		`Text expects a string or a number, not a value of type ${kindOf(value)}. Read a field of it or convert it first.`,
	);
};

//HTML defines these with the words "true" and "false", while hidden="false" would still hide
const ATTRIBUTES_WITH_WORDS = new Set(["contenteditable", "draggable", "spellcheck"]);

const writesBooleansAsWords = (name: string): boolean =>
	name.startsWith("aria-") || name.startsWith("data-") || ATTRIBUTES_WITH_WORDS.has(name);

/** Writes the attribute with a space in front, or nothing when it is left out. */
export const attribute = (name: string, value: unknown): string => {
	if (isPlain(value)) return ` ${name}="${escapeAttribute(String(value))}"`;
	if (value === null || value === undefined) return "";

	if (typeof value === "boolean") {
		if (writesBooleansAsWords(name)) return ` ${name}="${value}"`;

		return value ? ` ${name}` : "";
	}

	throw new TypeError(
		`\`${name}\` expects a string, a number or a boolean, not a value of type ${kindOf(value)}. Convert it to text first.`,
	);
};

/** The HTML, or `undefined` when there is nothing to show. A promise while something still loads. */
export type Rendered = string | undefined | Promise<string | undefined>;

//a sibling can fail first, and Node ends the server when nobody handles the second failure
const handleFailureLater = <Value>(promise: Promise<Value>): Promise<Value> => {
	promise.catch(() => {});

	return promise;
};

type Template = (strings: TemplateStringsArray, ...values: Rendered[]) => Rendered;

//the values are already loading when the template is called, so siblings don't wait
const createTemplate = (isEmpty: (html: string) => boolean): Template => {
	const join = (strings: TemplateStringsArray, values: (string | undefined)[]) => {
		const showsNothing = values.every((value) => value === undefined) && strings.every(isEmpty);

		return showsNothing
			? undefined
			: String.raw({ raw: strings }, ...values.map((value) => value ?? ""));
	};

	return (strings, ...values) => {
		if (values.some((value) => value instanceof Promise)) {
			//oxlint-disable-next-line await-thenable -- some are strings, some are loading
			return handleFailureLater(Promise.all(values).then((loaded) => join(strings, loaded)));
		}

		return join(strings, values as (string | undefined)[]);
	};
};

/** Joins the HTML. */
export const markup = createTemplate((html) => html === "");

/** Joins what fills a slot. Spaces between the tags stay, but don't fill it by themselves. */
export const slotContent = createTemplate((html) => /^[ \t\r\n]*$/.test(html));

export type Slots = Record<string, () => Rendered>;

/** What the compiler turns a component into. Only the page itself gets a `head` to fill. */
export interface ServerComponent {
	(props: object, slots: Slots, head?: Rendered[]): Rendered;
	tag?: string;
}

export const component = (
	definition: ServerComponent,
	props: object,
	slots: Slots,
	attributes: string,
	head?: Rendered[],
): Rendered => {
	const content = definition(props, slots, head);
	const { tag } = definition;
	const html = tag ? markup`<${tag}${attributes}>${content}</${tag}>` : content;

	return html instanceof Promise ? handleFailureLater(html) : html;
};

export const slot = (content: Slots[string] | undefined, fallback: () => Rendered): Rendered => {
	const html = content?.();

	if (html instanceof Promise) {
		return handleFailureLater(html.then((loaded) => loaded ?? fallback()));
	}

	return html ?? fallback();
};

export const head = (pageHead: Rendered[] | undefined, html: Rendered): Rendered => {
	if (!pageHead) return html;

	pageHead.push(html);

	return undefined;
};
