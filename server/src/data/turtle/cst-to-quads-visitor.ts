/* eslint-disable @typescript-eslint/no-explicit-any */
import { Quad, DataFactory } from 'n3';
import { RDF_FIRST, RDF_NIL, RDF_REST, RDF_TYPE, XSD_NS } from '../rdf/rdf-vocabulary';
const { namedNode, blankNode, literal, quad, defaultGraph } = DataFactory;

function normalizeDatatype(dt: string): string {
  const xsdNs = XSD_NS;
  if (dt.toLowerCase().startsWith(xsdNs.toLowerCase())) {
    return xsdNs + dt.slice(xsdNs.length);
  }
  return dt;
}

const TURTLE_CHARACTER_ESCAPES: Record<string, string> = {
  t: '\t',
  b: '\b',
  n: '\n',
  r: '\r',
  f: '\f',
  '"': '"',
  "'": "'",
  '\\': '\\',
};

function decodeTurtleString(value: string): string {
  return value.replace(
    /\\(?:u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|([tbnrf"'\\]))/g,
    (_match, shortUnicode: string | undefined, longUnicode: string | undefined, escaped: string | undefined) => {
      const unicode = shortUnicode ?? longUnicode;
      if (unicode) {return String.fromCodePoint(Number.parseInt(unicode, 16));}
      return escaped ? TURTLE_CHARACTER_ESCAPES[escaped] : _match;
    },
  );
}

interface Position {
  startLine?: number;
  startColumn?: number;
  endLine?: number;
  endColumn?: number;
}

export class TurtleCstToQuadsVisitor {
  namespaces: Record<string, string>;
  tokens: any[];
  quads: Quad[];
  blankNodeCounter: bigint;
  reservedBlankNodeLabels: Set<string>;
  base: string | null;

  constructor(namespaces: Record<string, string> = {}) {
    this.namespaces = namespaces;
    this.tokens = [];
    this.quads = [];
    this.blankNodeCounter = 0n;
    this.reservedBlankNodeLabels = new Set();
    this.base = null;
  }

  private newBlankNodeLabel(): string {
    let label: string;
    do {
      label = `b_${this.blankNodeCounter++}`;
    } while (this.reservedBlankNodeLabels.has(label));
    this.reservedBlankNodeLabels.add(label);
    return label;
  }

  private getTokenPosition(token: any): Position {
    return {
      startLine: token.startLine,
      startColumn: token.startColumn,
      endLine: token.endLine,
      endColumn: token.endColumn,
    };
  }

  extractTokens(cst: any): any[] {
    const tokens: any[] = [];
    if (cst?.image && cst?.startOffset !== undefined && cst?.tokenType) {
      tokens.push({
        image: cst.image,
        type: cst.tokenType.tokenName,
        startOffset: cst.startOffset,
        endOffset: cst.endOffset,
        startLine: cst.startLine,
        endLine: cst.endLine,
        startColumn: cst.startColumn,
        endColumn: cst.endColumn,
      });
    }
    if (cst?.children) {
      Object.values(cst.children).forEach((childArr: any) => {
        if (Array.isArray(childArr)) {
          childArr.forEach(child => tokens.push(...this.extractTokens(child)));
        }
      });
    }
    return tokens;
  }

  public visitTurtleDoc(cst: any): Quad[] {
    this.tokens = this.extractTokens(cst);
    this.reservedBlankNodeLabels = new Set(
      this.tokens
        .filter(token => token.type === 'BLANK_NODE_LABEL' && token.image.startsWith('_:'))
        .map(token => token.image.slice(2)),
    );
    for (const label of this.reservedBlankNodeLabels) {
      const generatedLabel = /^b_(\d+)$/.exec(label);
      if (!generatedLabel) {continue;}
      const suffix = BigInt(generatedLabel[1]);
      if (suffix >= this.blankNodeCounter) {this.blankNodeCounter = suffix + 1n;}
    }
    if (cst.children?.statement) {
      cst.children.statement.forEach((stmt: any) => this.visitStatement(stmt));
    }
    return this.quads;
  }

  private visitStatement(statement: any): void {
    if (statement.children.directive) {
      this.visitDirective(statement.children.directive[0]);
    } else if (statement.children.triples) {
      statement.children.triples.forEach((triple: any) => {
        if (!triple.children.subject) {
          if (triple.children.blankNodePropertyList) {
            triple.children.subject = triple.children.blankNodePropertyList;
            delete triple.children.blankNodePropertyList;
          } 
          else if (triple.children.collection) {
            triple.children.subject = triple.children.collection;
            delete triple.children.collection;
          }
        }
        this.visitTriple(triple);
      });
    }
  }
  
  private visitDirective(directive: any): void {
    if (directive.children.prefixID) {this.visitPrefixID(directive.children.prefixID[0]);}
    if (directive.children.base) {this.visitBase(directive.children.base[0]);}
  }

  private visitBase(baseNode: any): void {
    const iriToken = baseNode.children.IRIREF[0];
    const iri = iriToken.image.slice(1, -1).trim().replace(/>$/, '');
    this.base = iri;
  }

  private visitPrefixID(prefixID: any): void {
    const pnameNs = prefixID.children.PNAME_NS[0].image.slice(0, -1);
    let iri = prefixID.children.IRIREF[0].image.slice(1, -1).trim().replace(/>$/, '');
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(iri) && this.base) {
      try { iri = new URL(iri, this.base!).toString(); } catch {/**/}
    }
    this.namespaces[pnameNs] = iri;
  }

  private extractPosition(node: any): Position {
    if (node.startLine !== undefined && node.startColumn !== undefined) {
      return this.getTokenPosition(node);
    }
    if (node.children?.LBRACK) {
      return this.getTokenPosition(node.children.LBRACK[0]);
    }
    if (node.children?.LPAREN) {
      return this.getTokenPosition(node.children.LPAREN[0]);
    }
    if (node.children) {
      for (const key of Object.keys(node.children)) {
        const arr = node.children[key];
        if (Array.isArray(arr)) {
          for (const child of arr) {
            const pos = this.extractPosition(child);
            if (pos.startLine !== undefined) {return pos;}
          }
        }
      }
    }
    return {};
  }

  private visitSubject(node: any): any {
    if (node.children.collection) {
      return this.visitCollection(node.children.collection[0]);
    }
    if (node.name === "collection") {
      return this.visitCollection(node);
    }
    if (node.children.blankNodePropertyList) {
      return this.visitBlankNodePropertyList(node.children.blankNodePropertyList[0]);
    }
    if (node.name === "blankNodePropertyList") {
      return this.visitBlankNodePropertyList(node);
    }
    return this.extractTerm(node);
  }

  private visitTriple(triple: any): void {
    const subjNode = triple.children.subject[0];
    const subject = this.visitSubject(subjNode);
    const pos = this.extractPosition(subjNode);

    triple.children.predicateObjectList.forEach((po: any) => {
      const pairs = this.visitPredicateObjectList(po);
      pairs.forEach(pair => {
        pair.objects.forEach(obj => {
          const q = quad(subject, pair.predicate, obj, defaultGraph());
          (q as any).positionToken = pos;
          this.quads.push(q);
        });
      });
    });
  }

  private visitPredicateObjectList(poList: any): { predicate: any; objects: any[] }[] {
    const result: { predicate: any; objects: any[] }[] = [];
    const verbs = poList.children.verb || [];
    const objLists = poList.children.objectList || [];

    verbs.forEach((verbNode: any, idx: number) => {
      let predicate;
      if (verbNode.children.A) {
        predicate = namedNode(RDF_TYPE);
      } else if (verbNode.children.predicate) {
        predicate = this.extractTerm(verbNode.children.predicate[0]);
      } else {
        throw new Error('Unknown verb type');
      }

      const objects: any[] = [];
      objLists[idx]?.children.object?.forEach((objNode: any) => {
        objects.push(this.extractTerm(objNode));
      });

      result.push({ predicate, objects });
    });
    return result;
  }

  private extractTerm(node: any): any {
    if (node.children.iri) {return this.visitIri(node.children.iri[0]);}
    if (node.children.BlankNode) {return this.visitBlankNode(node.children.BlankNode[0]);}
    if (node.children.literal) {return this.visitLiteral(node.children.literal[0]);}
    if (node.children.collection) {return this.visitCollection(node.children.collection[0]);}
    if (node.children.blankNodePropertyList) {return this.visitBlankNodePropertyList(node.children.blankNodePropertyList[0]);}
    throw new Error('Unknown term type');
  }

  private visitIri(iriNode: any): any {
    if (iriNode.children.IRIREF) {
      let iri = iriNode.children.IRIREF[0].image.slice(1, -1).trim().replace(/>$/, '');
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(iri) && this.base) {
        try { iri = new URL(iri, this.base!).toString(); } catch {/**/}
      }
      return namedNode(iri);
    }

    const pNode = iriNode.children.PrefixedName[0];
    const token = pNode.children.PNAME_LN?.[0] || pNode.children.PNAME_NS?.[0];
    const [prefix, local] = token.image.split(':');
    const ns = this.namespaces[prefix];
    if (!ns) {throw new Error(`Undefined prefix: ${prefix}`);}
    return namedNode(ns + local);
  }

  private visitBlankNode(node: any): any {
    if (node.children.ANON) {
      return blankNode(this.newBlankNodeLabel());
    }
    
    const token = node.children.BLANK_NODE_LABEL?.[0] || node.children.ANON?.[0];
    const label = token.image.startsWith('_:') ? token.image.slice(2) : token.image;
    return blankNode(label);
  }

  private visitLiteral(litNode: any): any {
    if (litNode.children.RDFLiteral) {return this.visitRDFLiteral(litNode.children.RDFLiteral[0]);}
    if (litNode.children.BooleanLiteral?.length) {
      const tok = litNode.children.BooleanLiteral[0];
      const val = tok.children.TRUE ? 'true' : tok.children.FALSE ? 'false' : tok.image;
      return literal(val, namedNode('http://www.w3.org/2001/XMLSchema#boolean'));
    }
    if (litNode.children.NumericLiteral) {
      const numNode = litNode.children.NumericLiteral[0];
      const tok = numNode.children.INTEGER?.[0] || numNode.children.DECIMAL?.[0] || numNode.children.DOUBLE?.[0];
      const val = tok.image;
      const dtype = numNode.children.INTEGER ? 'integer' : numNode.children.DECIMAL ? 'decimal' : 'double';
      return literal(val, namedNode(`http://www.w3.org/2001/XMLSchema#${dtype}`));
    }
    throw new Error('Unrecognized literal');
  }

  private visitRDFLiteral(node: any): any {
    const strNode = node.children.String[0];
    const shortToken = strNode.children.STRING_LITERAL_QUOTE?.[0]
      || strNode.children.STRING_LITERAL_SINGLE_QUOTE?.[0];
    const longToken = strNode.children.STRING_LITERAL_LONG_QUOTE?.[0]
      || strNode.children.STRING_LITERAL_LONG_SINGLE_QUOTE?.[0];
    const token = shortToken ?? longToken;
    if (!token) {throw new Error('Unrecognized string literal');}
    const delimiterLength = longToken ? 3 : 1;
    const text = decodeTurtleString(token.image.slice(delimiterLength, -delimiterLength));

    if (node.children.DoubleCaret) {
      const dtTerm = this.visitIri(node.children.iri[0]);
      const dt = normalizeDatatype(dtTerm.value);
      return dt.endsWith('#string') ? literal(text) : literal(text, namedNode(dt));
    }
    if (node.children.LANGTAG) {
      const tag = node.children.LANGTAG[0].image.slice(1);
      return /^https?:\/\//.test(tag)
        ? literal(text, namedNode(normalizeDatatype(tag)))
        : literal(text, tag);
    }
    return literal(text);
  }

  visitCollection(collectionNode: any): any {
    //console.dir(`Collection => ${JSON.stringify(collectionNode)}`);
  
    const items: any[]     = [];
    const posTokens: any[] = [];
  
    for (const objNode of collectionNode.children.object || []) {
      const posSource =
        objNode.children.iri?.[0]                    
        ?? objNode.children.collection?.[0]           
        ?? objNode.children.blankNodePropertyList?.[0]
        ?? objNode;
  
      posTokens.push(this.extractPosition(posSource));
      items.push(this.extractTerm(objNode));
    }
  
    const rdfFirst = namedNode(RDF_FIRST);
    const rdfRest = namedNode(RDF_REST);
    const rdfNil = namedNode(RDF_NIL);
  
    if (items.length === 0) {return rdfNil as any;}
  
    const head    = blankNode(this.newBlankNodeLabel());
    let current = head;
  
    items.forEach((obj, i) => {
      let q = quad(current, rdfFirst, obj, defaultGraph());
      (q as any).positionToken = posTokens[i];
      this.quads.push(q);
  
      if (i === items.length - 1) {
        q = quad(current, rdfRest, rdfNil, defaultGraph());
      } else {
        const next = blankNode(this.newBlankNodeLabel());
        q = quad(current, rdfRest, next, defaultGraph());
        current = next;
      }
      (q as any).positionToken = posTokens[i];
      this.quads.push(q);
    });
  
    return head;
  }
  
  private visitBlankNodePropertyList(bnpl: any): any {
    const predicateObjectLists = bnpl.children.predicateObjectList;
    const node = blankNode(this.newBlankNodeLabel());

    if (!predicateObjectLists || predicateObjectLists.length === 0) {
      return node;
    }

    predicateObjectLists.forEach((po: any) => {
      const pairs = this.visitPredicateObjectList(po);
      const pos = this.extractPosition(po.children.objectList[0]);
      pairs.forEach(pair => {
        pair.objects.forEach(obj => {
          const q = quad(node, pair.predicate, obj, defaultGraph());
          (q as any).positionToken = pos;
          this.quads.push(q);
        });
      });
    });
    return node;
  }
}
