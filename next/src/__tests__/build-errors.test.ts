import { join } from "node:path";
import { expect, test } from "vitest";
import { compile } from "../compiler/compile.ts";
import { createProject } from "./project.ts";

const messageOf = (files: Record<string, string>): string => {
	const folder = createProject(files);
	try {
		compile({ tsconfig: join(folder, "tsconfig.json") });
	} catch (error) {
		return (error as Error).message;
	}
	return "";
};

const COMPONENTS = `
	export function* FoodRow({ name }: { name: string }) { yield <tr><td>{name}</td></tr>; }
	export function* Note({ text }: { text: string }) { yield <p>{text}</p>; }
	export function* Box() { yield <section><h2><slot name="heading" /></h2><slot /></section>; }
	export function* Head() { yield <h2><slot name="start" /><slot name="end" /></h2>; }
`;

//the markup starts on line 3
const messageOfMarkup = (markup: string): string =>
	messageOf({
		"parts.tsx": COMPONENTS,
		"page.tsx": `import * as parts from "./parts.tsx"; import { FoodRow, Note, Box, Head } from "./parts.tsx";
export const all = [parts, FoodRow, Note, Box, Head]; export function* Page() { yield (
${markup}
); }`,
	});

//types

test.each([
	["an unknown prop", `<Note text="a" txet="b" />`, "'txet'"],
	["a missing prop", `<Note />`, "'text'"],
	["a prop of another type", `<Note text={3} />`, "'number'"],
	["an object in a native attribute", `<p style={{ color: "red" }} />`, "`style`"],
	["a component that doesn't exist", `<Missing />`, "'Missing'"],
	["code next to the markup", `<p>{"a".foo}</p>`, "'foo'"],
])("%s ends the build with its line", (_, markup, message) => {
	const text = messageOfMarkup(markup);
	expect(text).toMatch(/page\.tsx:3: /);
	expect(text).toContain(message);
});

test("a type error outside of the components ends the build too", () => {
	const source = `export const count: number = "3";
export function* Page() { yield <p>Rice</p>; }`;
	expect(messageOf({ "page.tsx": source })).toMatch(/page\.tsx:1: /);
});

test("every type error is listed, over all files", () => {
	const text = messageOf({
		"a.tsx": `export const a: number = "3";\nexport const b: number = "4";`,
		"b.tsx": `export const c: number = "5";`,
	});
	expect(text.split("\n").map((line) => /[ab]\.tsx:\d/.exec(line)?.[0])).toEqual([
		"a.tsx:1",
		"a.tsx:2",
		"b.tsx:1",
	]);
});

test("innerHTML points to trustedHTML", () => {
	expect(messageOfMarkup(`<p innerHTML="<b>a</b>" />`)).toMatch(/page\.tsx:3: .*trustedHTML/);
	expect(messageOfMarkup(`<Box innerHTML="<b>a</b>" />`)).toMatch(/page\.tsx:3: .*trustedHTML/);
});

test.each([
	["a data attribute", `<p data-food={food} />`],
	["an aria attribute", `<p aria-label={load} />`],
	["a data attribute on a component", `<Note text="a" data-food={food} />`],
])("an object or a function in %s ends the build with its line", (_, markup) => {
	const source = `import { Note } from "./parts.tsx"; export const all = [Note];
const food = { name: "Rice" }; const load = () => "a"; export const used = [food, load];
export function* Page() { yield (\n${markup}\n); }`;
	const text = messageOf({ "parts.tsx": COMPONENTS, "page.tsx": source });
	expect(text).toMatch(/page\.tsx:4: .*`(data-food|aria-label)`/);
});

const messageOfText = (text: string): string =>
	messageOf({
		"page.tsx": `import { trustedHTML } from "grundlage-next";
interface Food { name: string }
declare const all: { food: Food; maybe?: Food; both: Food & { day: string }; foods: string[]; load: () => string; soon: Promise<string>; brand: string & { kind: "id" }; note?: string | 3 | null; any: any; unknown: unknown; object: object; row: Record<string, unknown>; TrustedHTML: TrustedHTML };
interface TrustedHTML { html: string }
export const used = [all, trustedHTML]; export function* Page() { yield (
${text}
); }`,
	});

