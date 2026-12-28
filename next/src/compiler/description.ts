//what we know about a file after reading it. `source` is always the text as written in the TSX

export interface FileDescription {
	path: string;
	//the code around the components stays as it is
	pieces: (string | ComponentDescription)[];
}

export interface ComponentDescription {
	name: string;
	isExported: boolean;
	isAsync: boolean;
	//a component that yields a table row or <html> has none
	tag: string | undefined;
	props: Prop[];
	steps: Step[];
}

export interface Prop {
	name: string;
	source: string;
}

//the body from top to bottom, so every statement after the first yield runs in the browser
export type Step =
	| { kind: "yield"; markup: MarkupPiece[] }
	| { kind: "statement"; source: string }
	//its place says nothing, because JS lifts functions to the top of the body
	| { kind: "function"; source: string };

//a string is finished HTML
export type MarkupPiece =
	| string
	| { kind: "text"; source: string }
	| { kind: "attribute"; name: string; source: string }
	| {
			kind: "component";
			name: string;
			props: Prop[];
			//what the component doesn't declare, written on its tag
			attributes: MarkupPiece[];
			//the content for the slot without a name is under ""
			slots: Record<string, MarkupPiece[]>;
	  }
	| { kind: "slot"; name: string; fallback: MarkupPiece[] }
	//what stands at the top of a component with slot="head"
	| { kind: "head"; markup: MarkupPiece[] };
