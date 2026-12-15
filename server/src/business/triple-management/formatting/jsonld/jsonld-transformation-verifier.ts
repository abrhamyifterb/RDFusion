/* eslint-disable @typescript-eslint/no-explicit-any */
import * as jsonld from 'jsonld';
import { createScanner, SyntaxKind } from 'jsonc-parser';
import type { Connection } from 'vscode-languageserver';

import { canonURDNA2015, sortLinesUnique } from '../../rdf-diff/canonize.js';
import { parseNQuadsToGraph } from '../../rdf-diff/parse.js';

export class JsonLdTransformationSafetyError extends Error {
	constructor(message: string) {
		super(`JSON-LD transformation was cancelled because ${message} The document was not changed.`);
		this.name = 'JsonLdTransformationSafetyError';
	}
}

async function toNQuads(input: any, documentLoader: any, label: 'original' | 'generated'): Promise<string> {
	try {
		return await jsonld.toRDF(input, {
			format: 'application/n-quads',
			documentLoader,
		}) as string;
	} catch {
		throw new JsonLdTransformationSafetyError(
			label === 'original'
				? 'the original document could not be verified safely.'
				: 'the generated output is not valid JSON-LD.',
		);
	}
}

export async function assertJsonLdTransformationSafe(
	original: any,
	generated: any,
	connection: Connection,
	documentLoader: any,
): Promise<void> {
	const originalNQuads = await toNQuads(original, documentLoader, 'original');
	const generatedNQuads = await toNQuads(generated, documentLoader, 'generated');
	const originalHasBlankNodes = parseNQuadsToGraph(originalNQuads).bnodes.size > 0;
	const generatedHasBlankNodes = parseNQuadsToGraph(generatedNQuads).bnodes.size > 0;

	if (originalHasBlankNodes !== generatedHasBlankNodes) {
		throw new JsonLdTransformationSafetyError('the generated output changes the RDF data.');
	}
	if (!originalHasBlankNodes) {
		if (sortLinesUnique(originalNQuads) !== sortLinesUnique(generatedNQuads)) {
			throw new JsonLdTransformationSafetyError('the generated output changes the RDF data.');
		}
		return;
	}

	try {
		const [canonicalOriginal, canonicalGenerated] = await Promise.all([
			canonURDNA2015(originalNQuads, connection),
			canonURDNA2015(generatedNQuads, connection),
		]);
		if (canonicalOriginal !== canonicalGenerated) {
			throw new JsonLdTransformationSafetyError('the generated output changes the RDF data.');
		}
	} catch (error) {
		if (error instanceof JsonLdTransformationSafetyError) {throw error;}
		throw new JsonLdTransformationSafetyError('the RDF data could not be verified safely.');
	}
}

export function countJsonComments(text: string): number {
	const scanner = createScanner(text, false);
	let count = 0;
	for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
		if (token === SyntaxKind.LineCommentTrivia || token === SyntaxKind.BlockCommentTrivia) {count++;}
	}
	return count;
}
