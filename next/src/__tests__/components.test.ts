import { expect, test } from "vitest";
import { renderProject } from "./project.ts";

//the HTML inside the page's own tag
const htmlOf = async (files: Record<string, string>, props: object = {}): Promise<string> =>
	(await renderProject(files, props)).html.replace(/^<page->|<\/page->$/g, "");

const BOX = `
	export function* Box() {
		yield (
			<section>
				<h2><slot name="heading">No heading</slot></h2>
				<slot />
				<footer><slot name="footer">Nothing <b>else</b></slot></footer>
			</section>
		);
	}
`;

//tags

test.each([
	["FoodRow", "food-row"],
	["Box", "box-"],
	["FoodRowName", "food-row-name"],
	["HTMLView", "html-view"],
	["Step2", "step2-"],
])("%s becomes <%s>", async (name, tag) => {
	const source = `
		function* ${name}() { yield <p>Rice</p>; }
		export function* Page() { yield <${name} />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe(`<${tag}><p>Rice</p></${tag}>`);
});

test("a prefix is in front of every tag", async () => {
	const source = `
		function* FoodRow() { yield <p>Rice</p>; }
		export function* Page() { yield <FoodRow />; }
	`;
	const { html } = await renderProject({ "page.tsx": source }, {}, { prefix: "blog" });
	expect(html).toBe("<blog-page><blog-food-row><p>Rice</p></blog-food-row></blog-page>");
});

test("a component can be used above its definition and from another file", async () => {
	const page = `
		import { FoodRow } from "./food-row.tsx";
		export function* Page() { yield <main><FoodRow /><Note /></main>; }
		function* Note() { yield <i>300 g</i>; }
	`;
	const row = `export function* FoodRow() { yield <p>Rice</p>; }`;
	expect(await htmlOf({ "page.tsx": page, "food-row.tsx": row })).toBe(
		"<main><food-row><p>Rice</p></food-row><note-><i>300 g</i></note-></main>",
	);
});

test("a renamed import is the same component", async () => {
	const page = `
		import { FoodRow as Row } from "./food-row.tsx";
		export function* Page() { yield <Row class="wide" name="Rice" />; }
	`;
	const row = `export function* FoodRow({ name }: { name: string }) { yield <p>{name}</p>; }`;
	expect(await htmlOf({ "page.tsx": page, "food-row.tsx": row })).toBe(
		`<food-row class="wide"><p>Rice</p></food-row>`,
	);
});

//props

test("a prop arrives with its type and stays out of the HTML", async () => {
	const source = `
		interface FoodRowProps { food: { name: string }; count: number; isDone: boolean; isNew: boolean; format: (text: string) => string }
		function* FoodRow({ food, count, isDone, isNew, format }: FoodRowProps) {
			yield <p>{format(food.name)} {typeof count} {typeof isDone} {String(isNew)}</p>;
		}
		export function* Page() {
			yield <FoodRow food={{ name: "Rice" }} count={3} isDone={false} isNew format={(text) => text + "!"} />;
		}
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe(
		"<food-row><p>Rice! number boolean true</p></food-row>",
	);
});

