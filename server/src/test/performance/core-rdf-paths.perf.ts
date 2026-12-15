/* eslint-disable @typescript-eslint/no-explicit-any */
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";

import { JsonLdParser } from "../../data/jsonld/jsonld-parser";
import MillianRDFParser from "../../data/turtle/ttl-parser";
import { TurtleFormatter } from "../../business/triple-management/formatting/turtle/turtle-formatter";
import { assertTurtleTransformationSafe } from "../../business/triple-management/formatting/turtle/turtle-transformation-verifier";
import { FilterQuads } from "../../business/triple-management/filtering/turtle/filter-triples";
import { GroupFormatter } from "../../business/triple-management/grouping/turtle/group-by-subject";
import { SortFormatter } from "../../business/triple-management/sorting/sort-formatter";
import { VoIDGenerator } from "../../business/triple-management/void-generate/void-generate";
import { DuplicateChecker } from "../../business/validation/turtle/duplicate-finder";

const formatterConfig = {
  indentSize: 2,
  useUntypedNumeric: true,
  useKnownPrefixes: false,
  compactSingletonLists: true,
  breakPredicates: true,
  breakObjects: false,
  breakSubject: true,
  blankLineBetweenSubjects: true,
  breakPredObj: true,
};

function turtle(subjects: number): string {
  return '@prefix ex: <http://example.com/> .\n'
    + Array.from({ length: subjects }, (_, index) =>
      `ex:s${index} ex:p ex:o${index} ; ex:label "value ${index}" .`).join('\n')
    + '\n';
}

function jsonld(nodes: number): string {
  return JSON.stringify({
    '@context': {
      ex: 'http://example.com/',
      label: 'ex:label',
      p: { '@id': 'ex:p', '@type': '@id' },
    },
    '@graph': Array.from({ length: nodes }, (_, index) => ({
      '@id': `ex:s${index}`,
      p: `ex:o${index}`,
      label: `value ${index}`,
    })),
  });
}

async function elapsed(action: () => void | Promise<void>): Promise<number> {
  const start = performance.now();
  await action();
  return performance.now() - start;
}

describe("core RDF path performance budgets", () => {
  it("keeps Turtle parsing and transformations responsive on 10,000 quads", async () => {
    const text = turtle(5_000);
    const parser = new MillianRDFParser();
    let parsed: Awaited<ReturnType<MillianRDFParser['parse']>>;
    const parseMs = await elapsed(async () => {
      parsed = await parser.parse(text);
    });

    expect(parsed!.errors).toHaveLength(0);
    expect(parsed!.quads).toHaveLength(10_000);
    expect(parseMs).toBeLessThan(5_000);

    let grouped = '';
    const groupMs = await elapsed(() => {
      grouped = new GroupFormatter().group(parsed!);
    });
    expect(grouped).toContain('ex:s4999');
    expect(groupMs).toBeLessThan(3_000);

    let formatted = '';
    const formatMs = await elapsed(async () => {
      formatted = await new TurtleFormatter().format(
        parsed!,
        { getAll: () => [] } as any,
        formatterConfig,
        text,
      );
    });
    expect(formatMs).toBeLessThan(5_000);

    const verifyMs = await elapsed(async () => {
      await assertTurtleTransformationSafe(
        text,
        formatted,
        'file:///performance.ttl',
        { console: { error: () => undefined } } as any,
      );
    });
    expect(verifyMs).toBeLessThan(5_000);

    const sortMs = await elapsed(async () => {
      await new SortFormatter().sortAndGroup(parsed!, 'subject', 'asc');
    });
    expect(sortMs).toBeLessThan(3_000);

    const filterMs = await elapsed(() => {
      const filtered = FilterQuads.apply(parsed!.quads, [], ['ex:p'], [], parsed!.prefixes ?? {});
      expect(filtered).toHaveLength(5_000);
    });
    expect(filterMs).toBeLessThan(1_000);

    const duplicateMs = await elapsed(async () => {
      await new DuplicateChecker().validate(parsed!);
    });
    expect(duplicateMs).toBeLessThan(1_000);

    const voidMs = await elapsed(() => {
      new VoIDGenerator().generateVoID(parsed!);
    });
    expect(voidMs).toBeLessThan(1_000);
  });

  it("groups a long RDF list without quadratic suffix construction", async () => {
    const text = '@prefix ex: <http://example.com/> .\n'
      + `ex:root ex:items ( ${Array.from({ length: 1_000 }, (_, index) => `ex:item${index}`).join(' ')} ) .\n`;
    const parsed = await new MillianRDFParser().parse(text);
    expect(parsed.errors).toHaveLength(0);

    let output = '';
    const groupMs = await elapsed(() => {
      output = new GroupFormatter().group(parsed);
    });

    expect(output).toContain('ex:item999');
    expect(groupMs).toBeLessThan(2_000);
  });

  it("groups a deeply nested blank-node chain without overflowing the call stack", async () => {
    const depth = 5_000;
    const text = '@prefix ex: <http://example.com/> .\n'
      + 'ex:root ex:next _:node0 .\n'
      + Array.from({ length: depth }, (_, index) => index === depth - 1
        ? `_:node${index} ex:value "end" .`
        : `_:node${index} ex:next _:node${index + 1} .`).join('\n')
      + '\n';
    const parsed = await new MillianRDFParser().parse(text);
    expect(parsed.errors).toHaveLength(0);

    let output = '';
    const groupMs = await elapsed(() => {
      output = new GroupFormatter().group(parsed);
    });

    expect(output).toContain('"end"');
    expect(groupMs).toBeLessThan(10_000);
  });

  it("parses 4,000 JSON-LD quads within a bounded time", async () => {
    let result: Awaited<ReturnType<JsonLdParser['parse']>>;
    const parseMs = await elapsed(async () => {
      result = await new JsonLdParser().parse(jsonld(2_000));
    });

    expect(result!.diagnostics.filter(diagnostic => diagnostic.severity === 1)).toHaveLength(0);
    expect(result!.quads).toHaveLength(4_000);
    expect(parseMs).toBeLessThan(10_000);
  });
});
