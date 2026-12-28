import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { onTestFinished } from "vitest";
import { compile, type CompileOptions } from "../compiler/compile.ts";
import { renderPage, type RenderedPage } from "../server/render-page.ts";

//inside the package, so the files can import "grundlage-next"
const OUTPUT = join(import.meta.dirname, "../../.test-output");

/** Writes the files into a project of their own, which is gone after the test. */
export const createProject = (files: Record<string, string>): string => {
	mkdirSync(OUTPUT, { recursive: true });
	const folder = mkdtempSync(join(OUTPUT, "project-"));
	onTestFinished(() => rmSync(folder, { recursive: true }));
	const tsconfig = {
		extends: "../../tsconfig.json",
		//a test may leave a prop unused
		compilerOptions: { noUnusedLocals: false, noUnusedParameters: false },
		include: ["."],
	};
	writeFileSync(join(folder, "tsconfig.json"), JSON.stringify(tsconfig));
	for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
	return folder;
};

/** Compiles the files, loads the result and renders the component Page from page.tsx. */
export const renderProject = async (
	files: Record<string, string>,
	props: object = {},
	options: Omit<CompileOptions, "tsconfig"> = {},
): Promise<RenderedPage> => {
	const folder = createProject(files);
	const compiled = compile({ tsconfig: join(folder, "tsconfig.json"), ...options });
	const output = join(folder, "output");
	mkdirSync(output);
	for (const { path, server } of compiled) writeFileSync(join(output, basename(path)), server);
	const { Page } = await import(join(output, "page.tsx"));
	return renderPage(Page, props);
};