test.each([
	["an object", "<p>{all.food}</p>", "Food"],
	["an optional object", "<p>{all.maybe}</p>", "Food"],
	["two objects in one", "<p>{all.both}</p>", "Food"],
	["an array", "<p>{all.foods}</p>", "string[]"],
	["a function", "<p>{all.load}</p>", "() => string"],
	["a forgotten await", "<p>{all.soon}</p>", "await"],
	["another type with the name TrustedHTML", "<p>{all.TrustedHTML}</p>", "TrustedHTML"],
	["a value of type object", "<p>{all.object}</p>", "object"],
	["an object in a fallback", "<p><slot>{all.food}</slot></p>", "Food"],
])("%s as text ends the build with its line", (_, markup, message) => {
	const text = messageOfText(markup);
	expect(text).toMatch(/page\.tsx:6: /);
	expect(text).toContain(message);
});

test.each([
	["trusted HTML", `<p>{trustedHTML("<b>a</b>")}</p>`],
	["optional trusted HTML", `<p>{all.note ? trustedHTML("a") : undefined}</p>`],
	["a string with a brand", "<p>{all.brand}</p>"],
	["a string, a number or nothing", "<p>{all.note}</p>"],
	["any", "<p>{all.any}</p>"],
	["unknown", "<p>{all.unknown}</p>"],
	["unknown with a default", `<p>{all.row.day || "a"}{all.unknown ?? "No name"}</p>`],
])("%s as text is fine", (_, markup) => {
	expect(messageOfText(markup)).toBe("");
});

test("an object next to trusted HTML in one type ends the build", () => {
	const source = `
		import { trustedHTML, type TrustedHTML } from "grundlage-next";
		interface Zed { name: string }
		const pick = (value: TrustedHTML | Zed) => value;
		export const used = trustedHTML("a");
		export function* Page() { yield <p>{pick({ name: "a" })}</p>; }
	`;
	expect(messageOf({ "page.tsx": source })).toMatch(/page\.tsx:6: .*not Zed\./);
});

test.each([
	["an object", "<T extends { name: string }>", "Text expects"],
	["an array", "<T extends string[]>", "Text expects"],
	["a string", "<T extends string>", ""],
	["anything", "<T,>", ""],
])("a generic prop for %s is checked by what it extends", (_, generic, message) => {
	const source = `export function* Row${generic}({ item }: { item: T }) { yield <p>{item}</p>; }`;
	const text = messageOf({ "page.tsx": source });
	if (message) expect(text).toContain(message);
	else expect(text).toBe("");
});

test("a nested type error says what is wrong inside", () => {
	const source = `
		const setup = { chart: { size: "big" } };
		export const wrong: { chart: { size: number } } = setup;
	`;
	const text = messageOf({ "page.tsx": source });
	expect(text).toContain("chart.size");
	expect(text).toContain("'string' is not assignable to type 'number'");
});

test("a declared prop may start with on, a listener may not yet", () => {
	const source = (value: string) => `
		function* Banner({ online, onremove }: { online?: boolean; onremove?: () => void }) {
			yield <p>{String(online)} {typeof onremove}</p>;
		}
		export function* Page() { yield <Banner ${value} />; }
	`;
	expect(messageOf({ "page.tsx": source("online") })).toBe("");
	expect(messageOf({ "page.tsx": source("onremove={() => {}}") })).toContain("listener `onremove`");
});

//slots

test("an unknown slot name ends the build and lists the ones there are", () => {
	const text = messageOfMarkup(`<Head><b slot="ending">a</b></Head>`);
	expect(text).toMatch(/page\.tsx:3: /);
	expect(text).toContain(`"ending"`);
	expect(text).toContain(`"start", "end"`);
});

test("content for a component without that slot ends the build", () => {
	expect(messageOfMarkup(`<Head>Rice</Head>`)).toMatch(/page\.tsx:3: .*<slot \/>/);
	expect(messageOfMarkup(`<Note text="a"><b>Rice</b></Note>`)).toMatch(/page\.tsx:3: .*<slot \/>/);
});

