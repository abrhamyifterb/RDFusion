import { DataFactory, Parser, Writer } from 'n3';
import type { Quad } from 'n3';
import { describe, expect, it } from 'vitest';
import type { Connection } from 'vscode-languageserver';

import { FilterQuads } from '../../../business/triple-management/filtering/turtle/filter-triples';
import { TurtleFilterCommand } from '../../../business/triple-management/filtering/turtle/turtle-filter-command';
import { JsonldFilterCommand } from '../../../business/triple-management/filtering/jsonld/jsonld-filter-command';
import { assertTurtleTransformationSafe } from '../../../business/triple-management/formatting/turtle/turtle-transformation-verifier';
import { canonURDNA2015 } from '../../../business/triple-management/rdf-diff/canonize';
import { JsonLdParser } from '../../../data/jsonld/jsonld-parser';

const { blankNode, literal, namedNode, quad } = DataFactory;
const connection = { console: { error: () => undefined } } as unknown as Connection;

async function toNQuads(quads: Quad[]): Promise<string> {
	const writer = new Writer({ format: 'N-Quads' });
	writer.addQuads(quads);
	return new Promise((resolve, reject) => writer.end((error, result) =>
		error ? reject(error) : resolve(result),
	));
}

describe('FilterQuads RDF-term matching', () => {
	it('matches IRIs and literal lexical values case-sensitively', () => {
		const quads = [
			quad(namedNode('urn:subject:Upper'), namedNode('urn:predicate'), namedNode('urn:object:Upper')),
			quad(namedNode('urn:subject:lower'), namedNode('urn:predicate'), literal('Alice')),
		];

		expect(FilterQuads.apply(quads, ['<urn:subject:upper>'], [], [], {})).toHaveLength(0);
		expect(FilterQuads.apply(quads, [], [], ['alice'], {})).toHaveLength(0);
		expect(FilterQuads.apply(quads, [], [], ['Alice'], {})).toEqual([quads[1]]);
	});

	it('resolves namespaces exactly without appending separators', () => {
		const item = quad(
			namedNode('urn:example:item'),
			namedNode('urn:example:predicate'),
			namedNode('urn:example:object'),
		);

		expect(FilterQuads.apply([item], ['ex:item'], ['ex:predicate'], ['ex:object'], {
			ex: 'urn:example:',
		})).toEqual([item]);
	});

	it('matches typed and language-tagged literal filters as RDF terms', () => {
		const parser = new Parser();
		const quads = parser.parse([
			'@prefix ex: <http://example.com/> .',
			'@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
			'ex:s ex:value "0042"^^xsd:integer .',
			'ex:s ex:value "hello"@en-GB .',
		].join('\n'));

		expect(FilterQuads.apply(quads, [], [], ['"0042"^^xsd:integer'], {
			ex: 'http://example.com/',
			xsd: 'http://www.w3.org/2001/XMLSchema#',
		})).toEqual([quads[0]]);
		expect(FilterQuads.apply(quads, [], [], ['"hello"@en-gb'], {})).toEqual([quads[1]]);
		expect(FilterQuads.apply(quads, [], [], ['"hello"@fr'], {})).toHaveLength(0);
	});

	it('accepts explicit blank-node labels in subject and object filters', () => {
		const item = quad(blankNode('shared'), namedNode('urn:predicate'), blankNode('target'));

		expect(FilterQuads.apply([item], ['_:shared'], [], ['_:target'], {})).toEqual([item]);
	});

	it('distinguishes blank-node filters from named-node filters with the same lexical value', () => {
		const blank = quad(blankNode('shared'), namedNode('urn:predicate'), blankNode('target'));
		const named = quad(namedNode('shared'), namedNode('urn:predicate'), namedNode('target'));

		expect(FilterQuads.apply([blank, named], ['_:shared'], [], ['_:target'], {})).toEqual([blank]);
		expect(FilterQuads.apply([blank, named], ['<shared>'], [], ['<target>'], {})).toEqual([named]);
	});

	it('serializes a selected Turtle subset without changing its RDF graph', async () => {
		const source = [
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p _:selected, _:other .',
			'_:selected ex:value "keep" .',
			'_:other ex:value "drop" .',
		].join('\n');
		const parser = new Parser();
		const selected = parser.parse(source).filter(item => item.object.value !== 'drop');
		const expected = await new Promise<string>((resolve, reject) => {
			const writer = new Writer({ prefixes: { ex: 'http://example.com/' } });
			writer.addQuads(selected);
			writer.end((error, result) => error ? reject(error) : resolve(result));
		});
		const output = new TurtleFilterCommand().filter(selected, { ex: 'http://example.com/' });

		await expect(assertTurtleTransformationSafe(
			expected,
			output,
			'file:///filter.ttl',
			connection,
		)).resolves.toBeUndefined();
	});

	it('serializes a selected JSON-LD named-graph subset without losing graph identity', async () => {
		const selected = [quad(
			namedNode('urn:subject'),
			namedNode('urn:predicate'),
			blankNode('object'),
			namedNode('urn:graph'),
		), quad(
			blankNode('object'),
			namedNode('urn:value'),
			literal('kept'),
			namedNode('urn:graph'),
		)];
		const output = await new JsonldFilterCommand().format(selected);
		const reparsed = await new JsonLdParser().parse(output);
		expect(reparsed.diagnostics.filter(item => item.severity === 1)).toHaveLength(0);
		const [expected, actual] = await Promise.all([
			canonURDNA2015(await toNQuads(selected), connection),
			canonURDNA2015(await toNQuads(reparsed.quads), connection),
		]);

		expect(actual).toBe(expected);
	});
});
