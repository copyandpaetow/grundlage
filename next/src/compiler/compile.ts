import { readProject, type ReadOptions } from "./read.ts";
import { writeServer } from "./write-server.ts";

export type CompileOptions = ReadOptions;

export interface CompiledFile {
	path: string;
	server: string;
}

/** Turns a project's TSX files into TypeScript without TSX. The types stay, the bundler removes them. */
export const compile = (options: CompileOptions): CompiledFile[] => {
	const descriptions = readProject(options);

	return descriptions.map((file) => ({ path: file.path, server: writeServer(file) }));
};
