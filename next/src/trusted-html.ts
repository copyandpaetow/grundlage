//a symbol, so data from JSON can't pass for trusted HTML
const HTML = Symbol("trusted HTML");

export interface TrustedHTML {
	readonly [HTML]: string;
}

/** Marks a string as markup. It isn't cleaned, so text from visitors goes through a sanitizer first. */
export const trustedHTML = (html: string): TrustedHTML => {
	return { [HTML]: html };
};

export const isTrustedHTML = (value: unknown): value is TrustedHTML =>
	typeof value === "object" && value !== null && HTML in value;

export const htmlOf = (trusted: TrustedHTML): string => trusted[HTML];
