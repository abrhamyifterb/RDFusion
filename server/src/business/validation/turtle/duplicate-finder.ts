/* eslint-disable @typescript-eslint/no-explicit-any */
import {
	Diagnostic,
	DiagnosticSeverity,
	Range,
	Position,
} from "vscode-languageserver/node.js";
import { JsonldParsedGraph, ParsedGraph } from '../../../data/irdf-parser';
import { termToId } from 'n3';

function termIdentity(term: any): string {
	if (term?.termType) {return termToId(term);}
	const language = term?.language ? `@${term.language}` : '';
	const datatype = !language && term?.datatype?.value ? `^^${term.datatype.value}` : '';
	return `${term?.value ?? ''}${language}${datatype}`;
}

export class DuplicateChecker {
	private readonly key = 'duplicateTriple';

	constructor() {}

	public async validate(
		parsed: ParsedGraph | JsonldParsedGraph
	): Promise<Diagnostic[]> {
		const diagnostics: Diagnostic[] = [];
		const quads = parsed.quads;
		if (!quads || quads.length === 0) {
			return diagnostics;
		}
	
		const map = new Map<string, any[]>();
		for (const q of quads) {
			const key = [
				termIdentity(q.subject),
				termIdentity(q.predicate),
				termIdentity(q.object),
				termIdentity(q.graph),
			].join('|');
			const arr = map.get(key) || [];
			arr.push(q);
			map.set(key, arr);
		}
	
		const duplicateGroups = Array.from(map.values()).filter(
			(group) => group.length > 1
		);
		
		for (const group of duplicateGroups) {
			for (const q of group) {
				if (!q.positionToken) {	continue; }
		
				const otherPositions = group
					.filter((r) => r !== q && r.positionToken)
					.map((r) => {
						const { startLine } = r.positionToken;
						return `${startLine}`;
					})
					.join(", ");
				
				const spo = `${q.subject.value} ${q.predicate.value} ${q.object.value} .`;
				const message = otherPositions
					? `Duplicate triple "${spo}" also at line ${otherPositions}`
					: `Duplicate triple`;
		
				const { startLine, startColumn, endLine, endColumn } = q.positionToken;
				diagnostics.push({
					range: Range.create(
						Position.create(startLine - 1, startColumn - 1),
						Position.create(endLine - 1, endColumn)
					),
					message,
					severity: DiagnosticSeverity.Warning,
					code: this.key,
					source: "RDFusion",
				});
			}
		}
	
		return diagnostics;
	}
}
