import { Quad, Literal, Parser, Term } from 'n3';

interface LiteralFilter {
	value: string;
	datatype?: string;
	language?: string;
}

export class FilterQuads {
	private static normalize(s: string): string {
		// eslint-disable-next-line no-useless-escape
		return s.replace(/^['\"]|['\"]$/g, '');
	}

	private static resolveIri(raw: string, prefixes: Record<string, string>): string {
		const trimmed = raw.trim();
		if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
			return trimmed.slice(1, -1);
		}
		if (trimmed.startsWith('_:')) {return trimmed.slice(2);}
		const [pfx, local] = trimmed.split(':', 2);
		if (prefixes[pfx]) {
			return prefixes[pfx] + local;
		}
		return trimmed;
	}
	
	private static parseLiteralFilter(raw: string, prefixes: Record<string, string>): LiteralFilter {
		const text = raw.trim();
		if (text.startsWith('"') || text.startsWith("'")) {
			try {
				const declarations = Object.entries(prefixes)
					.map(([prefix, iri]) => `@prefix ${prefix}: <${iri}> .`)
					.join('\n');
				const parsed = new Parser().parse(
					`${declarations}\n<urn:rdfusion:subject> <urn:rdfusion:predicate> ${text} .`,
				);
				const object = parsed[0]?.object;
				if (object?.termType === 'Literal') {
					return {
						value: object.value,
						datatype: object.datatype.value,
						language: object.language || undefined,
					};
				}
			} catch {
				// Invalid filter syntax simply cannot match a parsed RDF literal.
				return { value: text };
			}
		}
		return { value: text };
	}

	private static matchesResource(
		term: Term,
		patterns: string[],
		prefixes: Record<string, string>
	): boolean {
		if (patterns.length === 0) {return true;}
		return patterns.some(pattern => {
			const trimmed = pattern.trim();
			if (trimmed.startsWith('_:')) {
				return term.termType === 'BlankNode'
					&& term.value === FilterQuads.resolveIri(trimmed, prefixes);
			}
			return term.termType === 'NamedNode'
				&& term.value === FilterQuads.resolveIri(trimmed, prefixes);
		});
	}

	private static matchesLiteral(
		q: Quad,
		filters: LiteralFilter[],
		_prefixes: Record<string, string>
	): boolean {
		if (filters.length === 0) {return true;}
		if (q.object.termType !== 'Literal') {return false;}
		const lit = q.object as Literal;
		const val = FilterQuads.normalize(lit.value);
		const dt = lit.datatype?.value;
		const language = lit.language || undefined;
		return filters.some(f => {
			const fv = FilterQuads.normalize(f.value);
			const fd = f.datatype;
			return fv === val
				&& (!fd || fd === dt)
				&& (!f.language || f.language.toLowerCase() === language?.toLowerCase());
		});
	}

	public static apply(
		quads: Quad[],
		subjectFilters: string[],
		predicateFilters: string[],
		objectFilters: string[],
		prefixes: Record<string, string>
	): Quad[] {
		const objFilters = objectFilters.map(raw =>
			this.parseLiteralFilter(raw, prefixes)
		);

		return quads.filter(q =>
			FilterQuads.matchesResource(q.subject, subjectFilters, prefixes) &&
			FilterQuads.matchesResource(q.predicate, predicateFilters, prefixes) &&
			(q.object.termType === 'Literal'
				? FilterQuads.matchesLiteral(q, objFilters, prefixes)
				: FilterQuads.matchesResource(q.object, objectFilters, prefixes))
		);
	}
}
