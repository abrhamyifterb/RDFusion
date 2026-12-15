/* eslint-disable @typescript-eslint/no-explicit-any */
import { Term, termToId } from 'n3';
import { JsonldParsedGraph, ParsedGraph } from '../../../../data/irdf-parser';
import { SubjectIndex } from './subject-index.js';
import { RDF_FIRST, RDF_NIL, RDF_REST, RDF_TYPE } from '../../../../data/rdf/rdf-vocabulary';

const RDF = {
  type: RDF_TYPE,
  first: RDF_FIRST,
  rest: RDF_REST,
  nil: RDF_NIL,
};

function findCycleAffectedBlankNodes(quads: any[]): Set<string> {
  const adjacency = new Map<string, string[]>();
  const indegree = new Map<string, number>();

  for (const q of quads) {
    if (q.subject.termType !== 'BlankNode' || q.object.termType !== 'BlankNode') {continue;}
    const subject = q.subject.value;
    const object = q.object.value;
    const targets = adjacency.get(subject);
    if (targets) {targets.push(object);}
    else {adjacency.set(subject, [object]);}
    if (!indegree.has(subject)) {indegree.set(subject, 0);}
    indegree.set(object, (indegree.get(object) ?? 0) + 1);
  }

  const queue = Array.from(indegree)
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id);
  const removed = new Set<string>();

  while (queue.length > 0) {
    const id = queue.pop()!;
    if (removed.has(id)) {continue;}
    removed.add(id);
    for (const next of adjacency.get(id) ?? []) {
      const nextDegree = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, nextDegree);
      if (nextDegree === 0) {queue.push(next);}
    }
  }

  return new Set(Array.from(indegree.keys()).filter(id => !removed.has(id)));
}

export class GroupFormatter {
  private subjIndex = new SubjectIndex();