test("a prop that is left out takes its default", async () => {
	const source = `
		function* FoodRow({ unit = "g" }: { unit?: string }) { yield <p>{unit}</p>; }
		export function* Page() { yield <FoodRow />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<food-row><p>g</p></food-row>");
});

test("a text prop can hold any character", async () => {
	const source = `
		function* FoodRow({ name }: { name: string }) { yield <p>{name.length}: {name}</p>; }
		export function* Page() { yield <FoodRow name="\\ \`&amp;&#33;&#x21;' \${1}" />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe(
		"<food-row><p>12: \\ `&amp;!!' ${1}</p></food-row>",
	);
});

test("an entity we don't know in a prop ends the build", async () => {
	const source = `
		function* FoodRow({ name }: { name: string }) { yield <p>{name}</p>; }
		export function* Page() { yield <FoodRow name="Cr&egrave;me" />; }
	`;
	await expect(htmlOf({ "page.tsx": source })).rejects.toThrow(/page\.tsx:3: .*&egrave;/);
});

test("what the component doesn't declare is an attribute on its tag", async () => {
	const source = `
		function* FoodRow({ name }: { name: string }) { yield <p>{name}</p>; }
		export function* Page({ day }: { day: string }) {
			yield <FoodRow class="wide" id={day} hidden data-open={false} aria-label="Row" name="Rice" />;
		}
	`;
	expect(await htmlOf({ "page.tsx": source }, { day: `"Mon"` })).toBe(
		`<food-row class="wide" id="&quot;Mon&quot;" hidden data-open="false" aria-label="Row"><p>Rice</p></food-row>`,
	);
});

test("a declared title is only a prop, even when the body doesn't use it", async () => {
	const source = `
		interface FoodRowProps { title: { text: string }; id: string }
		function* FoodRow({ title }: FoodRowProps) { yield <p>{title.text}</p>; }
		export function* Page() { yield <FoodRow title={{ text: "Rice" }} id="rice" />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<food-row><p>Rice</p></food-row>");
});

test("props with a default for all of them are still props", async () => {
	const source = `
		interface FoodRowProps { title?: string; food?: { name: string } }
		function* FoodRow({ title = "Untitled", food }: FoodRowProps = {}) { yield <p>{title}: {food?.name}</p>; }
		export function* Page() { yield <FoodRow title="Today" food={{ name: "Rice" }} />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<food-row><p>Today: Rice</p></food-row>");
});

test("a prop that only one member of a union declares stays out of the HTML", async () => {
	const source = `
		type FoodRowProps = { name: string; day: string } | { name: string; weight: number };
		function* FoodRow({ name }: FoodRowProps) { yield <p>{name}</p>; }
		export function* Page() { yield <FoodRow name="Rice" day="Monday" />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<food-row><p>Rice</p></food-row>");
});

test("a title that the component doesn't declare is an attribute", async () => {
	const source = `
		function* FoodRow({ name }: { name: string }) { yield <p>{name}</p>; }
		export function* Page() { yield <FoodRow title="300 g" name="Rice" />; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe(
		`<food-row title="300 g"><p>Rice</p></food-row>`,
	);
});

//slots

test("nested content goes to its slot, in the order of the slots", async () => {
	const page = `
		import { Box } from "./box.tsx";
		export function* Page({ day }: { day: string }) {
			yield (
				<Box>
					Rice
					<button slot="footer">Add</button>
					<b slot="heading">{day}</b>
					<p>300 g</p>
				</Box>
			);
		}
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX }, { day: "Today" })).toBe(
		"<box-><section><h2><b>Today</b></h2>Rice<p>300 g</p><footer><button>Add</button></footer></section></box->",
	);
});

test("an empty slot shows its fallback", async () => {
	const page = `
		import { Box } from "./box.tsx";
		export function* Page() { yield <Box>\n{/* nothing yet */}\n</Box>; }
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX })).toBe(
		"<box-><section><h2>No heading</h2><footer>Nothing <b>else</b></footer></section></box->",
	);
});

test("line breaks and comments alone leave the fallback in place", async () => {
	const source = `
		function* FoodRow() { yield <p><slot>Rice</slot></p>; }
		export function* Page() { yield <FoodRow>\n\t{/* later */}\n</FoodRow>; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<food-row><p>Rice</p></food-row>");
});

test.each([
	[undefined, "No heading"],
	[null, "No heading"],
	[false, "No heading"],
	["", ""],
	[" ", " "],
	[0, "0"],
])("a slot with the value %j shows %j", async (note, shown) => {
	const page = `
		import { Box } from "./box.tsx";
		export function* Page({ note }: { note: any }) { yield <Box>{note}</Box>; }
	`;
	const box = `export function* Box() { yield <p><slot>No heading</slot></p>; }`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": box }, { note })).toBe(
		`<box-><p>${shown}</p></box->`,
	);
});

test("an element without content fills a slot", async () => {
	const source = `
		function* Box() { yield <p><slot>Nothing</slot></p>; }
		export function* Page() { yield <Box><i>{undefined}</i></Box>; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<box-><p><i></i></p></box->");
});

test.each([
	["a typed space", ` <i slot="end">b</i> `, "Fallback"],
	["the space of the formatter", `{" "}\n<i slot="end">b</i>{" "}`, "Fallback"],
	["spaces around a value that shows nothing", ` {nothing} {nothing} `, "Fallback"],
	["a value that is a space", `{space}`, " "],
	["an empty text", `{""}`, ""],
	["an empty text between spaces", ` {""} `, "  "],
	["spaces next to content", `<b>a</b> <i>b</i>{" "}`, "<b>a</b> <i>b</i> "],
])("%s in a slot", async (_, content, shown) => {
	const source = `
		const nothing = undefined; const space = " ";
		function* Box() { yield <p><slot>Fallback</slot><slot name="end" /></p>; }
		export function* Page() { yield <Box>${content}</Box>; }
	`;
	const end = content.includes("slot=") ? "<i>b</i>" : "";
	expect(await htmlOf({ "page.tsx": source })).toBe(`<box-><p>${shown}${end}</p></box->`);
});

test("spaces around a slot that is passed on leave the inner fallback in place", async () => {
	const source = `
		function* Box() { yield <p><slot>Fallback</slot></p>; }
		function* DayBox() { yield <Box> <slot /> </Box>; }
		export function* Page() { yield <DayBox> </DayBox>; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toContain("<p>Fallback</p>");
});

test("spaces around a slot that still loads and stays empty leave the fallback in place", async () => {
	const source = `
		function* Box() { yield <p><slot>Fallback</slot></p>; }
		async function* DayBox() { await Promise.resolve(); yield <Box> <slot><Day /></slot> </Box>; }
		async function* Day() { await Promise.resolve(); yield <title>Day</title>; }
		async function* Empty() { await Promise.resolve(); yield <Box> <slot /> </Box>; }
		export function* Page() { yield <><DayBox> </DayBox><Empty> </Empty></>; }
	`;
	const html = await htmlOf({ "page.tsx": source });
	expect(html).toContain("<day-box><box-><p> <title>Day</title> </p></box-></day-box>");
	expect(html).toContain("<empty-><box-><p>Fallback</p></box-></empty->");
});

test("a component keeps the space that is all it shows", async () => {
	const source = `
		function* Space() { yield <>{" "}</>; }
		export function* Page() { yield <p>a<Space />b <slot> </slot>c</p>; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe("<p>a<space-> </space->b  c</p>");
});

test("an empty slot that is passed on shows the fallback of the inner component", async () => {
	const page = `
		import { Box } from "./box.tsx";
		function* DayBox() { yield <Box><slot name="day" slot="heading" /></Box>; }
		export function* Page() { yield <DayBox />; }
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX })).toContain("<h2>No heading</h2>");
});

test.each([
	["the same slot twice", `<p><slot name="end" /><slot name="end" /></p>`, "once"],
	["the slot without a name twice", `<p><slot /><b><slot /></b></p>`, "once"],
	["an attribute on a <slot>", `<slot class="wide" />`, "`class`"],
	["a slot attribute that fills nothing", `<p><slot slot="end" /></p>`, "`slot`"],
])("%s ends the build with its line", async (_, markup, message) => {
	const rendered = htmlOf({ "page.tsx": `export function* Page() { yield (\n${markup}\n); }` });
	await expect(rendered).rejects.toThrow(/page\.tsx:2: /);
	await expect(rendered).rejects.toThrow(message);
});

test("several elements for one slot stay in their order", async () => {
	const page = `
		import { Box } from "./box.tsx";
		export function* Page() {
			yield <Box><i slot="heading">a</i><p>c</p><i slot="heading">b</i></Box>;
		}
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX })).toContain(
		"<h2><i>a</i><i>b</i></h2><p>c</p>",
	);
});

