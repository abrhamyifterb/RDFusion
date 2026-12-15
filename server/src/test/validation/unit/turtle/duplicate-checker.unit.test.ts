/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect } from 'vitest';
import { DiagnosticSeverity } from 'vscode-languageserver';
import { DuplicateChecker } from '../../../../business/validation/turtle/duplicate-finder';
import { DataFactory } from 'n3';

function pos(line: number) {
  return {
    startLine: line, startColumn: 1,
    endLine: line, endColumn: 10
  };
}

describe('validation/turtle: DuplicateChecker (unit)', () => {
  it('warns once per occurrence of a duplicate triple', async () => {
    const parsed = {
      quads: [
        { subject: { value: 's' }, predicate: { value: 'p' }, object: { value: 'o' }, positionToken: pos(1) },
        { subject: { value: 's' }, predicate: { value: 'p' }, object: { value: 'o' }, positionToken: pos(3) },
        { subject: { value: 's2' }, predicate: { value: 'p2' }, object: { value: 'o2' }, positionToken: pos(5) }
      ],
      tokens: [], errors: []
    } as any;

    const checker = new DuplicateChecker();
    const diags = await checker.validate(parsed);
    const warns = diags.filter(d => d.severity === DiagnosticSeverity.Warning);
    expect(warns.length).toBe(2);
    expect(warns[0].message).toMatch(/Duplicate triple/i);
    expect(warns[0].code).toBe('duplicateTriple');
    expect(warns[0].source).toBe('RDFusion');
  });

  it('uses an end-exclusive LSP range that covers the full duplicate token', async () => {
    const parsed = {
      quads: [
        { subject: { value: 's' }, predicate: { value: 'p' }, object: { value: 'o' }, positionToken: pos(1) },
        { subject: { value: 's' }, predicate: { value: 'p' }, object: { value: 'o' }, positionToken: pos(3) },
      ],
      tokens: [], errors: []
    } as any;

    const checker = new DuplicateChecker();
    const [diagnostic] = await checker.validate(parsed);

    expect(diagnostic.range.start).toEqual({ line: 0, character: 0 });
    expect(diagnostic.range.end).toEqual({ line: 0, character: 10 });
  });

	it('does not report RDF terms with equal lexical values but different term types as duplicates', async () => {
		const { blankNode, namedNode, quad } = DataFactory;
		const first = quad(blankNode('same'), namedNode('urn:predicate'), blankNode('object')) as any;
		const second = quad(namedNode('same'), namedNode('urn:predicate'), namedNode('object')) as any;
		first.positionToken = pos(1);
		second.positionToken = pos(2);

		const diagnostics = await new DuplicateChecker().validate({
			quads: [first, second],
			tokens: [],
		} as any);

		expect(diagnostics).toEqual([]);
	});
});
