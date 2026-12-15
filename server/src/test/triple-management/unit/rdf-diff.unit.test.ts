import { describe, expect, it } from 'vitest';

import { semanticAlignAndDiff } from '../../../business/triple-management/rdf-diff/alignAndDiff';

describe('semantic RDF diff', () => {
	it('recognizes isomorphic blank-node graphs with different labels and ordering', async () => {
		const left = [
			'@prefix ex: <http://example.com/> .',
			'ex:root ex:p _:left .',
			'_:left ex:first "one" ; ex:next _:tail .',
			'_:tail ex:value "two" .',
		].join('\n');
		const right = [
			'@prefix renamed: <http://example.com/> .',
			'_:end renamed:value "two" .',
			'_:start renamed:next _:end ; renamed:first "one" .',
			'renamed:root renamed:p _:start .',
		].join('\n');

		const result = await semanticAlignAndDiff(left, right, 'file:///diff.ttl');

		expect(result.isIsomorphic).toBe(true);
		expect(result.adds).toEqual([]);
		expect(result.dels).toEqual([]);
	});

	it('reports additions and deletions for changed RDF terms', async () => {
		const left = '@prefix ex: <http://example.com/> .\nex:s ex:p "before" .';
		const right = '@prefix ex: <http://example.com/> .\nex:s ex:p "after" .';
		const result = await semanticAlignAndDiff(left, right, 'file:///diff.ttl');

		expect(result.isIsomorphic).toBe(false);
		expect(result.adds).toHaveLength(1);
		expect(result.dels).toHaveLength(1);
		expect(result.adds[0]).toContain('after');
		expect(result.dels[0]).toContain('before');
	});

	it('resolves relative IRIs using the supplied base', async () => {
		const left = '<subject> <predicate> <object> .';
		const right = '<file:///workspace/subject> <file:///workspace/predicate> <file:///workspace/object> .';
		const result = await semanticAlignAndDiff(left, right, 'file:///workspace/document.ttl');

		expect(result.isIsomorphic).toBe(true);
	});

	it('recognizes isomorphic symmetric blank-node cycles without label dependence', async () => {
		const left = [
			'<urn:root> <urn:edge> _:a, _:b .',
			'_:a <urn:next> _:b .',
			'_:b <urn:next> _:a .',
		].join('\n');
		const right = [
			'_:right <urn:next> _:left .',
			'_:left <urn:next> _:right .',
			'<urn:root> <urn:edge> _:right, _:left .',
		].join('\n');

		const result = await semanticAlignAndDiff(left, right, 'file:///diff.ttl');

		expect(result.isIsomorphic).toBe(true);
		expect(result.adds).toEqual([]);
		expect(result.dels).toEqual([]);
	});
});
