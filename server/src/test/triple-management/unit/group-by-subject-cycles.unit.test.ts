import { describe, expect, it } from 'vitest';
import { Parser as N3Parser } from 'n3';
import type { Literal, Quad, Term } from 'n3';
import type { Connection } from 'vscode-languageserver';
import { GroupFormatter } from '../../../business/triple-management/grouping/turtle/group-by-subject';
import { assertTurtleTransformationSafe } from '../../../business/triple-management/formatting/turtle/turtle-transformation-verifier';
import { SortFormatter } from '../../../business/triple-management/sorting/sort-formatter';
import MillianRDFParser from '../../../data/turtle/ttl-parser';

function quadSignatures(quads: Quad[]): string[] {
	const term = (value: Term) => {
		if (value.termType !== 'Literal') {return `${value.termType}:${value.value}`;}
		const literal = value as Literal;
		return `${literal.termType}:${literal.value}:${literal.language}:${literal.datatype.value}`;
	};
	return quads
		.map(quad => `${term(quad.subject)} ${term(quad.predicate)} ${term(quad.object)}`)
		.sort();
}

async function groupSafely(source: string): Promise<string> {
	const parser = new MillianRDFParser();
	const parsed = await parser.parse(source);
	expect(parsed.errors).toHaveLength(0);

	const output = new GroupFormatter().group(parsed);
	expect(() => new N3Parser({ format: 'text/turtle' }).parse(output)).not.toThrow();
	const reparsed = await parser.parse(output);
	expect(reparsed.errors).toHaveLength(0);
	expect(quadSignatures(reparsed.quads)).toEqual(quadSignatures(parsed.quads));
	return output;
}

async function groupSemanticallySafely(source: string): Promise<string> {
	const parser = new MillianRDFParser();
	const parsed = await parser.parse(source);
	expect(parsed.errors).toHaveLength(0);

	const output = new GroupFormatter().group(parsed);
	await expect(assertTurtleTransformationSafe(
		source,
		output,
		'file:///grouping-semantic-test.ttl',
		{ console: { error: () => undefined } } as unknown as Connection,
	)).resolves.toBeUndefined();
	return output;
}

