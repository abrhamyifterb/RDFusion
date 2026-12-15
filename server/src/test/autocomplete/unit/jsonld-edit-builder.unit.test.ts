import { describe, it, expect } from 'vitest';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { parseAst } from './helpers';
import { TextEdit } from 'vscode-languageserver/node';
import { JsonLdEditBuilder } from '../../../business/autocomplete/prefix/jsonld/jsonld-edit-builder';
import { IriExpectationIndex } from '../../../business/autocomplete/prefix/jsonld/iri-expectation-index';
import { assertJsonLdTransformationSafe } from '../../../business/triple-management/formatting/jsonld/jsonld-transformation-verifier';
import { getSharedDocumentLoader } from '../../../data/jsonld/auto-document-loader';
import type { Connection } from 'vscode-languageserver';

function applyEdits(text: string, document: TextDocument, edits: TextEdit[]): string {
  return [...edits]
    .sort((left, right) => document.offsetAt(right.range.start) - document.offsetAt(left.range.start))
    .reduce((current, edit) => {
      const start = document.offsetAt(edit.range.start);
      const end = document.offsetAt(edit.range.end);
      return current.slice(0, start) + edit.newText + current.slice(end);
    }, text);
}

const connection = { console: { error: () => undefined } } as unknown as Connection;

describe('JsonLdEditBuilder (unit)', () => {
  it('adds a context mapping when prefix is missing', () => {
    const text = '{ "@context": { "ex": "http://ex/" }, "ex:p": "v" }';
    const doc = TextDocument.create('file:///doc.jsonld','json',1,text);
    const edits: TextEdit[] = [];
    const builder = new JsonLdEditBuilder(doc, text, parseAst(text));
    const ctx = new Map<string,string>([['ex','http://ex/']]);
    builder.ensurePrefixMapping('dc','http://purl.org/dc/terms/', ctx, edits);
    expect(edits.length).toBeGreaterThan(0);
  });

	it('preserves object-valued context definitions when adding a prefix', async () => {
		const text = JSON.stringify({
			'@context': {
				ex: 'http://example.com/',
				friend: { '@id': 'ex:friend', '@type': '@id' },
			},
			'@id': 'ex:alice',
			friend: 'ex:bob',
		});
		const doc = TextDocument.create('file:///context.jsonld', 'jsonld', 1, text);
		const edits: TextEdit[] = [];
		new JsonLdEditBuilder(doc, text, parseAst(text)).ensurePrefixMapping(
			'schema',
			'http://schema.org/',
			new Map([['ex', 'http://example.com/'], ['friend', 'http://example.com/friend']]),
			edits,
		);
		const output = applyEdits(text, doc, edits);
		const context = JSON.parse(output)['@context'];

		expect(context.friend).toEqual({ '@id': 'ex:friend', '@type': '@id' });
		await expect(assertJsonLdTransformationSafe(
			JSON.parse(text),
			JSON.parse(output),
			connection,
			getSharedDocumentLoader(),
		)).resolves.toBeUndefined();
	});

	it('renames a compact prefix without flattening context definitions', async () => {
		const text = JSON.stringify({
			'@context': {
				ex: 'http://example.com/',
				friend: { '@id': 'ex:friend', '@type': '@id' },
			},
			'@id': 'ex:alice',
			friend: 'ex:bob',
		});
		const doc = TextDocument.create('file:///rename.jsonld', 'jsonld', 1, text);
		const ast = parseAst(text);
		const index = new IriExpectationIndex();
		index.init({ text, ast });
		const edits: TextEdit[] = [];
		const builder = new JsonLdEditBuilder(doc, text, ast);
		builder.renameCompactPrefixEverywhere('ex', 'renamed', index, edits);
		builder.renameContextPrefixDefinition('ex', 'renamed', edits);
		const output = applyEdits(text, doc, edits);
		const context = JSON.parse(output)['@context'];

		expect(context.renamed).toBe('http://example.com/');
		expect(context.friend).toEqual({ '@id': 'renamed:friend', '@type': '@id' });
		await expect(assertJsonLdTransformationSafe(
			JSON.parse(text),
			JSON.parse(output),
			connection,
			getSharedDocumentLoader(),
		)).resolves.toBeUndefined();
	});
});
