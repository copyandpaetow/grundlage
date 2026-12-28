# Plan

We write components as generator functions in TSX. A compiler turns them into HTML on the server
and custom elements in the browser. This package replaces `lib/` once it's done and we like it.

```tsx
interface FoodListProps {
	day: string;
}

export async function* FoodList({ day }: FoodListProps) {
	const foods = live(await readFoods(day));
	const open = live(foods.filter((food) => !food.isDone));

	const finish = (food: Food) => { food.isDone = true; };

	yield (
		<section>
			<h2>{open.length} open on {day}</h2>
			<ul>
				{open.map((food) => (
					<li key={food.id}>
						{food.name} <button onclick={() => finish(food)}>Done</button>
					</li>
				))}
			</ul>
		</section>
	);
}
```

## Scope

- **Ours:** we take a component and return HTML and JS.
- **The project's:** URLs, saving, Markdown, service workers and stored data.
- **For whom:** our own new projects, about the size of umbau. Pages with data on the server and
  pages with data on the device are equally easy to write.
- **Mistakes:** few rules with few exceptions. We don't guard against every wrong use.

## Rules

### The body and `yield`

The body runs once per element. The code above the first `yield` runs on the server, the code below
it in the browser. Handlers and `live` values from above the `yield` exist in the browser too.

A component that is first created in the browser runs its whole body there, such as `<Posts />` in
`{isOpen && <Posts />}`. If its code needs the server, that is a build error.

```tsx
function* HabitPage() {
	yield <p>Loading…</p>; //the server stops here

	const habits = live(readCopy()); //browser only
	yield <HabitList habits={habits} />;
}
```

- **Several `yield`s** follow each other, and each one replaces the markup before it.
- **An element** comes back from the `yield` that shows it:
  `const canvas: HTMLCanvasElement = yield <canvas />`.
- **Not allowed:** a `yield` inside another one, or inside a loop, and a value in a `return` above
  the first `yield`. A plain `return` there shows nothing.

### `live`

`live(…)` runs again when something live it reads has changed. Everything else runs once.

```tsx
let status = live(""); //state
const open = live(foods.filter((food) => !food.isDone)); //derived
const foods = live(await fetchFoods(day)); //fetches again when day changes
live(chart.setData(foods)); //a side effect
const first = day; //runs once and keeps the first value
```

- **Markup is live:** only the text or attribute that reads a changed value is updated.
- **Assigning** decides what a variable follows: `shown = value` follows nothing anymore,
  `shown = live(…)` follows again. Changing the content, as in `shown.push(…)`, keeps following.
- **Derived values are never old:** a handler that changes `foods` and then reads `open` gets the new
  `open`. The page itself updates after the handler.
- **A type** goes on `live`, not on the variable: `let phase = live<Phase>("idle")`. With
  `let phase: Phase = live("idle")`, TypeScript assumes that it stays `"idle"`.
- **Lists** need a `key` on each item.

### Props and ownership

Props are live without a marker. Live data changes only in the function or file that created it, so
props are read-only.

The owner can pass live data to a helper from another file that changes it. The page updates after
the call, and again after the `await` if there is one. A helper that changes data later, without
anybody waiting for it, leaves the page old.

```tsx
const sync = async () => { await syncLog(synced); }; //the page updates when syncLog is done
```

A child can't pass a prop to a helper that writes to it. That is a build error, because the owner
wouldn't notice. The child sends an event or calls a function from its parent. We can't check
functions from npm packages.

```tsx
function* FoodRow({ food, handleRemove }: FoodRowProps) {
	yield <p>{food.name} <button onclick={() => handleRemove(food)}>Remove</button></p>;
}
```

A declared prop takes any type and never shows up in the HTML. What the component's browser code
reads has to get there:

| Prop type                            | From the server to the browser |
| ------------------------------------ | ------------------------------ |
| text, number, boolean                | sent as data                   |
| object, array, `Date`, `Map`, `Set`  | sent as data                   |
| function                             | its code is shipped            |
| `bigint`, `URL`, `symbol`, own class | created again in the browser   |
| `Promise`                            | build error: wait for it first |

Inside the browser, a `Promise` is a normal prop. Streaming could allow it from the server later:
the page shows the first `yield`, and the data follows in the same response.

