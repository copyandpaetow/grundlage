//what HTML says about its tags

const setOf = (tags: string): ReadonlySet<string> => new Set(tags.split(" "));

export const TAGS_WITHOUT_END = setOf(
	"area base br col embed hr img input link meta source track wbr",
);

//the browser reads their content as it is, so escaped text would show the escapes
export const TAGS_WITH_RAW_TEXT = setOf("script style");

//the browser drops a line break right after these tags, and a value can start with one
export const TAGS_THAT_DROP_A_LINE_BREAK = setOf("pre textarea");

//the parser moves or drops what isn't allowed in a table or in the <head>, so the page would
//differ from the TSX

const HEADINGS = setOf("h1 h2 h3 h4 h5 h6");

export const isHeading = (tag: string): boolean => HEADINGS.has(tag);

const TABLE_CONTENT: Record<string, string[]> = {
	table: ["caption", "colgroup", "thead", "tbody", "tfoot"],
	colgroup: ["col"],
	thead: ["tr"],
	tbody: ["tr"],
	tfoot: ["tr"],
	tr: ["th", "td"],
};
const TABLE_PARTS = new Set(Object.values(TABLE_CONTENT).flat());
const ALLOWED_IN_TABLES = setOf("script style template");

const HEAD_PARTS = setOf("title meta link base style script");
const HEAD_CONTENT = new Set([...HEAD_PARTS, "noscript", "template"]);

/** The parser would move a custom element out of the places where these stand. */
export const TAGS_WITHOUT_OWNER: ReadonlySet<string> = new Set([
	"html",
	"head",
	"body",
	...TABLE_PARTS,
	...HEAD_PARTS,
]);

export const isAllowedIn = (parent: string, tag: string): boolean => {
	//its content is no part of the page until somebody copies it
	if (parent === "template") return true;
	if (parent === "head") return HEAD_CONTENT.has(tag);
	if (isHeading(parent) && isHeading(tag)) return false;

	const allowed = TABLE_CONTENT[parent];

	if (!allowed) return !TABLE_PARTS.has(tag);

	return allowed.includes(tag) || ALLOWED_IN_TABLES.has(tag);
};

/** Only for the tags of a table. */
export const contentTagsOf = (parent: string): readonly string[] => TABLE_CONTENT[parent] ?? [];

/** Empty for a tag that is no part of a table. */
export const parentTagsOf = (tag: string): readonly string[] =>
	Object.keys(TABLE_CONTENT).filter((parent) => contentTagsOf(parent).includes(tag));

//these end an open element further up, however deep they stand in it

interface NestingRule {
	refused: ReadonlySet<string>;
	//inside of these, everything is allowed again
	allowedAgainIn: ReadonlySet<string>;
}

const TAGS_THAT_END_A_PARAGRAPH = setOf(
	"address article aside blockquote center dd details dialog div dl dt fieldset figcaption figure " +
		"footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main menu nav ol p pre search section " +
		"summary table ul",
);
const CLOSED_AREAS = "caption object select svg td template th";
//without <dialog> and <search>, because the browsers disagree about them
const TAGS_AROUND_A_LIST =
	"article aside blockquote button center details dl fieldset figcaption figure footer form h1 h2 " +
	"h3 h4 h5 h6 header hgroup main menu nav ol pre section summary table ul";

const LIST_ITEM_END = setOf(`${CLOSED_AREAS} ${TAGS_AROUND_A_LIST} dd dt`);
const TERM_END = setOf(`${CLOSED_AREAS} ${TAGS_AROUND_A_LIST} li`);

const NESTING_RULES: Record<string, NestingRule> = {
	p: { refused: TAGS_THAT_END_A_PARAGRAPH, allowedAgainIn: setOf(`${CLOSED_AREAS} button`) },
	form: { refused: setOf("form"), allowedAgainIn: setOf("template") },
	a: { refused: setOf("a"), allowedAgainIn: setOf(CLOSED_AREAS) },
	button: { refused: setOf("button"), allowedAgainIn: setOf(CLOSED_AREAS) },
	li: { refused: setOf("li"), allowedAgainIn: LIST_ITEM_END },
	dt: { refused: setOf("dt dd"), allowedAgainIn: TERM_END },
	dd: { refused: setOf("dt dd"), allowedAgainIn: TERM_END },
};

export const TAGS_WITH_NESTING_RULE: readonly string[] = Object.keys(NESTING_RULES);

export const hasNestingRule = (tag: string): boolean => tag in NESTING_RULES;

export const isRefusedInside = (outer: string, tag: string): boolean =>
	Boolean(NESTING_RULES[outer]?.refused.has(tag));

export const isAllowedAgainIn = (outer: string, tag: string): boolean =>
	Boolean(NESTING_RULES[outer]?.allowedAgainIn.has(tag));
