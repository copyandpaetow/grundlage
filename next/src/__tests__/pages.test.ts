import { join } from "node:path";
import { expect, test } from "vitest";
import { compile } from "../compiler/compile.ts";
import { createProject, renderProject } from "./project.ts";

const pageOf = (source: string, props: object = {}) => renderProject({ "page.tsx": source }, props);

const htmlOf = async (source: string, props: object = {}): Promise<string> =>
	(await pageOf(source, props)).html;

//components without a tag

test("a component that yields a table row has no tag", async () => {
	const source = `
		function* FoodRow({ name }: { name: string }) { yield <tr><td>{name}</td></tr>; }
		export function* Page() { yield <table><tbody><FoodRow name="Rice" /><FoodRow name="Beans" /></tbody></table>; }
	`;
	expect(await htmlOf(source)).toBe(
		"<page-><table><tbody><tr><td>Rice</td></tr><tr><td>Beans</td></tr></tbody></table></page->",
	);
});

test.each([
	["several rows", "<><tr><td>a</td></tr><tr><td>b</td></tr></>"],
	["rows with a space between them", "<><tr><td>a</td></tr> <tr><td>b</td></tr></>"],
	["a row next to a comment", "<>\n{/* the row */}\n<tr><td>a</td></tr>\n</>"],
	["cells", "<><th>a</th><td>b</td></>"],
])("%s as the outermost elements need no tag", async (_, markup) => {
	expect(await htmlOf(`export function* Page() { yield ${markup}; }`)).toMatch(/^<t[rh]>/);
});

test.each([
	["a table around the row", "<table><tbody><tr><td>a</td></tr></tbody></table>"],
	["a head element next to something else", "<><title>a</title><p>b</p></>"],
	["text next to a head element", "<>Rice<title>a</title></>"],
])("%s keeps the tag", async (_, markup) => {
	expect(await htmlOf(`export function* Page() { yield ${markup}; }`)).toMatch(/^<page->/);
});

test("a component around one without a tag has none either, also from another file", async () => {
	const page = `
		import { FoodRow as Row } from "./food-row.tsx";
		function* DayRow() { yield <Row />; }
		export function* Page() { yield <table><tbody><DayRow /></tbody></table>; }
	`;
	const row = `export function* FoodRow() { yield <tr><td>Rice</td></tr>; }`;
	const { html } = await renderProject({ "page.tsx": page, "food-row.tsx": row });
	expect(html).toBe("<page-><table><tbody><tr><td>Rice</td></tr></tbody></table></page->");
});

test("an attribute on a component without a tag ends the build with its line", async () => {
	const source = `function* FoodRow() { yield <tr><td>a</td></tr>; }
export function* Page() { yield <table><tbody>
	<FoodRow class="wide" />
</tbody></table>; }`;
	await expect(htmlOf(source)).rejects.toThrow(/page\.tsx:3: .*`class`/);
});

test("a component that starts with itself ends with its last row", async () => {
	const source = `
		function* Rows({ count }: { count: number }) {
			if (count === 0) return;
			yield <><tr><td>{count}</td></tr><Rows count={count - 1} /></>;
		}
		export function* Page() { yield <table><tbody><Rows count={2} /></tbody></table>; }
	`;
	expect(await htmlOf(source)).toBe(
		"<page-><table><tbody><tr><td>2</td></tr><tr><td>1</td></tr></tbody></table></page->",
	);
});

test("a component that only yields head elements has no tag", async () => {
	const source = `
		function* PostMeta({ title }: { title: string }) {
			yield <><title>{title}</title><meta name="author" content="Ada" /><link rel="icon" href="/a.svg" /></>;
		}
		function* Layout() { yield <html><head><slot name="head" /></head><body><slot /></body></html>; }
		export function* Page() { yield <Layout><PostMeta slot="head" title="Rice" /><p>a</p></Layout>; }
	`;
	expect(await htmlOf(source)).toBe(
		`<!doctype html><html><head><title>Rice</title><meta name="author" content="Ada"><link rel="icon" href="/a.svg"></head><body><p>a</p></body></html>`,
	);
});

