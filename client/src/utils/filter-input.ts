export function parseFilterInput(input?: string): string[] {
  if (!input) {return [];}
  const values: string[] = [];
  let current = '';
  let quote: '"' | "'" | undefined;
  let inIri = false;
  let escaped = false;

  for (const character of input) {
    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }
    if (character === '\\' && quote) {
      current += character;
      escaped = true;
      continue;
    }
    if (quote) {
      current += character;
      if (character === quote) {quote = undefined;}
      continue;
    }
    if (inIri) {
      current += character;
      if (character === '>') {inIri = false;}
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === '<') {
      inIri = true;
      current += character;
      continue;
    }
    if (character === ',') {
      const value = current.trim();
      if (value) {values.push(value);}
      current = '';
      continue;
    }
    current += character;
  }

  const value = current.trim();
  if (value) {values.push(value);}
  return values;
}
