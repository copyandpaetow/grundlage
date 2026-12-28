import { expect, test } from "vitest";
import { renderProject } from "./project.ts";

const htmlOf = async (source: string, props: object = {}): Promise<string> =>
	(await renderProject({ "page.tsx": source }, props)).html;

//the markup inside the page's own tag, for a component that takes one prop named `value`
const markupOf = async (markup: string, value?: unknown): Promise<string> => {
	const source = `export function* Page({ value }: { value: any }) { yield ${markup}; }`;
	const html = await htmlOf(source, { value });
	return html.replace(/^<page->|<\/page->$/g, "");
};

test("static markup is written as it is", async () => {
	expect(await htmlOf(`export function* Page() { yield <p class="note">Rice</p>; }`)).toBe(
		`<page-><p class="note">Rice</p></page->`,
	);
});

test("several outermost elements need no wrapper", async () => {
	expect(await markupOf(`<><h1>Rice</h1><p>300 g</p></>`)).toBe(`<h1>Rice</h1><p>300 g</p>`);
});

test("every tag without an end in HTML is written without one", async () => {
	const tags = "area base br embed hr img input link meta source track wbr".split(" ");
	const markup = tags.map((tag) => `<${tag} />`).join("");
	expect(await markupOf(`<div>${markup}</div>`)).toBe(
		`<div>${tags.map((tag) => `<${tag}>`).join("")}</div>`,
	);
	const columns = `<table><colgroup><col /></colgroup></table>`;
	expect(await markupOf(columns)).toBe("<table><colgroup><col></colgroup></table>");
});

test("Windows line endings make no difference", async () => {
	expect(await markupOf("<p>\r\n\tRice\r\n\tBeans\r\n</p>")).toBe("<p>Rice Beans</p>");
});

test("line breaks between tags add no space, a space inside a line stays", async () => {
	const markup = `(
		<p>
			300 g <b>Rice</b>
			<i>cooked</i>
		</p>
	)`;
	expect(await markupOf(markup)).toBe(`<p>300 g <b>Rice</b><i>cooked</i></p>`);
});

test("a tag without content closes the way HTML expects", async () => {
	expect(await markupOf(`<div><br /><img src="rice.png" /><span /></div>`)).toBe(
		`<div><br><img src="rice.png"><span></span></div>`,
	);
});

test("static markup can hold any character", async () => {
	const markup = '<p title="${value} `">`$` \\n 🍚 & beans &amp; corn</p>';
	expect(await markupOf(markup)).toBe(
		'<p title="${value} `">`$` \\n 🍚 &amp; beans &amp; corn</p>',
	);
});

test("HTML in a text prop stays visible text", async () => {
	expect(await markupOf(`<p>{value}</p>`, `<b>Rice</b> & beans`)).toBe(
		`<p>&lt;b>Rice&lt;/b> &amp; beans</p>`,
	);
});

test("a text prop can't end its attribute", async () => {
	expect(await markupOf(`<p title={value} />`, `" onclick="alert(1)`)).toBe(
		`<p title="&quot; onclick=&quot;alert(1)"></p>`,
	);
});

test("an entity in an attribute's text prop stays text", async () => {
	expect(await markupOf(`<p title={value} />`, `&quot;`)).toBe(`<p title="&amp;quot;"></p>`);
});

test("an attribute can't end a <noscript>, which the browser reads as text", async () => {
	expect(await markupOf(`<noscript><img alt={value} /></noscript>`, `</noscript><script>`)).toBe(
		`<noscript><img alt="&lt;/noscript>&lt;script>"></noscript>`,
	);
});

test.each([
	["a tag that isn't closed", `<ul><li>Rice<li>Beans</ul>`],
	["a wrong closing tag", `<div>Rice</p>`],
	["a brace that isn't closed", `<p>{value</p>`],
	["content in a tag that has none in HTML", `<input>Rice</input>`],
])("%s ends the build with its file and line", async (_, markup) => {
	await expect(markupOf(`(\n${markup}\n)`)).rejects.toThrow(/\/page\.tsx:2: /);
});

test.each([
	[0, "0"],
	[-1.5, "-1.5"],
	[10n, "10"],
	["", ""],
])("%s is shown", async (value, shown) => {
	expect(await markupOf(`<p>{value}</p>`, value)).toBe(`<p>${shown}</p>`);
});

test.each([true, false, null, undefined])("%s shows nothing", async (value) => {
	expect(await markupOf(`<p>{value}</p>`, value)).toBe(`<p></p>`);
});

test.each([{ name: "Rice" }, ["Rice"], () => "Rice", Symbol("Rice")])(
	"%s as text throws",
	async (value) => {
		await expect(markupOf(`<p>{value}</p>`, value)).rejects.toThrow("Text expects");
	},
);

test("an expression is written with its value", async () => {
	expect(await markupOf(`<p>{(value as number) * 2} g</p>`, 150)).toBe(`<p>300 g</p>`);
});

test("a comment in the markup writes nothing", async () => {
	expect(await markupOf(`<p>{/* later */}Rice</p>`)).toBe(`<p>Rice</p>`);
});

test.each([
	[true, `<button disabled></button>`],
	[false, `<button></button>`],
	[null, `<button></button>`],
	[undefined, `<button></button>`],
	["", `<button disabled=""></button>`],
])("disabled={%s}", async (value, html) => {
	expect(await markupOf(`<button disabled={value} />`, value)).toBe(html);
});