const LAYOUT = `
	function* Layout() {
		yield (
			<html lang="en">
				<head><slot name="head" /></head>
				<body><slot /></body>
			</html>
		);
	}
`;

test("a layout with <html> makes the whole document", async () => {
	const source = `${LAYOUT}
		export function* Page() { yield <Layout><title slot="head">Rice</title><h1>Rice</h1></Layout>; }
	`;
	expect(await pageOf(source)).toEqual({
		html: `<!doctype html><html lang="en"><head><title>Rice</title></head><body><h1>Rice</h1></body></html>`,
		head: "",
	});
});

//head

test("content with slot head at the top of the page is returned in head, in its order", async () => {
	const source = `
		export function* Page({ title }: { title: string }) {
			yield (
				<>
					<title slot="head">{title}</title>
					<h1>{title}</h1>
					<meta slot="head" name="author" content="Ada" />
				</>
			);
		}
	`;
	expect(await pageOf(source, { title: "Rice & beans" })).toEqual({
		html: "<page-><h1>Rice &amp; beans</h1></page->",
		head: `<title>Rice &amp; beans</title><meta name="author" content="Ada">`,
	});
});

test("content for the head doesn't decide about the tag", async () => {
	const source = `export function* Page() { yield <><title slot="head">Rice</title><tr><td>a</td></tr></>; }`;
	expect(await pageOf(source)).toEqual({
		html: "<tr><td>a</td></tr>",
		head: "<title>Rice</title>",
	});
});

test("only a real <html> gets a doctype", async () => {
	const source = `function* HtmlView() { yield <p>Rice</p>; } export { HtmlView as Page };`;
	expect(await htmlOf(source)).toBe("<html-view><p>Rice</p></html-view>");
});

test("content that isn't at the top of the page stays where it is", async () => {
	const source = `
		function* PostTitle() { yield <><title slot="head">Nested</title><p>Rice</p></>; }
		export function* Page() { yield <main><title slot="head">Deeper</title><PostTitle /></main>; }
	`;
	const { html, head } = await pageOf(source);
	expect(head).toBe("");
	expect(html).toContain(">Deeper</title>");
	expect(html).toContain(">Nested</title>");
});

test("a component can fill the head", async () => {
	const source = `
		async function* PostMeta() { yield <><title>Rice</title><meta name="author" /></>; }
		export function* Page() { yield <><PostMeta slot="head" /><p>Rice</p></>; }
	`;
	expect(await pageOf(source)).toEqual({
		html: "<page-><p>Rice</p></page->",
		head: '<title>Rice</title><meta name="author">',
	});
});

//the body

test("the server waits for await and uses the values in the markup", async () => {
	const source = `
		export async function* Page({ read }: { read: () => Promise<string[]> }) {
			const foods = await read();
			//a comment, and a line without a semicolon
			let count = foods.length
			count += 1;
			yield <p>{foods[0]} {count}</p>;
		}
	`;
	expect(await htmlOf(source, { read: async () => ["Rice", "Beans"] })).toBe(
		"<page-><p>Rice 3</p></page->",
	);
});

test("the server stops at the first yield", async () => {
	const source = `
		export function* Page({ log }: { log: (text: string) => void }) {
			log("above");
			yield <p>Loading</p>;
			log("below");
			yield <p>Rice</p>;
			return () => log("cleanup");
		}
	`;
	const lines: string[] = [];
	expect(await htmlOf(source, { log: (line: string) => lines.push(line) })).toBe(
		"<page-><p>Loading</p></page->",
	);
	expect(lines).toEqual(["above"]);
});

test("the server code leaves out what is below the first yield", () => {
	const source = `export function* Page() { yield <p>Rice</p>; window.scrollTo(0, 0); }`;
	const folder = createProject({ "page.tsx": source });
	const [page] = compile({ tsconfig: join(folder, "tsconfig.json") });
	expect(page?.server).toContain("Rice");
	expect(page?.server).not.toContain("scrollTo");
});

