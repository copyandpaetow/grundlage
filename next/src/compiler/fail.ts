import type { Node } from "typescript/ast";

export const placeOf = (node: Node): string => {
	const file = node.getSourceFile();
	const { line } = file.getLineAndCharacterOfPosition(node.getStart());

	return `${file.fileName}:${line + 1}`;
};

/** Ends the build with the file and line of the node. */
export const fail = (node: Node, message: string): never => {
	throw new Error(`${placeOf(node)}: ${message}`);
};