### Attributes

On a native element everything is an attribute and written as text. Only `on…` takes a function, and
any other function or object is a type error. On a component, its interface decides:

| On a component                                       | Result                  |
| ---------------------------------------------------- | ----------------------- |
| declared in its props                                | a prop                  |
| `class`, `id`, `data-*` and others every element has | an attribute on its tag |
| `on…` with a function                                | an event listener       |
| `slot`, `key`                                        | read by the compiler    |
| any other name                                       | a type error            |

Booleans are written in two ways, because browsers read `hidden="false"` as hidden:

| Attribute                                                        | `true`   | `false`   | `null`, `undefined` |
| ---------------------------------------------------------------- | -------- | --------- | ------------------- |
| `data-*`, `aria-*`, `draggable`, `contenteditable`, `spellcheck` | `"true"` | `"false"` | left out            |
| `hidden`, `disabled` and similar                                 | present  | left out  | left out            |

### HTML from a string

A string in `{…}` is always text. `trustedHTML(…)` turns a string with HTML into markup, and it
doesn't clean it. There is no `innerHTML` attribute.

```tsx
<article>{trustedHTML(markdown.render(post.text))}</article>
<li>{trustedHTML(sanitize(comment.text))}</li> //text from visitors is cleaned first
```

When the string changes, its whole markup is replaced.

`<script>` and `<style>` take one template string without `${…}`, because TSX would join the lines
of plain text:

```tsx
<script>{`
	//restore the theme
	restoreTheme()
`}</script>
```

### Global state

A `live` at the top of a file is global. It exists once per request on the server and once per open
page in the browser.

```tsx
//cart.ts
export const items = live([] as Item[]);
export const fillCart = (loaded: Item[]) => { items.push(...loaded); };

//shop-page.tsx
async function* ShopPage({ userId }: { userId: string }) {
	fillCart(await readCart(userId));
	yield <ProductList />;
}
```

The rest of the file is plain JS: a `new Map()` next to `items` is shared by all visitors.

### Events

`on…` with a function always adds an event listener, on components too. A function under any other
name is a normal prop. A child tells its parent something with a DOM event, and there are no events
from parent to child.

```tsx
host.dispatchEvent(new CustomEvent("remove", { detail: food })); //in the child
<FoodRow food={food} onremove={(event) => remove(event.detail)} /> //in the parent
```

### Conditions

`if` and `switch` work around `yield`, `? :` and `&&` inside the markup. Both are fine everywhere.

```tsx
if (isEditing) {
	yield <form>…</form>;
} else {
	yield <article>…</article>;
}
```

- **The last one is live:** it switches when its condition changes. Its branches hold only `const`s
  and `yield`s, and no code follows it. Anything else, such as a timer, goes into its own component.
- **A missing `break`** runs into the next `case`, as in plain JS.
- **A removed component** is cleaned up and starts fresh when it comes back.

### Errors

An error from a `live` goes to the `try` around it, on every run. The `catch` is final.

```tsx
try {
	const food = live(await fetchFood(day));
	yield <p>{food.name}</p>;
} catch {
	yield <p>We couldn't load the food</p>;
}
```

- **To recover,** we return the failure as a value and put an `if` around the `yield`s.
- **Event handlers** need their own `try`, as in plain JS.

### Slots

Nested content goes into a `<slot>`. There is no `children` prop.

```tsx
function* Box() {
	yield <section><h2><slot name="heading" /></h2><slot /></section>;
}

<Box><span slot="heading">Today</span><FoodList day="Monday" /></Box>
```

- **Several elements** can fill the same slot, in the order they are written.
- **The fallback** (`<slot>No food</slot>`) appears when the content shows nothing: `undefined`,
  `null`, `true` and `false`. `""` and `0` are values, so they fill the slot.
- **Spaces in the markup** are formatting. They stay next to content, but don't fill a slot by
  themselves, typed or as `{" "}`. `{""}` leaves a slot blank on purpose.
- **Build errors:** the same `<slot>` twice in one component, any attribute on it but its name, and
  content for a slot that the component doesn't have.

### Public methods

They are set on `host` above the first `yield` and typed with an interface.