test.each(["aria-expanded", "data-open"])("%s writes booleans as words", async (name) => {
	expect(await markupOf(`<p ${name}={value} />`, true)).toBe(`<p ${name}="true"></p>`);
	expect(await markupOf(`<p ${name}={value} />`, false)).toBe(`<p ${name}="false"></p>`);
	expect(await markupOf(`<p ${name}={value} />`, null)).toBe(`<p></p>`);
	expect(await markupOf(`<p ${name}={value} />`, undefined)).toBe(`<p></p>`);
});

test("an attribute without a value is true", async () => {
	expect(await markupOf(`<button disabled aria-busy />`)).toBe(
		`<button disabled aria-busy="true"></button>`,
	);
});

test.each(["draggable", "contenteditable", "spellcheck"])(
	"%s writes booleans as words, because HTML defines it that way",
	async (name) => {
		expect(await markupOf(`<p ${name}={value} />`, false)).toBe(`<p ${name}="false"></p>`);
		expect(await markupOf(`<p ${name} />`)).toBe(`<p ${name}="true"></p>`);
	},
);

test("a number becomes the attribute's text", async () => {
	expect(await markupOf(`<input max={value} />`, 0)).toBe(`<input max="0">`);
});

test("quotes in a static attribute don't end it", async () => {
	expect(await markupOf(`<p title='300 "g" & more' />`)).toBe(
		`<p title="300 &quot;g&quot; &amp; more"></p>`,
	);
});

test.each([{ color: "red" }, ["red"], () => "red"])("%s as an attribute throws", async (value) => {
	await expect(markupOf(`<p style={value} />`, value)).rejects.toThrow("`style` expects");
});

test("trustedHTML is written as it is, next to other markup", async () => {
	const source = `
		import { trustedHTML } from "grundlage-next";
		export function* Page({ html }: { html: string }) {
			yield <article><h1>Rice</h1>{trustedHTML(html)}<p>300 g</p></article>;
		}
	`;
	expect(await htmlOf(source, { html: "<h2>How to cook & eat</h2>" })).toBe(
		"<page-><article><h1>Rice</h1><h2>How to cook & eat</h2><p>300 g</p></article></page->",
	);
});

test("data that looks like trusted HTML is no trusted HTML", async () => {
	const { trustedHTML } = await import("../index.ts");
	const copy = JSON.parse(JSON.stringify(trustedHTML("<b>Rice</b>")));
	await expect(markupOf(`<p>{value}</p>`, copy)).rejects.toThrow("Text expects");
});

test("trusted HTML can't be an attribute", async () => {
	const { trustedHTML } = await import("../index.ts");
	await expect(markupOf(`<p title={value} />`, trustedHTML(`">`))).rejects.toThrow(
		"`title` expects",
	);
});

test("the rest of the file stays", async () => {
	const source = `
		//🍚 characters outside the first plane don't shift what we cut out
		interface PageProps { weight: number; unit?: string }
		const format = (weight: number, unit: string): string => weight + " " + unit;
		export function* Page({ weight, unit = "g" }: PageProps) {
			yield <p>{format(weight, unit)}</p>;
		}
	`;
	expect(await htmlOf(source, { weight: 300 })).toBe("<page-><p>300 g</p></page->");
});

test.each([
	["onclick", `<button onclick={value} />`],
	["{...value}", `<p {...value} />`],
	["&&", `<p>{value && <b>Rice</b>}</p>`],
])("%s isn't built yet and names its line", async (_, markup) => {
	await expect(markupOf(`(\n${markup}\n)`)).rejects.toThrow(/\/page\.tsx:2: .* yet\./);
});

//the HTML parser drops one line break right after these tags

test.each([
	["pre", "<pre>{value}</pre>", "<pre>\n\nRice</pre>"],
	["textarea", "<textarea>{value}</textarea>", "<textarea>\n\nRice</textarea>"],
	["pre with text first", "<pre>a{value}</pre>", "<pre>a\nRice</pre>"],
	["div", "<div>{value}</div>", "<div>\nRice</div>"],
])("a value in a <%s> keeps its first line break in the browser", async (_, markup, html) => {
	expect(await markupOf(markup, "\nRice")).toBe(html);
});

test("an empty <textarea> stays empty", async () => {
	expect(await markupOf(`<textarea name="note" />`)).toBe(`<textarea name="note"></textarea>`);
});

//script and style

test("a script keeps the lines and characters of its template string", async () => {
	const markup = '<script>\n{`\n//theme\nif (1 < 2 && "a") run()\n`}\n</script>';
	expect(await markupOf(markup)).toBe(`<script>\n//theme\nif (1 < 2 && "a") run()\n</script>`);
});

test("a style takes a template string too", async () => {
	expect(await markupOf("<style>{`p > a { &:hover { color: red } }`}</style>")).toBe(
		"<style>p > a { &:hover { color: red } }</style>",
	);
});

test("spaces around the template string of a style are left out", async () => {
	expect(await markupOf('<style> {`p { color: red }`}{" "}</style>')).toBe(
		"<style>p { color: red }</style>",
	);
});

test("a script from a file needs no content", async () => {
	expect(await markupOf(`<script src="/a.js" />`)).toBe(`<script src="/a.js"></script>`);
});

test.each([
	["text", "<script>run()</script>"],
	["a value", "<script>{value}</script>"],
	["a template string with ${…}", "<style>{`p { color: ${value} }`}</style>"],
	["a tag", "<script><b /></script>"],
	["text next to a template string", "<script>{`run()`} run()</script>"],
])("%s in a script or style ends the build with its line", async (_, markup) => {
	await expect(markupOf(`(\n${markup}\n)`)).rejects.toThrow(/\/page\.tsx:2: .*template string/);
});