test("slots of every yield count, and line breaks are no content", () => {
	const source = `
		function* Loader() { yield <p><slot name="loading" /></p>; yield <div><slot name="done" /></div>; }
		export function* Page() { yield <Loader>\n<i slot="loading">a</i>\n<i slot="done">b</i>\n</Loader>; }
	`;
	expect(messageOf({ "page.tsx": source })).toBe("");
});

//code we don't support

test.each([
	["markup in a constant", `export const icon = <b>!</b>;`],
	["a normal function with markup", `export const icon = () => <b>!</b>;`],
	["a generator in a constant", `export const Icon = function* () { yield <b>!</b>; };`],
	["a component with a small first letter", `export function* icon() { yield <b>!</b>; }`],
	[
		"markup as the default of a prop",
		`export function* Icon({ sign = <b>!</b> }) { yield <p>{String(sign)}</p>; }`,
	],
	[
		"a second parameter",
		`export function* Icon({}: {}, { host }: { host: Element }) { yield <b>{host.id}</b>; }`,
	],
	["a default export", `export default function* Icon() { yield <b>!</b>; }`],
	["a key", `export function* Icon() { yield <b key="a">!</b>; }`],
])("%s ends the build with its line", (_, line) => {
	expect(messageOf({ "page.tsx": `\n${line}` })).toMatch(/page\.tsx:2: /);
	expect(messageOf({ "page.tsx": `\n${line}` })).not.toContain("not assignable");
});

test("spaces between tags on one line are no content for a slot", () => {
	expect(messageOfMarkup(`<Head>{" "}<b slot="start">a</b>{" "}</Head>`)).toBe("");
	expect(messageOfMarkup(`<Head><b slot="start">a</b> <b slot="end">b</b></Head>`)).toBe("");
});

//tables

test.each([
	["a row without a <tbody>", `<table><tr><td>a</td></tr></table>`, "<tbody>"],
	["a row outside of a table", `<div><tr><td>a</td></tr></div>`, "<tr>"],
	["a cell outside of a row", `<table><tbody><td>a</td></tbody></table>`, "<td>"],
	["another element in a table", `<table><div>a</div></table>`, "<div>"],
	["text in a row", `<table><tbody><tr>Rice</tr></tbody></table>`, "Text"],
	[
		"a component with a tag in a table",
		`<table><tbody><Note text="a" /></tbody></table>`,
		"<Note>",
	],
	["a row from a component outside of a table", `<div><FoodRow name="a" /></div>`, "<FoodRow>"],
	["a row in a fragment", `<div><><tr><td>a</td></tr></></div>`, "<tr>"],
	["a row in the fallback of a slot", `<div><slot><tr><td>a</td></tr></slot></div>`, "<tr>"],
])("%s ends the build with its line", (_, markup, message) => {
	const text = messageOfMarkup(markup);
	expect(text).toMatch(/page\.tsx:3: /);
	expect(text).toContain(message);
	expect(text).toContain("The browser would move it.");
});

test.each([
	["a row in a slot outside of a table", `<Box><tr><td>a</td></tr></Box>`, "<section>"],
	["a row from a component in such a slot", `<Box><FoodRow name="a" /></Box>`, "<section>"],
	["a slot with a name", `<Box><tr slot="heading"><td>a</td></tr></Box>`, "<h2>"],
	["another element in the slot of a table", `<Table><div>a</div></Table>`, "<tbody>"],
	["a component with a tag in the slot of a table", `<Table><Note text="a" /></Table>`, "<tbody>"],
	["a slot that is passed on", `<DayTable><div>a</div></DayTable>`, "<tbody>"],
	["a row at the top next to something else", `<><h1>a</h1><tr><td>a</td></tr></>`, "own tag"],
])("%s ends the build with its line", (_, markup, message) => {
	const text = messageOf({
		"parts.tsx": `${COMPONENTS}
			export function* Table() { yield <table><tbody><slot /></tbody></table>; }
			export function* DayTable() { yield <Table><slot /></Table>; }`,
		"page.tsx": `import * as parts from "./parts.tsx"; import { FoodRow, Note, Box, Table, DayTable } from "./parts.tsx";
export const all = [parts, FoodRow, Note, Box, Table, DayTable]; export function* Page() { yield (
${markup}
); }`,
	});
	expect(text).toMatch(/page\.tsx:3: /);
	expect(text).toContain(message);
});