describe('GroupFormatter cycle handling', () => {
	it('preserves a self-referencing blank node with an explicit label', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p _:self .',
			'_:self ex:p _:self .',
		].join('\n'));

		expect(output).toContain('_:self');
	});

	it('preserves an orphan two-node blank-node cycle', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'_:left ex:p _:right .',
			'_:right ex:p _:left .',
		].join('\n'));

		expect(output).toContain('_:left');
		expect(output).toContain('_:right');
	});

	it('preserves a cyclic RDF list without attempting collection shorthand', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:root ex:p _:list .',
			'_:list rdf:first ex:item ; rdf:rest _:list .',
		].join('\n'));

		expect(output).toContain('_:list');
		expect(output).not.toContain('( ex:item )');
	});

	it('continues to compact an ordinary acyclic RDF list', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p ( ex:first ex:second ) .',
		].join('\n'));

		expect(output).toContain('( ex:first ex:second )');
	});

	it('preserves the identity of a blank node shared by multiple subjects', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'ex:first ex:p _:shared .',
			'ex:second ex:p _:shared .',
			'_:shared ex:q ex:o .',
		].join('\n'));

		expect(output.match(/_:shared/g)).toHaveLength(3);
		expect(output).not.toContain('[ ex:q ex:o ]');
	});

	it('preserves the identity of an RDF list shared by multiple subjects', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:first ex:p _:sharedList .',
			'ex:second ex:p _:sharedList .',
			'_:sharedList rdf:first ex:item ; rdf:rest rdf:nil .',
		].join('\n'));

		expect(output.match(/_:sharedList/g)).toHaveLength(3);
	});

	it('continues to inline a singly-owned blank-node property list', async () => {
		const output = await groupSafely([
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p [ ex:q ex:o ] .',
		].join('\n'));

		expect(output).toContain('[ ex:q ex:o ]');
	});

	it('preserves a list tail that is also referenced outside the list', async () => {
		await groupSemanticallySafely([
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:root ex:p _:head .',
			'ex:other ex:p _:tail .',
			'_:head rdf:first ex:first ; rdf:rest _:tail .',
			'_:tail rdf:first ex:second ; rdf:rest rdf:nil .',
		].join('\n'));
	});

	it('preserves additional properties on an externally referenced list node', async () => {
		await groupSemanticallySafely([
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:root ex:p _:list .',
			'_:list rdf:first ex:item ; rdf:rest rdf:nil ; ex:note "keep me" .',
		].join('\n'));
	});

	it('preserves additional properties on an internal list node', async () => {
		await groupSemanticallySafely([
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:root ex:p _:head .',
			'_:head rdf:first ex:first ; rdf:rest _:tail .',
			'_:tail rdf:first ex:second ; rdf:rest rdf:nil ; ex:note "keep me" .',
		].join('\n'));
	});

	it('keeps distinct blank nodes even when their properties are identical', async () => {
		await groupSemanticallySafely([
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p _:first, _:second .',
			'_:first ex:q ex:o .',
			'_:second ex:q ex:o .',
		].join('\n'));
	});

	it('keeps distinct RDF lists even when their items are identical', async () => {
		await groupSemanticallySafely([
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p ( ex:item ), ( ex:item ) .',
		].join('\n'));
	});

	it('does not merge a relative named node with a blank node having the same lexical value', async () => {
		const output = await groupSemanticallySafely([
			'<same> <urn:predicate> <urn:named-object> .',
			'_:same <urn:predicate> <urn:blank-object> .',
		].join('\n'));

		expect(output).toContain('<same> <urn:predicate> <urn:named-object>');
		expect(output).toContain('_:same <urn:predicate> <urn:blank-object>');
	});

	it.each([
		['an orphan list with multiple properties', [
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'_:list rdf:first ex:item ; rdf:rest rdf:nil ; ex:first "one" ; ex:second "two" .',
		].join('\n')],
		['a malformed list with multiple first values', [
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:root ex:p _:list .',
			'_:list rdf:first ex:first, ex:second ; rdf:rest rdf:nil .',
		].join('\n')],
		['a named RDF list node', [
			'@prefix ex: <http://example.com/> .',
			'@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
			'ex:root ex:p ex:list .',
			'ex:list rdf:first ex:item ; rdf:rest rdf:nil .',
		].join('\n')],
		['a shared descendant in nested blank nodes', [
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p _:left, _:right .',
			'_:left ex:child _:shared ; ex:name "left" .',
			'_:right ex:child _:shared ; ex:name "right" .',
			'_:shared ex:value "shared" .',
		].join('\n')],
		['typed, language-tagged, and escaped literals', [
			'@prefix ex: <http://example.com/> .',
			'@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
			'ex:s ex:typed "0042"^^xsd:integer ;',
			'  ex:language "hello"@en-GB ;',
			'  ex:escaped "line\\nquote \\" slash \\\\" .',
		].join('\n')],
		['relative IRIs resolved against a base', [
			'@base <http://example.com/base/> .',
			'@prefix ex: <vocab#> .',
			'<subject> ex:p <object> .',
		].join('\n')],
	] as const)('preserves %s', async (_name, source) => {
		await groupSemanticallySafely(source);
	});

	it('keeps RDF semantics across every sorting mode and direction', async () => {
		const source = [
			'@prefix ex: <http://example.com/> .',
			'ex:z ex:p _:head ; ex:label "last"@en .',
			'ex:a ex:p _:head ; ex:label "first"^^<http://www.w3.org/2001/XMLSchema#string> .',
			'_:head ex:child _:left, _:right .',
			'_:left ex:value "same" .',
			'_:right ex:value "same" .',
		].join('\n');
		const parsed = await new MillianRDFParser().parse(source);
		expect(parsed.errors).toHaveLength(0);

		for (const mode of ['subject', 'predicate']) {
			for (const direction of ['asc', 'desc']) {
				const output = await new SortFormatter().sortAndGroup(parsed, mode, direction);
				await expect(assertTurtleTransformationSafe(
					source,
					output,
					'file:///sorting-semantic-test.ttl',
					{ console: { error: () => undefined } } as unknown as Connection,
				)).resolves.toBeUndefined();
			}
		}
	});

	it.each([
		['an anonymous node beside an explicit generated-looking label', [
			'@prefix ex: <http://example.com/> .',
			'[] ex:value "anonymous" .',
			'_:b_0 ex:value "explicit" .',
		].join('\n')],
		['collections and property lists beside reserved labels', [
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:list ( ex:first ex:second ) ; ex:nested [ ex:p ex:o ] .',
			'_:b_0 ex:value "zero" .',
			'_:b_1 ex:value "one" .',
		].join('\n')],
		['a label beyond the JavaScript safe-integer range', [
			'@prefix ex: <http://example.com/> .',
			'_:b_9007199254740992 ex:value "explicit" .',
			'[] ex:value "anonymous" .',
		].join('\n')],
	] as const)('preserves %s without blank-node collisions', async (_name, source) => {
		await groupSemanticallySafely(source);
	});

	it('preserves generated acyclic blank-node graphs with branching and sharing', async () => {
		for (let seed = 1; seed <= 5; seed++) {
			let state = seed;
			const random = () => {
				state = (state * 1_664_525 + 1_013_904_223) >>> 0;
				return state;
			};
			const nodeCount = 40;
			const lines = [
				'@prefix ex: <http://example.com/> .',
				'ex:root ex:entry _:node0, _:node1, _:node2 .',
			];
			for (let index = 0; index < nodeCount; index++) {
				const objects = [`ex:index "${seed}-${index}"`];
				if (index + 1 < nodeCount) {objects.push(`ex:next _:node${index + 1}`);}
				if (index + 3 < nodeCount && random() % 3 === 0) {
					objects.push(`ex:branch _:node${index + 3}`);
				}
				lines.push(`_:node${index} ${objects.join(' ; ')} .`);
			}
			await groupSemanticallySafely(lines.join('\n'));
		}
	});
});
