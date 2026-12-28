import { component as renderComponent, type Rendered, type ServerComponent } from "./runtime.ts";

type PageComponent<Props> = (props: Props) => Generator | AsyncGenerator;

export interface RenderedPage {
	html: string;
	/** What the page component yields at its top with slot="head". */
	head: string;
}

export const renderPage = async <Props extends object>(
	component: PageComponent<Props>,
	props: Props,
): Promise<RenderedPage> => {
	const headParts: Rendered[] = [];
	const compiled = component as unknown as ServerComponent;
	const html = (await renderComponent(compiled, props, {}, "", headParts)) ?? "";

	//oxlint-disable-next-line await-thenable -- some are strings, some are loading
	const head = (await Promise.all(headParts)).join("");

	//TSX can't hold a doctype, and without one the browser falls back to its old layout rules
	return { html: /^<html[ >]/.test(html) ? `<!doctype html>${html}` : html, head };
};
