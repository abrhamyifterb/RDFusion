import { Quad, Term, termToId } from 'n3';
import { JsonldParsedGraph, ParsedGraph } from '../../../../data/irdf-parser';

export class SubjectIndex {
	private index = new Map<string, Quad[]>();

	public rebuild(quads: Quad[]): void {
		this.index.clear();
		for (const quad of quads) {
			const key = termToId(quad.subject);
			const bucket = this.index.get(key);
			if (bucket) {bucket.push(quad);}
			else {this.index.set(key, [quad]);}
		}
	}

	public getBySubject(subject: Term, graph: ParsedGraph | JsonldParsedGraph): Quad[] {
		const key = termToId(subject);
		let bucket = this.index.get(key);
		if (!bucket) {
			bucket = graph.quads.filter(q => termToId(q.subject) === key);
			this.index.set(key, bucket);
		}
		return bucket;
	}
	
	public applyDelta(delta: { added: Quad[]; removed: Quad[] }) {
		for (const q of delta.removed) {
		const key = termToId(q.subject);
		const bucket = this.index.get(key);
		if (bucket) {
			for (let i = bucket.length - 1; i >= 0; i--) {
				if (bucket[i] === q) {bucket.splice(i, 1);}
			}
			if (bucket.length === 0) {this.index.delete(key);}
		}
		}
		for (const q of delta.added) {
			const key = termToId(q.subject);
			const bucket = this.index.get(key);
			if (bucket) {bucket.push(q);}
			else {this.index.set(key, [q]);}
		}
	}

	public clear() {
		this.index.clear();
	}
}