test("a component can go into a slot, and its slot name stays out of the HTML", async () => {
	const page = `
		import { Box } from "./box.tsx";
		function* FoodRow({ name }: { name: string }) { yield <p>{name}</p>; }
		export function* Page() { yield <Box><FoodRow slot="heading" name="Rice" /></Box>; }
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX })).toContain(
		"<h2><food-row><p>Rice</p></food-row></h2>",
	);
});

test("a component inside a native element keeps its slot attribute", async () => {
	const source = `
		function* FoodRow() { yield <p>Rice</p>; }
		export function* Page() { yield <other-library><FoodRow slot="end" /></other-library>; }
	`;
	expect(await htmlOf({ "page.tsx": source })).toBe(
		`<other-library><food-row slot="end"><p>Rice</p></food-row></other-library>`,
	);
});

test("only direct children fill a slot", async () => {
	const page = `
		import { Box } from "./box.tsx";
		export function* Page() { yield <Box><div><b slot="heading">Rice</b></div></Box>; }
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX })).toContain(
		`<h2>No heading</h2><div><b slot="heading">Rice</b></div>`,
	);
});

test("a fragment changes nothing about direct children", async () => {
	const page = `
		import { Box } from "./box.tsx";
		export function* Page() { yield <Box><><b slot="heading">Rice</b>300 g</></Box>; }
	`;
	expect(await htmlOf({ "page.tsx": page, "box.tsx": BOX })).toContain(
		"<h2><b>Rice</b></h2>300 g<footer>",
	);
});

test("a component can pass its own slot on to another one", async () => {
	const page = `
		import { Box } from "./box.tsx";
		function* DayBox() { yield <Box><slot name="day" slot="heading">Today</slot><slot /></Box>; }
		export function* Page() { yield <main><DayBox>Rice</DayBox><DayBox><b slot="day">Monday</b></DayBox></main>; }
	`;
	const html = await htmlOf({ "page.tsx": page, "box.tsx": BOX });
	expect(html).toContain("<h2>Today</h2>Rice<footer>");
	expect(html).toContain("<h2><b>Monday</b></h2><footer>");
});

test.each([
	["a listener on a component", `<FoodRow onclick={() => {}} />`, "yet."],
	["a spread on a component", `<FoodRow {...{}} />`, "yet."],
	["markup as a prop", `<FoodRow icon={<b>!</b>} />`, "yet."],
	["a slot name that isn't fixed", `<FoodRow><b slot={"a" + 1}>!</b></FoodRow>`, "fixed name"],
	["a <slot> name that isn't fixed", `<slot name={"a" + 1} />`, "fixed name"],
	["a component inside an object", `<parts.FoodRow />`, "yet."],
])("%s ends the build with its line", async (_, markup, message) => {
	const source = `function* FoodRow({ icon }: { icon?: unknown }) { yield <p>{icon}</p>; }
const parts = { FoodRow };
export function* Page() { yield (
	${markup}
); }`;
	const rendered = htmlOf({ "page.tsx": source });
	await expect(rendered).rejects.toThrow(/page\.tsx:4: /);
	await expect(rendered).rejects.toThrow(message);
});
