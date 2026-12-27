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
- **Not allowed:** a `yield` inside another one, or inside a loop.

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
- **Lists** need a `key` on each item.

### Props and ownership

Props are live without a marker. Live data changes only in the function or file that created it, so
props are read-only.

```tsx
function* FoodRow({ food, handleRemove }: FoodRowProps) {
	yield <p>{food.name} <button onclick={() => handleRemove(food)}>Remove</button></p>;
}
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

- **The last one is live:** it switches when its condition changes.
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

- **No own tag:** a component whose outermost tag is `<html>`, `<head>`, `<body>` or a table part
  makes only markup. It has no `live` and no `host`.
- **Plain HTML:** `<like-button like-count="3">` works in any page that loads the component. We
  convert text to `number` and `boolean` by the prop's type. Objects only work in TSX.

### Rendering a page

`renderPage` returns three strings, and the project's server does the rest.

```tsx
const { html, head, scripts } = await renderPage(PostPage, { slug });
```

## Not confirmed yet

These worked in the spikes, but we never decided them. Each one comes up in the step that needs it.

- **`.server.ts`** marks a file that must never reach the browser. (step 3)
- **Light DOM** is the default output. Shadow DOM could come from the same source later. (step 2)
- **Unsupported code** is a build error, so the compiler never changes a meaning silently. (step 1)
- **Updates** run in the order of the source. (step 2)

## How it works

The compiler has a description of each component in the middle. It's plain data, so a test can
compare it directly, and neither writer has to know TypeScript's syntax tree.

```text
TSX ──read──▶ description ──write──▶ server code ──▶ HTML and data
                          └─write──▶ browser code
```

In the browser, the code continues from the server's HTML. It doesn't run the body's plain lines
again and writes nothing to the DOM until a value changes.

## Steps

Each step ends with something that runs.

1. **Static page:** markup, props and slots become a string, including `<html>` and table rows.
2. **Alive in the browser:** `live`, listeners, custom elements, cleanup, public methods.
3. **Takeover:** the browser continues from the server's HTML, with `await` and global `live`.
4. **Changing structure:** conditions, lists, and `if`, `switch` and `try` around `yield`.
5. **Everyday use:** a Vite plugin, build errors, event types and an example project.

After step 2 we can write a page that lives only in the browser. After step 4 the blog from
`spikes/blog` has to run on this package.

## How we work on a step

1. **Concept:** Claude shows the main idea, the data shapes and the alternatives. Lucas decides.
2. **Tests:** we agree on the behavior as a list of sentences.
3. **Code:** Claude writes the tests first, then the code, in parts small enough to review.
4. **Review:** Claude walks through the ideas in the code. The next step starts after Lucas is fine
   with this one.