//the head

const LAYOUT = `
	export function* Layout() {
		yield <html><head><title>a</title><slot name="head" /></head><body><slot /></body></html>;
	}
	export function* Banner() { yield <p>Sale</p>; }
	export function* PostMeta() { yield <><title>a</title><meta name="b" /></>; }
	export function* SmallLayout() { yield <Layout><slot name="meta" slot="head" /></Layout>; }
`;

const messageOfPage = (markup: string): string =>
	messageOf({
		"layout.tsx": LAYOUT,
		"page.tsx": `import { Layout, Banner, PostMeta, SmallLayout } from "./layout.tsx";
export const all = [Layout, Banner, PostMeta, SmallLayout]; export function* Page() { yield (
${markup}
); }`,
	});

test.each([
	["in a <head>", `<html><head><p>a</p></head></html>`, "<p>"],
	["text in a <head>", `<html><head>Rice<title>a</title></head></html>`, "Text"],
	["in a layout's slot", `<Layout><p slot="head">a</p></Layout>`, "<p>"],
	["a component with a tag", `<Layout><Banner slot="head" /></Layout>`, "<Banner>"],
	["in a slot that is passed on", `<SmallLayout><b slot="meta">a</b></SmallLayout>`, "<b>"],
	["at the top of a page", `<><b slot="head">a</b><h1>a</h1></>`, "<b>"],
	["a component at the top of a page", `<><><Banner slot="head" /></><h1>a</h1></>`, "<Banner>"],
	["a table row", `<Layout><tr slot="head"><td>a</td></tr></Layout>`, "<tr>"],
])("content that a <head> can't hold ends the build: %s", (_, markup, message) => {
	const text = messageOfPage(markup);
	expect(text).toMatch(/page\.tsx:3: /);
	expect(text).toContain(message);
	expect(text).toContain("<head>");
	expect(text).toContain("The browser would move it");
});

test.each([
	[
		"every tag for the head",
		`<html><head>{/* a */} <title>a</title> <meta /><link /><base /><style /><script /><noscript /><template /></head></html>`,
	],
	["a component with only such tags", `<Layout><PostMeta slot="head" /><p>a</p></Layout>`],
	[
		"a page without a layout",
		`<><PostMeta slot="head" /><title slot="head">a</title><h1>a</h1></>`,
	],
	["a slot with the name head somewhere else", `<div><slot name="head"><p>a</p></slot></div>`],
	["a <title> outside of the head", `<svg><title>a</title></svg>`],
])("%s is fine", (_, markup) => {
	expect(messageOfPage(markup)).toBe("");
});

test("a row expects a table around the slot of every yield", () => {
	const pageWith = (first: string): string => `
		function* FoodTable() { yield ${first}; yield <table><tbody><slot /></tbody></table>; }
		function* Passing() { yield <FoodTable><slot /></FoodTable>; }
		export function* Page() { yield <main><Passing><tr><td>a</td></tr></Passing></main>; }`;

	expect(messageOf({ "page.tsx": pageWith("<div>Loading <slot /></div>") })).toMatch(
		/page\.tsx:4: <tr> expects .* not <div>/,
	);
	expect(messageOf({ "page.tsx": pageWith("<div>Loading</div>") })).toBe("");
	expect(messageOf({ "page.tsx": pageWith("<table><thead><slot /></thead></table>") })).toBe("");
});

