//only types: the compiler replaces all TSX, so nothing here runs
interface Markup {
	readonly kind: "markup";
}

type AttributeValue = string | number | bigint | boolean | null | undefined;

//what every element has, so a parent can write it on a component's tag. `data-*` and `aria-*` need
//no entry, because TypeScript doesn't check names with a hyphen
type AttributeOfEveryElement =
	| "autofocus"
	| "class"
	| "contenteditable"
	| "dir"
	| "draggable"
	| "enterkeyhint"
	| "hidden"
	| "id"
	| "inert"
	| "inputmode"
	| "lang"
	| "part"
	| "popover"
	| "role"
	| "slot"
	| "spellcheck"
	| "style"
	| "tabindex"
	| "title"
	| "translate";

type AttributesOfEveryElement = { [Name in AttributeOfEveryElement]?: AttributeValue };

export declare namespace JSX {
	type Element = Markup;
	type ElementType =
		| string
		| ((props: any, context: any) => Generator<any, any, any> | AsyncGenerator<any, any, any>);
	//a prop that the component declares itself wins over the attribute of the same name
	type LibraryManagedAttributes<_, Props> = Props & Omit<AttributesOfEveryElement, keyof Props>;
	interface IntrinsicElements {
		//trustedHTML(…) writes HTML from a string
		[tag: string]: { innerHTML?: never; [attribute: string]: AttributeValue };
	}
}