test("a generator inside the body keeps its own yields", async () => {
	const source = `
		export function* Page() {
			const count = function* () { yield 1; yield 2; };
			yield <p>{[...count()].join("+")}</p>;
		}
	`;
	expect(await htmlOf(source)).toBe("<page-><p>1+2</p></page->");
});

test("a yield without a value stops the server and shows nothing", async () => {
	const source = `export function* Page({ stop }: { stop: () => void }) { yield; stop(); yield <p>Rice</p>; }`;
	const stop = () => {
		throw new Error("The server ran past the yield");
	};
	expect(await htmlOf(source, { stop })).toBe("<page-></page->");
});

test("a return above the yield shows nothing", async () => {
	const source = `
		export function* Page({ food }: { food?: string }) {
			if (!food) return;
			yield <p>{food}</p>;
		}
	`;
	expect(await htmlOf(source)).toBe("<page-></page->");
	expect(await htmlOf(source, { food: "Rice" })).toBe("<page-><p>Rice</p></page->");
});

test.each([
	["a text", `return "No food called " + name;`],
	["a function", `return () => {};`],
])("returning %s above the first yield ends the build with its line", async (_, line) => {
	const source = `export function* Page({ name }: { name: string }) {
if (name) {
${line}
}
yield <p>Rice</p>;
}`;
	await expect(htmlOf(source, { name: "<img onerror=1>" })).rejects.toThrow(/page\.tsx:3: /);
});

test("a return in a helper above the yield is fine", async () => {
	const source = `
		export function* Page() {
			const double = (count: number) => { return count * 2; };
			yield <p>{double(2)}</p>;
		}
	`;
	expect(await htmlOf(source)).toBe("<page-><p>4</p></page->");
});

test("a helper function can stand below the yield that uses it", async () => {
	const source = `
		export function* Page() {
			yield <p>{format(3)}</p>;
			function format(weight: number) { return weight + " g"; }
		}
	`;
	expect(await htmlOf(source)).toBe("<page-><p>3 g</p></page->");
});

test("a helper function can stand above other code and the yield", async () => {
	const source = `
		export function* Page() {
			function format(weight: number) { return weight + " g"; }
			const text = format(3);
			yield <p>{text}</p>;
		}
	`;
	expect(await htmlOf(source)).toBe("<page-><p>3 g</p></page->");
});

test("siblings load at the same time and keep their order", async () => {
	const source = `
		type Load = (name: string) => Promise<string>;
		async function* Slow({ load }: { load: Load }) { const name = await load("Slow"); yield <b>{name}</b>; }
		export function* Page({ load }: { load: Load }) { yield <main><Slow load={load} /> and <Slow load={load} /></main>; }
	`;
	const everyoneStarted = Promise.withResolvers<void>();
	let count = 0;
	const load = async (name: string) => {
		count += 1;
		const place = count;
		if (count === 2) everyoneStarted.resolve();
		await everyoneStarted.promise;
		//the first one finishes last
		if (place === 1) await new Promise((resolve) => setTimeout(resolve, 5));
		return `${name} ${place}`;
	};
	expect(await htmlOf(source, { load })).toBe(
		"<page-><main><slow-><b>Slow 1</b></slow-> and <slow-><b>Slow 2</b></slow-></main></page->",
	);
});

test("content that loads fills its slot, and one that shows nothing leaves the fallback", async () => {
	const source = `
		async function* Food() { const name = await Promise.resolve("Rice"); yield <i>{name}</i>; }
		function* Box() { yield <p><slot name="food">No food</slot><slot>Nothing</slot></p>; }
		export function* Page() { yield <Box><Food slot="food" /></Box>; }
	`;
	expect(await htmlOf(source)).toBe(
		"<page-><box-><p><food-><i>Rice</i></food->Nothing</p></box-></page->",
	);
});