test("tables from components with slots are fine", () => {
	const source = `
		import { FoodRow, Note } from "./parts.tsx";
		function* Table() { yield <table><tbody><slot /></tbody></table>; }
		function* Row() { yield <tr><slot /></tr>; }
		function* Tree() { yield <section><slot /><Tree><slot name="end" /></Tree></section>; }
		export function* Page() {
			yield <main>
				<Table><FoodRow name="a" /> <Row><td><Note text="a" /></td> <td>b</td></Row></Table>
				<table> <tbody> <tr><td>a</td> <td>b</td></tr> </tbody> <style>{\`td { color: red }\`}</style> </table>
				<template><tr><td>a</td></tr></template>
				<Tree><p>a</p></Tree>
			</main>;
		}
	`;
	expect(messageOf({ "parts.tsx": COMPONENTS, "page.tsx": source })).toBe("");
});

test("a component that passes its slot on to itself can be compiled", () => {
	const source = `
		function* Loop() { yield <Loop><slot /></Loop>; }
		export function* Page() { yield <Loop><p>a</p></Loop>; }
	`;
	expect(messageOf({ "page.tsx": source })).toBe("");
});

test("a full table with components, slots and comments is fine", () => {
	const markup = `
		<table>
			<caption>Food</caption>
			<colgroup><col /></colgroup>
			<thead><tr><th>Name</th></tr></thead>
			<tbody>
				{/* rows */}
				<FoodRow name="Rice" />
				<slot><FoodRow name="Beans" /></slot>
				<script type="application/json">{\`{}\`}</script>
			</tbody>
			<tfoot><tr><td><table><tbody><FoodRow name="Rice" /></tbody></table></td></tr></tfoot>
		</table>`;
	expect(messageOfMarkup(markup)).toBe("");
});

//elements that can't be inside of each other

const NESTED = `
	export function* MoreHint() { yield <section>More</section>; }
	export function* TimeField() { yield <form><input name="time" /></form>; }
	export function* Item() { yield <li><slot /></li>; }
	export function* Hint() { yield <p>a <slot /></p>; }
	export function* Title() { yield <h2><slot /></h2>; }
	export function* Quote() { yield <b><slot><div>a</div></slot></b>; }
	export function* Panel() { yield <div><slot name="start"><p>a</p></slot><slot /></div>; }
	export function* Outer() { yield <b><MoreHint /></b>; }
	export function* Passed() { yield <Hint><slot /></Hint>; }
	export function* Tree() { yield <div><slot /><Tree><slot name="end" /></Tree></div>; }
`;
const NESTED_NAMES = "MoreHint, TimeField, Item, Hint, Title, Quote, Panel, Outer, Passed, Tree";

const messageOfNested = (markup: string): string =>
	messageOf({
		"parts.tsx": NESTED,
		"page.tsx": `import { ${NESTED_NAMES} } from "./parts.tsx";
export const all = [${NESTED_NAMES}]; export function* Page() { yield (
${markup}
); }`,
	});

test.each([
	["a block in a <p>", `<p><div>a</div></p>`, "<div> can't be inside <p>"],
	["a block deeper in a <p>", `<p><b><i><ul /></i></b></p>`, "<ul> can't be inside <p>"],
	[
		"a block from a component",
		`<p><MoreHint /></p>`,
		"<section> from <MoreHint> can't be inside <p>",
	],
	[
		"a block from two levels down",
		`<p><Outer /></p>`,
		"<section> from <Outer> can't be inside <p>",
	],
	["a block in a slot", `<Hint><ul /></Hint>`, "<ul> can't be inside the <p> of <Hint>"],
	[
		"a block in a passed slot",
		`<Passed><ul /></Passed>`,
		"<ul> can't be inside the <p> of <Passed>",
	],
	[
		"a component in a slot",
		`<Hint><MoreHint /></Hint>`,
		"<section> from <MoreHint> can't be inside the <p> of <Hint>",
	],
	["the fallback of a slot", `<p><Panel>a</Panel></p>`, "<div> from <Panel> can't be inside <p>"],
	["a block in a slot in a <p>", `<p><Quote><hr /></Quote></p>`, "<hr> can't be inside <p>"],
	["a fallback in the page", `<p><slot><hr /></slot></p>`, "<hr> can't be inside <p>"],
	[
		"a <form> in a <form>",
		`<form><div><TimeField /></div></form>`,
		"<form> from <TimeField> can't be inside <form>",
	],
	[
		"a <form> in a table in a <form>",
		`<form><table><tbody><tr><td><form /></td></tr></tbody></table></form>`,
		"<form> can't be inside <form>",
	],
	["a link in a link", `<a href="/"><div><a href="/b">b</a></div></a>`, "<a> can't be inside <a>"],
	[
		"a button in a button",
		`<button><b><button /></b></button>`,
		"<button> can't be inside <button>",
	],
	[
		"a list item in a list item",
		`<ul><li><Item>a</Item></li></ul>`,
		"<li> from <Item> can't be inside <li>",
	],
	[
		"a component in itself",
		`<ul><Item><Item>a</Item></Item></ul>`,
		"<li> from <Item> can't be inside the <li> of <Item>",
	],
	["a <dd> in a <dt>", `<dl><dt><dd>a</dd></dt></dl>`, "<dd> can't be inside <dt>"],
	["a heading in a heading", `<h1><h2>a</h2></h1>`, "<h2> can't be directly in <h1>"],
	[
		"a heading in the slot of a heading",
		`<Title><h3>a</h3></Title>`,
		"<h3> can't be directly in <h2>",
	],
])("%s ends the build with its line", (_, markup, message) => {
	const text = messageOfNested(markup);
	expect(text).toMatch(/page\.tsx:3: /);
	expect(text).toContain(`${message}. The browser would move it.`);
});

