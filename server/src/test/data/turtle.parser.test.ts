/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import MillianRDFParser from '../../data/turtle/ttl-parser';
import { TurtleCstToQuadsVisitor } from '../../data/turtle/cst-to-quads-visitor';


const FIX = (name: string) => readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8');
const { iri } = await import('./helpers');

describe('data/turtle: MillianRDFParser', () => {
  it('parses valid Turtle into quads/tokens/prefixes', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse(FIX('valid.ttl'));
    expect(Array.isArray(res.quads)).toBe(true);
    expect(res.quads.length).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(res.tokens)).toBe(true);
    expect(res.prefixes && res.prefixes['ex']).toBe('http://example.com/');
    const hasKnows = res.quads.some(q =>
      iri(q,'p') === 'http://example.com/knows' && iri(q,'s').endsWith('/a') && iri(q,'o').endsWith('/b'));
    expect(hasKnows).toBe(true);
    const withPos = res.quads.find((q:any)=>q.positionToken);
    expect(withPos?.positionToken?.startLine).toBeGreaterThanOrEqual(1);
  });

  it('resolves @base when provided in input', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse(FIX('base.ttl'));
    expect(res.quads.length).toBe(1);
    expect(iri(res.quads[0],'s')).toBe('http://base/p');
  });

  it('retains Turtle comments without treating hashes in IRIs or literals as comments', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse([
      '# document comment',
      '@prefix ex: <http://example.com/#> .',
      'ex:s ex:p "a # inside a literal" ; # inline comment',
      '  # predicate comment',
      '  ex:q ex:o .',
      '# footer comment',
    ].join('\n'));

    expect(res.comments?.map(comment => comment.image)).toEqual([
      '# document comment',
      '# inline comment',
      '# predicate comment',
      '# footer comment',
    ]);
    expect(res.comments?.every(comment => comment.startOffset >= 0)).toBe(true);
  });

  it.each([
    ['double-quoted', '"double quoted"', 'double quoted'],
    ['single-quoted', "'single quoted'", 'single quoted'],
    ['long double-quoted', '"""long\ndouble quoted"""', 'long\ndouble quoted'],
    ['long single-quoted', "'''long\nsingle quoted'''", 'long\nsingle quoted'],
  ])('parses %s string literals without retaining delimiters', async (_name, lexical, expected) => {
    const parser = new MillianRDFParser();
    const res = await parser.parse([
      '@prefix ex: <http://example.com/> .',
      `ex:s ex:p ${lexical} . # adjacent comment`,
    ].join('\n'));

    expect(res.errors).toHaveLength(0);
    expect(res.quads).toHaveLength(1);
    expect(res.quads[0].object.value).toBe(expected);
    expect(res.comments?.map(comment => comment.image)).toEqual(['# adjacent comment']);
  });

  it('decodes standard Turtle character and Unicode escapes in string literals', async () => {
    const parser = new MillianRDFParser();
    const source = String.raw`@prefix ex: <http://example.com/> .
ex:s ex:p "line\nquote \" apostrophe \' slash \\ unicode \u263A \U0001F642" .`;
    const res = await parser.parse(source);

    expect(res.errors).toHaveLength(0);
    expect(res.quads).toHaveLength(1);
    expect(res.quads[0].object.value).toBe('line\nquote " apostrophe \' slash \\ unicode ☺ 🙂');
  });

  it('reports visitor conversion failures and discards partial results', async () => {
    const visit = vi.spyOn(TurtleCstToQuadsVisitor.prototype, 'visitTurtleDoc')
      .mockImplementation(() => {throw new Error('forced visitor failure');});

    try {
      const parser = new MillianRDFParser();
      const res = await parser.parse('@prefix ex: <http://example.com/> .\nex:s ex:p ex:o .');

      expect(res.errors).toHaveLength(1);
      expect(res.errors?.[0].message).toContain('Turtle graph conversion failed: forced visitor failure');
      expect(res.quads).toEqual([]);
    } finally {
      visit.mockRestore();
    }
  });

  it('does not attempt quad conversion after a semantic parse error', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse('missing:subject missing:predicate missing:object .');

    expect(res.errors?.length).toBeGreaterThan(0);
    expect(res.errors?.some(error => error.message?.includes('Turtle graph conversion failed'))).toBe(false);
    expect(res.quads).toEqual([]);
  });

  it('keeps anonymous blank nodes distinct from explicit generated-looking labels', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse([
      '@prefix ex: <http://example.com/> .',
      '[] ex:anonymous ex:first .',
      '_:b_0 ex:explicit ex:second .',
    ].join('\n'));

    expect(res.errors).toHaveLength(0);
    expect(res.quads).toHaveLength(2);
    const anonymous = res.quads.find(quad => quad.predicate.value.endsWith('anonymous'));
    const explicit = res.quads.find(quad => quad.predicate.value.endsWith('explicit'));
    expect(explicit?.subject.value).toBe('b_0');
    expect(anonymous?.subject.value).not.toBe(explicit?.subject.value);
  });

  it('reserves explicit labels before generating collection and property-list nodes', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse([
      '@prefix ex: <http://example.com/> .',
      'ex:root ex:list ( ex:first ex:second ) ;',
      '  ex:nested [ ex:p ex:o ] .',
      '_:b_0 ex:explicit ex:zero .',
      '_:b_1 ex:explicit ex:one .',
    ].join('\n'));

    expect(res.errors).toHaveLength(0);
    const rootObjects = res.quads
      .filter(quad => quad.subject.value === 'http://example.com/root' && quad.object.termType === 'BlankNode')
      .map(quad => quad.object.value);
    expect(rootObjects).toHaveLength(2);
    expect(rootObjects).not.toContain('b_0');
    expect(rootObjects).not.toContain('b_1');
    expect(new Set(rootObjects).size).toBe(2);
  });

  it('handles generated-looking labels beyond the safe integer range', async () => {
    const parser = new MillianRDFParser();
    const res = await parser.parse([
      '@prefix ex: <http://example.com/> .',
      '_:b_9007199254740992 ex:explicit ex:value .',
      '[] ex:anonymous ex:first .',
      '[] ex:anonymous ex:second .',
    ].join('\n'));

    expect(res.errors).toHaveLength(0);
    const subjects = res.quads.map(quad => quad.subject.value);
    expect(new Set(subjects).size).toBe(3);
    expect(subjects).toContain('b_9007199254740992');
  });

  it('keeps returned prefix snapshots stable across later parses', async () => {
    const parser = new MillianRDFParser();
    const first = await parser.parse('@prefix ex: <http://example.com/> .\nex:s ex:p ex:o .');

    await parser.parse('@prefix other: <http://other.example/> .\nother:s other:p other:o .');

    expect(first.prefixes).toEqual({ ex: 'http://example.com/' });
  });

});


