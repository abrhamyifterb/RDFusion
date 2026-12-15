import { describe, expect, it } from 'vitest';

import { parseFilterInput } from '../src/utils/filter-input';

describe('parseFilterInput', () => {
  it('splits ordinary comma-separated RDF terms', () => {
    expect(parseFilterInput('ex:first, ex:second, <urn:third>')).toEqual([
      'ex:first',
      'ex:second',
      '<urn:third>',
    ]);
  });

  it('keeps commas inside quoted literals and IRIs', () => {
    expect(parseFilterInput('"Smith, John"@en, <http://example.com/a,b>, \'left, right\'')).toEqual([
      '"Smith, John"@en',
      '<http://example.com/a,b>',
      "'left, right'",
    ]);
  });

  it('handles escaped quotes and empty input', () => {
    expect(parseFilterInput('"quote \\" and, comma", ex:last')).toEqual([
      '"quote \\" and, comma"',
      'ex:last',
    ]);
    expect(parseFilterInput()).toEqual([]);
    expect(parseFilterInput(' , ')).toEqual([]);
  });
});