  public group(
    graph: ParsedGraph | JsonldParsedGraph,
    commentsBeforeSubject: ReadonlyMap<string, readonly string[]> = new Map(),
  ): string {
    const quads = graph.quads;
    this.subjIndex.rebuild(quads);

    const prefixes: Record<string,string> = {};
    if ('prefixes' in graph && graph.prefixes) {
      Object.assign(prefixes, graph.prefixes);
    }
    if ('contextMap' in graph && graph.contextMap) {
      for (const [key, uri] of graph.contextMap.entries()) {
        prefixes[key] = uri;
      }
    }

    const out: string[] = [];

    Object.entries(prefixes)
      .sort(([a],[b]) => a.localeCompare(b))
      .forEach(([pfx,uri]) => out.push(`@prefix ${pfx}: <${uri}> .`));
    out.push('');

    const firstBySubject = new Map<string, any>();
    const restBySubject = new Map<string, any>();
    const blankSubjects = new Map<string, Term>();
    for (const q of quads) {
      if (q.subject.termType !== 'BlankNode') {continue;}
      blankSubjects.set(q.subject.value, q.subject);
      if (q.predicate.value === RDF.first && !firstBySubject.has(q.subject.value)) {
        firstBySubject.set(q.subject.value, q);
      }
      if (q.predicate.value === RDF.rest && !restBySubject.has(q.subject.value)) {
        restBySubject.set(q.subject.value, q);
      }
    }
    const allListHeads = new Set(firstBySubject.keys());

    const cycleAffectedBlankNodes = findCycleAffectedBlankNodes(quads);
    const listPredecessors = new Map<string, string[]>();
    for (const head of allListHeads) {
      if (cycleAffectedBlankNodes.has(head)) {continue;}
      const rest = restBySubject.get(head);
      if (!rest) {continue;}
      if (rest.object.value === RDF.nil) {continue;}
      if (rest.object.termType !== 'BlankNode') {continue;}
      const predecessors = listPredecessors.get(rest.object.value);
      if (predecessors) {predecessors.push(head);}
      else {listPredecessors.set(rest.object.value, [head]);}
    }

    const blankNodeIncomingCounts = new Map<string, number>();
    for (const q of quads) {
      if (q.object.termType !== 'BlankNode') {continue;}
      const id = (q.object as Term).value;
      blankNodeIncomingCounts.set(id, (blankNodeIncomingCounts.get(id) ?? 0) + 1);
    }
    const objBnodes = new Set(blankNodeIncomingCounts.keys());
    const structurallyPlainListNodes = new Set<string>();
    for (const id of allListHeads) {
      const subject = blankSubjects.get(id);
      if (!subject) {continue;}
      const triples = this.subjIndex.getBySubject(subject, graph);
      const firstCount = triples.filter(q => q.predicate.value === RDF.first).length;
      const restCount = triples.filter(q => q.predicate.value === RDF.rest).length;
      if (
        firstCount === 1
        && restCount === 1
        && triples.length === 2
      ) {
        structurallyPlainListNodes.add(id);
      }
    }

    const inlineLists = new Set<string>();
    const inlineListQueue: string[] = [];
    for (const id of structurallyPlainListNodes) {
      if (
        objBnodes.has(id)
        && blankNodeIncomingCounts.get(id) === 1
        && restBySubject.get(id)?.object.value === RDF.nil
      ) {
        inlineLists.add(id);
        inlineListQueue.push(id);
      }
    }
    while (inlineListQueue.length > 0) {
      const inlineTail = inlineListQueue.pop()!;
      for (const predecessor of listPredecessors.get(inlineTail) ?? []) {
        if (
          inlineLists.has(predecessor)
          || !structurallyPlainListNodes.has(predecessor)
          || blankNodeIncomingCounts.get(predecessor) !== 1
        ) {continue;}
        inlineLists.add(predecessor);
        inlineListQueue.push(predecessor);
      }
    }

    const listItemsCache = new Map<string, Term[]>();
    const getListItems = (head: string): Term[] => {
      const cached = listItemsCache.get(head);
      if (cached) {return cached;}
      const items: Term[] = [];
      let current = head;
      while (current !== RDF.nil) {
        const first = firstBySubject.get(current)!;
        const rest = restBySubject.get(current)!;
        items.push(first.object as Term);
        current = rest.object.value;
      }
      listItemsCache.set(head, items);
      return items;
    };

    const propListIds = new Set<string>(
      quads
        .filter(q => q.object.termType==='BlankNode')
        .map(q => (q.object as Term).value)
        .filter(id =>
          !cycleAffectedBlankNodes.has(id)
          && blankNodeIncomingCounts.get(id) === 1
          && blankSubjects.has(id)
        )
    );

    const abbr = (uri: string) => {
      for (const [p,b] of Object.entries(prefixes)) {
        if (uri.startsWith(b)) {
          const local = uri.slice(b.length);
          // eslint-disable-next-line no-useless-escape
          if(/^[A-Za-z_][A-Za-z0-9._\-]*$/.test(local))
          {
            return `${p}:${local}`;
          }
        }
      }
      return `<${uri}>`;
    };

    const render = (t: Term): string => {
      if (t.termType==='NamedNode') {return abbr(t.value);}

      if (t.termType==='BlankNode') {
        const id = t.value;

        if (inlineLists.has(id)) {
          const items = getListItems(id);
          return `( ${items.map(render).join(' ')} )`;
        }

        if (propListIds.has(id)) {
          const subject = blankSubjects.get(id);
          if (!subject) {return `_:${id}`;}
          const bnQuads = this.subjIndex.getBySubject(subject, graph);
          const inner   = bnQuads.map(pq => {
            const pk = pq.predicate.value===RDF.type
              ? 'a'
              : abbr(pq.predicate.value);
            return `${pk} ${render(pq.object as Term)}`;
          }).join(' ; ');
          return `[ ${inner} ]`;
        }

        return `_:${id}`;
      }

      let lit = JSON.stringify(t.value);
      const litLang = (t as any).language;
      const litDatatype = (t as any).datatype.value;

      if (litLang) {
        lit += `@${(t as any).language}`;
        return lit;
      }

      if (litDatatype === `${prefixes['xsd']}string` || litDatatype === '') {
        return lit;
      }

      return `${lit}^^${abbr(litDatatype)}`;
    };

    const subjectTerms = new Map<string, Term>();
    for (const q of quads) {
      subjectTerms.set(termToId(q.subject), q.subject);
    }
    const subjects = Array.from(subjectTerms.values())
      .filter(subject => subject.termType !== 'BlankNode' || (
        !inlineLists.has(subject.value) &&
        !propListIds.has(subject.value)
      ));

    for (const subject of subjects) {
      const triples = this.subjIndex.getBySubject(subject, graph);
      if (!triples.length) {continue;}

      out.push(...(commentsBeforeSubject.get(termToId(subject)) ?? []));

      const subjText = render(triples[0].subject);
      let block = `${subjText} `;

      const byPred = new Map<string,Term[]>();
      for (const q of triples) {
        const key = q.predicate.value===RDF.type ? 'a' : q.predicate.value;
        byPred.set(key,(byPred.get(key)||[]).concat(q.object as Term));
      }

      const entries = Array.from(byPred.entries());
      entries.forEach(([pk,objs],i) => {
        const pred = pk==='a' ? 'a' : abbr(pk);

        const seen = new Set<string>();
        const unique = objs.filter(o => {
          const identity = termToId(o);
          if (seen.has(identity)) {return false;}
          seen.add(identity);
          return true;
        });

        const txts = unique.map(render).join(', ');
        const sep  = i===entries.length-1 ? '.' : ';';
        block += `${pred} ${txts} ${sep}\n  `;
      });

      out.push(block.trim(), '');
    }

    return out.join('\n').trim() + '\n';
  }
}
