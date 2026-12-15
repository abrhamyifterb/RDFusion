/* eslint-disable @typescript-eslint/no-explicit-any */
import { DataManager } from '../../../data/data-manager';
import { ParsedGraph } from '../../../data/irdf-parser';
import { GroupFormatter } from '../grouping/turtle/group-by-subject';
import { MergeParams } from './merge-and-group-command';
import { DataFactory, Quad } from 'n3';
import { hasParseDiagnostics } from '../parsed-document-helper.js';

const { blankNode, quad } = DataFactory;

function scopeBlankNodes(quads: Quad[], sourceIndex: number): Quad[] {
	const labels = new Map<string, ReturnType<typeof blankNode>>();
	const mapTerm = (term: any): any => {
		if (term.termType === 'BlankNode') {
			let scoped = labels.get(term.value);
			if (!scoped) {
				scoped = blankNode(`merge_${sourceIndex}_${term.value}`);
				labels.set(term.value, scoped);
			}
			return scoped;
		}
		if (term.termType === 'Quad') {
			return quad(
				mapTerm(term.subject),
				mapTerm(term.predicate),
				mapTerm(term.object),
				mapTerm(term.graph),
			);
		}
		return term;
	};
	return quads.map(item => quad(
		mapTerm(item.subject),
		mapTerm(item.predicate),
		mapTerm(item.object),
		mapTerm(item.graph),
	));
}


export class MergeGroupService {
	constructor(private dataManager: DataManager) {}

	public async mergeAndGroup(params: MergeParams): Promise<string> {
		const parsedGraphs = await Promise.all(
			params.files.map(file => this.dataManager.parseDocument(file.uri, file.text, file.version))
		);
		for (const [index, parsedGraph] of parsedGraphs.entries()) {
			if (hasParseDiagnostics(parsedGraph)) {
				throw new Error(`Source file ${params.files[index].uri} contains parse errors.`);
			}
			if (parsedGraph.quads.some(item => item.graph.termType !== 'DefaultGraph')) {
				throw new Error(`Source file ${params.files[index].uri} contains named graphs, which cannot be represented in Turtle output.`);
			}
		}

		const mergedQuads = parsedGraphs.flatMap((parsedGraph, sourceIndex) =>
			scopeBlankNodes(parsedGraph.quads, sourceIndex)
		);
		
		const mergedPrefixes: Record<string, string> = {};
		for (const parsedGraph of parsedGraphs) {
			if ('prefixes' in parsedGraph && parsedGraph.prefixes) {
				Object.assign(mergedPrefixes, parsedGraph.prefixes);
			}
			if ('contextMap' in parsedGraph && parsedGraph.contextMap) {
				Object.assign(mergedPrefixes, Object.fromEntries(parsedGraph.contextMap.entries()));
			}
		}

		// console.log(`mergedPrefixes => ${JSON.stringify(mergedPrefixes)}`);
	
		const combined: ParsedGraph = {
			quads: mergedQuads,
			prefixes: mergedPrefixes,
			tokens: []
		};
	
		return new GroupFormatter().group(combined);
	}
}