```tsx
interface FoodFormMethods {
	clear: () => void;
}

function* FoodForm(_: {}, { host }: Context<FoodFormMethods>) {
	let name = live("");
	host.clear = () => { name = ""; };
	yield <form><input value={name} /></form>;
}
```

### Cleanup

`return () => …` stops what the code below the `yield` has started. Listeners from `on…` and `live`
values stop by themselves. Moving an element is no removal.

```tsx
yield <p>{seconds} s</p>;
const timer = setInterval(() => { seconds += 1; }, 1000);
return () => clearInterval(timer);
```

### Tags and plain HTML

Every component is a custom element: `LikeButton` is `<like-button>`. We don't scope CSS.

- **No own tag:** a component makes only markup when every outermost element of its `yield` is
  `<html>`, `<head>`, `<body>`, a table part, an element for the head such as `<title>`, or a
  component without a tag. It has no `live` and no `host`, and an attribute it doesn't declare is a
  build error.
- **Prefix:** `compile({ tsconfig, prefix: "blog" })` puts it in front of every tag: `Box` is `<blog-box>`.
  Without a prefix, a name of one word gets a hyphen at the end: `<box->`.
- **One tag, one component:** two components with the same tag are a build error, because the
  browser takes each name once.
- **Plain HTML:** `<like-button like-count="3">` works in any page that loads the component. We
  convert text to `number` and `boolean` by the prop's type. `is-open` and `is-open="true"` are
  `true`, `is-open="false"` and a missing attribute are `false`. Objects only work in TSX.

### Rendering a page

`renderPage` returns three strings, and the project's server does the rest.

```tsx
const { html, head, scripts } = await renderPage(PostPage, { slug });
```

`renderPage` works like a layout around the page: content with `slot="head"` at the top of the page
component is returned in `head`. As with every slot, only direct children count.

```tsx
yield <><title slot="head">{post.title}</title><h1>{post.title}</h1></>;
```

Nested components load at the same time and keep their order. A child starts once its parent has
reached its `yield`, so a parent fills global state that its children read.

### Build errors

A build stops at any type error in a `.tsx` file and lists all of them, and at code we don't support.
It also stops where the HTML parser would move something, also when it comes from a component:

- **Tables** take only their own parts.
- **`<head>`** takes `title`, `meta`, `link`, `base`, `style`, `script`, `noscript` and `template`.
- **`<p>`** takes no block elements such as `<div>`, `<section>`, `<ul>` or another `<p>`.
- **`<form>`, `<a>`, `<button>` and `<li>`** can't be inside themselves, and `<dt>` and `<dd>` not
  inside each other. A list inside an `<li>` is fine.
- **Headings** can't be directly in a heading.

We don't check HTML from `trustedHTML(…)`.

## Not confirmed yet

These worked in the spikes, but we never decided them. Each one comes up in the step that needs it.

- **`.server.ts`** marks a file that must never reach the browser. (step 2)
- **Light DOM** is the default output. Shadow DOM could come from the same source later. (step 2)
- **Updates** run in the order of the source. (step 2)

## Not proven yet

| Claim                                        | Test                                               | Step |
| -------------------------------------------- | -------------------------------------------------- | ---- |
| The compiler finds every write               | umbau's food page on this package, plus the fuzzer | 2    |
| The takeover works without signals           | the spike's takeover with compiler-written updates | 3    |
| The markers in the HTML can get much smaller | measure a page with 1,000 rows                     | 3    |
| Saving a file rebuilds fast enough           | change one file in a project of umbau's size       | 5    |

## How it works

The compiler has a description of each component in the middle. It's plain data, so a test can
compare it directly, and neither writer has to know TypeScript's syntax tree.

```text
TSX ──read──▶ description ──write──▶ server code ──▶ HTML and data
                          └─write──▶ browser code
```

The description exists only at build time. Its steps are the body from top to bottom, and its markup
is HTML with the changing parts in between:

```ts
steps: [
	{ kind: "value", name: "search", browserGets: "data", source: 'live("")' },
	{ kind: "value", name: "type", browserGets: "code", source: "(event) => …" },
	{ kind: "yield", markup: [
		"<input",
		{ kind: "attribute", name: "value", source: "search" },
		{ kind: "listener", event: "input", source: "type" },
		"><p>",
		{ kind: "text", source: "search" },
		"</p>",
	] },
	{ kind: "statement", source: "window.addEventListener(…)" },
	{ kind: "cleanup", source: "() => …" },
	{ kind: "function", source: "function dayOf() { … }" },
]
```