test("await works anywhere in the markup", async () => {
	const source = `
		function* Box() { yield <p><slot /><slot name="end">.</slot></p>; }
		export async function* Page({ load }: { load: (text: string) => Promise<string | undefined> }) {
			yield <Box>{await load("Rice")}<slot name="more" slot="end">{await load("Beans")}</slot></Box>;
		}
	`;
	expect(await htmlOf(source, { load: async (name: string) => name })).toBe(
		"<page-><box-><p>RiceBeans</p></box-></page->",
	);
	expect(await htmlOf(source, { load: async () => undefined })).toBe(
		"<page-><box-><p>.</p></box-></page->",
	);
});

test("a failed load ends the page with its error, also when a sibling fails first", async () => {
	const source = `
		async function* Food({ load }: { load: () => Promise<string> }) { const name = await load(); yield <i>{name}</i>; }
		function* Broken() { yield <p>{{} as any}</p>; }
		export function* Page({ load }: { load: () => Promise<string> }) { yield <main><Food load={load} /><Food load={load} /><Broken /></main>; }
	`;
	const load = () =>
		new Promise<string>((_, reject) => setTimeout(reject, 5, new Error("No food")));
	await expect(htmlOf(source, { load })).rejects.toThrow("Text expects");
	//an unhandled rejection would fail this test, and end a real server
	await new Promise((resolve) => setTimeout(resolve, 20));
});

test.each([
	["a component without a tag", `<table><tbody><Row load={load} /><BrokenRow /></tbody></table>`],
	["a component in a slot", `<main><Box><Food load={load} /></Box><Broken /></main>`],
	["await in a slot", `<main><Box>{await load()}</Box><Broken /></main>`],
	["a slot next to broken code", `<BrokenBox><Food load={load} /></BrokenBox>`],
	["content for the head", `<><title slot="head"><Food load={load} /></title><Broken /></>`],
])("%s that fails after its sibling doesn't end the server", async (_, markup) => {
	const source = `
		type Props = { load: () => Promise<string> };
		async function* Row({ load }: Props) { const name = await load(); yield <tr><td>{name}</td></tr>; }
		async function* Food({ load }: Props) { const name = await load(); yield <i>{name}</i>; }
		function* Box() { yield <p><slot>Nothing</slot></p>; }
		function* Broken() { yield <p>{{} as any}</p>; }
		function* BrokenRow() { yield <tr><td>{{} as any}</td></tr>; }
		function* BrokenBox() { yield <p><slot />{{} as any}</p>; }
		export async function* Page({ load }: Props) { yield ${markup}; }
	`;
	const load = () =>
		new Promise<string>((_, reject) => setTimeout(reject, 5, new Error("No food")));
	await expect(htmlOf(source, { load })).rejects.toThrow("Text expects");
	//an unhandled rejection would fail this test, and end a real server
	await new Promise((resolve) => setTimeout(resolve, 20));
});

test("code above a component can read its tag", async () => {
	const source = `
		const tag = (Home as unknown as { tag: string }).tag;
		export function* Page() { yield <p>{tag}</p>; }
		function* Home() { yield <p>Rice</p>; }
	`;
	expect(await htmlOf(source)).toBe("<page-><p>home-</p></page->");
});

test("a component can be used above its definition outside of markup", async () => {
	const source = `
		const routes = { "/": Home };
		export function* Page() { const Current = routes["/"]; yield <main><Current /></main>; }
		function* Home() { yield <p>Rice</p>; }
	`;
	expect(await htmlOf(source)).toBe("<page-><main><home-><p>Rice</p></home-></main></page->");
});

test.each([
	["a yield inside an if", `if (Math.random() > 2) { yield <p>a</p>; }`],
	["a yield inside another expression", `const element = yield <p>a</p>;`],
	["markup outside of a yield", `const icon = <b>!</b>;`],
])("%s ends the build with its line", async (_, line) => {
	const source = `export function* Page() {\n${line}\nyield <p>b</p>;\n}`;
	await expect(htmlOf(source)).rejects.toThrow(/page\.tsx:2: .* yet\./);
});
