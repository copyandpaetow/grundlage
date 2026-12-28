import { join } from "node:path";
import { expect, test } from "vitest";
import { createProject } from "../__tests__/project.ts";
import { readProject } from "./read.ts";

test("a component becomes static HTML with the changing parts in between", () => {
	const folder = createProject({
		"food-info.tsx": `import { Box } from "./box.tsx";
export function* FoodInfo({ name, weight = 0 }: { name: string; weight?: number }) {
	yield <p class="food" title={name}>{weight} g <Box size={2} id="a"><b slot="end">!</b></Box></p>;
}
`,
		"box.tsx": `export function* Box({ size }: { size: number }) { yield <i>{size}<slot name="end">.</slot></i>; }`,
	});
	const files = readProject({ tsconfig: join(folder, "tsconfig.json") });
	const file = files.find(({ path }) => path.endsWith("food-info.tsx"));
	expect(file?.pieces).toEqual([
		`import { Box } from "./box.tsx";\n`,
		{
			name: "FoodInfo",
			isExported: true,
			isAsync: false,
			tag: "food-info",
			props: [
				{ name: "name", source: "name" },
				{ name: "weight", source: "weight = 0" },
			],
			steps: [
				{
					kind: "yield",
					markup: [
						`<p class="food"`,
						{ kind: "attribute", name: "title", source: "name" },
						">",
						{ kind: "text", source: "weight" },
						" g ",
						{
							kind: "component",
							name: "Box",
							props: [{ name: "size", source: "2" }],
							attributes: [` id="a"`],
							slots: { end: ["<b>!</b>"] },
						},
						"</p>",
					],
				},
			],
		},
		"\n",
	]);
	const box = files.find(({ path }) => path.endsWith("box.tsx"));
	expect(box?.pieces[1]).toMatchObject({
		steps: [
			{
				markup: [
					"<i>",
					{ kind: "text", source: "size" },
					{ kind: "slot", name: "end", fallback: ["."] },
					"</i>",
				],
			},
		],
	});
});

test("the steps keep the order of the body", () => {
	const folder = createProject({
		"page.tsx": `export function* Page() {
	const day = dayOf();
	yield <p>{day}</p>;
	later();
	function dayOf() { return "Monday"; }
	function later() {}
}`,
	});
	const [file] = readProject({ tsconfig: join(folder, "tsconfig.json") });
	expect(file?.pieces[1]).toMatchObject({
		steps: [
			{ kind: "statement", source: "const day = dayOf();" },
			{ kind: "yield" },
			{ kind: "statement", source: "later();" },
			{ kind: "function", source: `function dayOf() { return "Monday"; }` },
			{ kind: "function", source: "function later() {}" },
		],
	});
});