test("a mistake is reported where it is written, not where the component is used", () => {
	const page = `export function* Page() { yield <div><Broken>a</Broken></div>; }
function* Broken() { yield <p><slot /><ul /></p>; }`;
	expect(messageOf({ "page.tsx": page })).toMatch(/page\.tsx:2: <ul> can't be inside <p>/);
});

const QUOTE = `function* Quote() { yield <b><slot><div>a</div></slot></b>; }`;

test.each(["string | undefined", "number | null", "boolean", "any"])(
	"a value of the type %s can show nothing, so the fallback behind it counts",
	(type) => {
		const page = `${QUOTE}
export function* Page({ note }: { note: ${type} }) { yield <p><Quote>{note}</Quote></p>; }`;
		expect(messageOf({ "page.tsx": page })).toMatch(
			/page\.tsx:2: <div> from <Quote> can't be inside <p>/,
		);
	},
);

test.each(["string", "number", '"a" | 0'])(
	"a value of the type %s always shows, so the fallback behind it doesn't count",
	(type) => {
		const page = `${QUOTE}
export function* Page({ note }: { note: ${type} }) { yield <p><Quote>{note}</Quote></p>; }`;
		expect(messageOf({ "page.tsx": page })).toBe("");
	},
);

test("a slot that is passed on can be empty, so the fallback behind it counts", () => {
	const own = `${QUOTE}
export function* Page() { yield <p><Quote><slot /></Quote></p>; }`;
	expect(messageOf({ "page.tsx": own })).toMatch(/page\.tsx:2: <div> from <Quote> can't/);

	const passing = `${QUOTE} function* Passing() { yield <i><Quote><slot /></Quote></i>; }\n`;
	const empty = `${passing}export function* Page() { yield <p><Passing /></p>; }`;
	expect(messageOf({ "page.tsx": empty })).toMatch(/page\.tsx:2: <div> from <Passing> can't/);

	const filled = `${passing}export function* Page() { yield <p><Passing>a</Passing></p>; }`;
	expect(messageOf({ "page.tsx": filled })).toBe("");
});

test("the slots of every yield count", () => {
	const page = `function* Box() { yield <p><slot /></p>; yield <div><slot /></div>; }
export function* Page() { yield <Box><ul /></Box>; }`;
	expect(messageOf({ "page.tsx": page })).toMatch(
		/page\.tsx:2: <ul> can't be inside the <p> of <Box>/,
	);
});

//the lists are written out here, because a tag that is missing in the compiler would go unnoticed

const inTable = (markup: string): string =>
	`<table><caption>${markup}</caption><tbody><tr><th>${markup}</th><td>${markup}</td></tr></tbody></table>`;

test("no block element is allowed in a <p>", () => {
	const blocks =
		"address article aside blockquote center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main menu nav ol p pre search section summary table ul";

	for (const tag of blocks.split(" ")) {
		expect(messageOfNested(`<p><${tag} /></p>`)).toContain(`<${tag}> can't be inside <p>`);
	}
});

test("a <dd> takes no <dt> and no <dd>", () => {
	expect(messageOfNested(`<dl><dd><b><dt /></b></dd></dl>`)).toContain("<dt> can't be inside <dd>");
	expect(messageOfNested(`<dl><dd><b><dd /></b></dd></dl>`)).toContain("<dd> can't be inside <dd>");
});

test("links, buttons and list items are fine again in a table, <object> or <select>", () => {
	const wrap = (markup: string): string =>
		`${inTable(markup)}<object>${markup}</object><select>${markup}</select>`;

	expect(
		messageOfNested(`<div>
			<a>${wrap("<a />")}</a><button>${wrap("<button />")}</button>
			<ul><li>${wrap("<li />")}</li></ul><dl><dd>${wrap("<dt />")}</dd></dl>
			<p><select><option>a</option><hr /></select><object><div /></object></p>
		</div>`),
	).toBe("");
});

test("list items are fine again in every element that keeps them", () => {
	const around =
		"article aside blockquote button center details dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup main menu nav ol pre section summary ul";
	const items = around.split(" ").map((tag) => `<${tag}><li>a</li></${tag}>`);
	const terms = around.split(" ").map((tag) => `<${tag}><dd>a</dd></${tag}>`);

	expect(
		messageOfNested(
			`<div><ul><li>${items.join("")}</li></ul><dl><dt>${terms.join("")}</dt></dl></div>`,
		),
	).toBe("");
});

test.each([
	[
		"text and small elements in a <p>",
		`<p>a <b>b</b> <a href="/">c</a> <img /> <button>d</button></p>`,
	],
	["a <p> next to a block", `<div><p>a</p><MoreHint /></div>`],
	["a block in a button in a <p>", `<p><button><div>a</div></button></p>`],
	["a list in a list item", `<ul><li><ul><li>a</li></ul></li></ul>`],
	[
		"a list item in a section of a list item",
		`<ul><li><section><Item>a</Item></section></li></ul>`,
	],
	["a <dd> after a <dt>", `<dl><dt>a</dt><dd>b</dd></dl>`],
	["two forms next to each other", `<div><TimeField /><TimeField /></div>`],
	[
		"a template in a <p> or <form>",
		`<form><template><form /></template><p><template><p /></template></p></form>`,
	],
	["a link in an SVG in a link", `<a href="/"><svg><a href="/b" /></svg></a>`],
	["a heading deeper in a heading", `<h1><span><h2>a</h2></span></h1>`],
	["a slot in a <div> next to a <p>", `<Panel><p slot="start">a</p><div>b</div></Panel>`],
	["a fallback that the page replaces", `<Panel><b slot="start">a</b></Panel>`],
	["a block as a fallback that the page replaces", `<p><Quote><i>a</i></Quote></p>`],
	["a component that contains itself", `<Tree><p>a</p></Tree>`],
])("%s is fine", (_, markup) => {
	expect(messageOfNested(markup)).toBe("");
});

//tags

test("two components with the same tag end the build and name both places", () => {
	const row = "\nexport function* Row() { yield <p>Rice</p>; }";
	const text = messageOf({ "a.tsx": row, "b.tsx": `\n${row}` });
	expect(text).toMatch(/b\.tsx:3: `Row` .*<row->.* `Row` in .*a\.tsx:2/);
});

test("names that differ only in capitals share a tag as well", () => {
	const text = messageOf({
		"a.tsx": "export function* HTMLView() { yield <p />; }",
		"b.tsx": "export function* HtmlView() { yield <p />; }",
	});
	expect(text).toContain("<html-view>");
});

test("components without a tag can share a name", () => {
	const row = "export function* Row() { yield <tr />; }";
	expect(messageOf({ "a.tsx": row, "b.tsx": row })).toBe("");
});