- **`source`** is the text as we wrote it in the TSX.
- **`browserGets`** is `"data"`, `"code"`, `"data and code"` or `"nothing"`. Only a value above the
  `yield` has it, because it depends on the type and on `live`.
- **Order:** what the order already says isn't stored, such as where a step runs.
  A `function` is the exception: JS lifts it to the top of the body, so its place says nothing.
- **Nesting:** native tags don't nest. A `condition`, a `list` row and the slots of a `component`
  hold their own markup, and a `condition` around `yield` holds steps.

In the browser, the code continues from the server's HTML. It doesn't run the body's plain lines
again and writes nothing to the DOM until a value changes.

### Updates in the browser

The compiler knows which places read a value, so it writes the update next to each change. There
are no signals: values stay normal variables, objects aren't wrapped in a `Proxy`, and nothing
keeps track of readers while the page runs.

```ts
const toggle = (food) => {
	food.isDone = !food.isDone;
	isOpenOld = true; //from here on added by the compiler
	changedRow(rows.get(food.id));
	changed(component, DONE);
};

const readOpen = () => {
	if (isOpenOld) open = foods.filter((food) => !food.isDone);

	isOpenOld = false;

	return open;
};

const update = (bits) => {
	if (bits & (FOODS | DONE)) setText(title, `${readOpen().length} open`);
};
```

- **A derived value** is computed again where it's read, in handlers too.
- **The runtime** collects what has changed and calls `update` after the handler.
- **Fields count:** the search doesn't read `isDone`, so it doesn't run again. After a call to a
  helper, everything that reads the passed object runs again.
- **Lists** find the row of an item through its `key`.
- **A global value** knows the components that show it.
- **The risk** is a write the compiler misses, because the page then shows an old value. A fuzzer
  compares updated pages with freshly created ones.

`spikes/update-bench` compares this with signals: the same DOM writes, less time and about a
quarter of the memory in a list of 10,000 rows.

## Steps

Each step ends with something that runs.

1. **Static page:** markup, props and slots become a string, including `<html>` and table rows.
2. **Alive in the browser:** `live`, listeners, custom elements, cleanup, public methods.
3. **Takeover:** the browser continues from the server's HTML, with `await` and global `live`.
4. **Changing structure:** conditions, lists, and `if`, `switch` and `try` around `yield`.
5. **Everyday use:** a Vite plugin, build errors, event types and an example project.

After step 2 we can write a page that lives only in the browser. After step 4 the blog from
`spikes/blog` has to run on this package.

### Behaviors of step 1

Text and attributes:

1. A text prop is escaped, so `<b>` in it stays visible text.
2. `0` is shown. `true`, `false`, `null` and `undefined` show nothing.
3. `disabled={false}` leaves the attribute out, `aria-expanded={false}` writes `"false"`.
4. `trustedHTML(…)` is written as it is. `<script>` and `<style>` take a template string.

Components and slots:

5. `FoodRow` becomes `<food-row>`, `Box` becomes `<box->`, and with a prefix `<blog-box>`.
6. A component gets its props with their types, and `class` lands on its tag.
7. Nested content goes to its slot. An empty slot shows its fallback.

Pages:

8. A component whose outermost elements are all `<html>`, `<tr>` or similar gets no tag.
9. Content with `slot="head"` at the top of a page is returned in `head`.
10. The server waits for `await` and stops at the first `yield`.

Build errors, each with the file and line:

11. Any type error, such as an unknown prop, and `innerHTML`. Also an
    object, an array or a promise as text or in a native attribute.
12. Content for a slot that the component doesn't have.
13. Code that we don't support yet.
14. A table part, content in the `<head>`, or an element such as a `<div>` in a `<p>` that the HTML
    parser would move, also across components and slots.

## How we work on a step

1. **Concept:** Claude shows the main idea, the data shapes and the alternatives. Lucas decides.
2. **Tests:** we agree on the behavior as a list of sentences.
3. **Code:** Claude writes the tests first, then the code, in parts small enough to review.
4. **Review:** Claude walks through the ideas in the code. The next step starts after Lucas is fine
   with this one.
