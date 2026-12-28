import type { ComponentDescription, FileDescription, MarkupPiece } from "./description.ts";

//the HTML ends up in a template literal
const escapeHTML = (html: string): string => html.replace(/[\\`]|\$(?=\{)/g, "\\$&");

const writeTemplate = (component: ComponentDescription, markup: MarkupPiece[]): string => {
	const parts = markup.map((piece) =>
		//oxlint-disable-next-line no-use-before-define -- mutual recursion
		typeof piece === "string" ? escapeHTML(piece) : writePiece(component, piece),
	);

	return `\`${parts.join("")}\``;
};

const writeMarkup = (component: ComponentDescription, markup: MarkupPiece[]): string => {
	return `$server.markup${writeTemplate(component, markup)}`;
};

//a function, so the content is only created where it is shown. The markup in it may await
const writeLater = (component: ComponentDescription, content: string): string => {
	return `${component.isAsync ? "async " : ""}() => ${content}`;
};

const writeSlots = (
	component: ComponentDescription,
	slots: Record<string, MarkupPiece[]>,
): string => {
	const entries = Object.entries(slots).map(([name, markup]) => {
		const content = `$server.slotContent${writeTemplate(component, markup)}`;

		return `${JSON.stringify(name)}: ${writeLater(component, content)}`;
	});

	return `{ ${entries.join(", ")} }`;
};

const writePiece = (
	component: ComponentDescription,
	piece: Exclude<MarkupPiece, string>,
): string => {
	switch (piece.kind) {
		case "text":
			return `\${$server.text(${piece.source})}`;
		case "attribute":
			return `\${$server.attribute("${piece.name}", ${piece.source})}`;
		case "component": {
			const props = piece.props.map(({ name, source }) => `${JSON.stringify(name)}: ${source}`);
			const slots = writeSlots(component, piece.slots);
			const attributes = writeTemplate(component, piece.attributes);

			return `\${$server.component(${piece.name}, { ${props.join(", ")} }, ${slots}, ${attributes})}`;
		}
		case "slot": {
			const fallback = writeLater(component, writeMarkup(component, piece.fallback));

			return `\${$server.slot($slots[${JSON.stringify(piece.name)}], ${fallback})}`;
		}
		case "head":
			return `\${$server.head($head, ${writeMarkup(component, piece.markup)})}`;
		default:
			return piece satisfies never;
	}
};

const writeBody = (component: ComponentDescription): string => {
	const { steps } = component;

	//first, because the markup can use a function that stands below it
	const lines = steps.flatMap((step) => (step.kind === "function" ? [step.source] : []));

	for (const step of steps) {
		if (step.kind === "function") continue;

		if (step.kind === "yield") {
			lines.push(`return ${writeMarkup(component, step.markup)};`);

			break;
		}

		lines.push(step.source);
	}

	return lines.join("\n");
};

const writeComponent = (component: ComponentDescription): string => {
	const { name, isExported, isAsync, props } = component;
	const parameter = `{ ${props.map(({ source }) => source).join(", ")} }`;
	const start = `${isExported ? "export " : ""}${isAsync ? "async " : ""}function ${name}`;

	return `${start}(${parameter}, $slots, $head) {\n${writeBody(component)}\n}`;
};

export const writeServer = ({ pieces }: FileDescription): string => {
	const code = pieces.map((piece) => (typeof piece === "string" ? piece : writeComponent(piece)));

	//functions exist from the start of the file, so their tags have to as well
	const tags = pieces.map((piece) =>
		typeof piece === "string" || !piece.tag ? "" : `${piece.name}.tag = "${piece.tag}"; `,
	);

	//on the first line, so the lines of the source keep their numbers up to the first component
	return `import * as $server from "grundlage-next/server-runtime"; ${tags.join("")}${code.join("")}`;
};
