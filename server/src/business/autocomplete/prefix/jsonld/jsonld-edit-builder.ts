/* eslint-disable @typescript-eslint/no-explicit-any */
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Node, parse } from 'jsonc-parser';
import { Range, TextEdit } from 'vscode-languageserver/node';
import { IriExpectationIndex } from './iri-expectation-index';

export class JsonLdEditBuilder {
  constructor(
    private doc: TextDocument,
    private text: string,
    private ast: Node
  ) {}

  ensurePrefixMapping(prefix: string, ns: string, currentContext: Map<string, string>, edits: TextEdit[]) {
    const ctxValueNode = this.contextValueNode();

    if (ctxValueNode) {
      const current = parse(
        this.text.slice(ctxValueNode.offset, ctxValueNode.offset + ctxValueNode.length),
        [],
        { allowTrailingComma: true, disallowComments: false },
      );
      let updated: any;
      if (Array.isArray(current)) {
        updated = [...current, { [prefix]: ns }];
      } else if (current && typeof current === 'object') {
        updated = { ...current, [prefix]: ns };
      } else if (current === undefined) {
        const fallback = Object.fromEntries(currentContext.entries());
        updated = { ...fallback, [prefix]: ns };
      } else {
        updated = [current, { [prefix]: ns }];
      }
      edits.push(
        TextEdit.replace(
          Range.create(
            this.doc.positionAt(ctxValueNode.offset),
            this.doc.positionAt(ctxValueNode.offset + ctxValueNode.length)
          ),
          JSON.stringify(updated, null, 2)
        )
      );
    } else if (this.ast.type === 'object') {
      const insertPos = this.doc.positionAt(this.ast.offset + 1);
      const lineStart = this.text.lastIndexOf('\n', this.ast.offset) + 1;
      const indent = (this.text.slice(lineStart, this.ast.offset).match(/^\s*/) || [''])[0];
      edits.push(TextEdit.insert(insertPos, `\n${indent}"@context": ${JSON.stringify({ [prefix]: ns }, null, 2)},`));
    } else if (this.ast.type === 'array') {
      let arr: any; try { arr = JSON.parse(this.text); } catch { arr = []; }
      const wrap = { '@context': { [prefix]: ns }, '@graph': arr };
      edits.push(TextEdit.replace(
        Range.create({ line: 0, character: 0 }, this.doc.positionAt(this.text.length)),
        JSON.stringify(wrap, null, 2)
      ));
    }
  }

  renameContextPrefixDefinition(oldPrefix: string, newPrefix: string, edits: TextEdit[]): void {
    const context = this.contextValueNode();
    if (!context) {return;}
    const contextObjects = context.type === 'array'
      ? (context.children ?? []).filter(child => child.type === 'object')
      : context.type === 'object'
        ? [context]
        : [];
    for (const object of contextObjects) {
      for (const property of object.children ?? []) {
        if (property.type !== 'property' || property.children?.[0]?.type !== 'string') {continue;}
        const key = property.children[0];
        let value: string;
        try {value = JSON.parse(this.text.slice(key.offset, key.offset + key.length));}
        catch {continue;}
        if (value !== oldPrefix) {continue;}
        edits.push(TextEdit.replace(
          Range.create(this.doc.positionAt(key.offset), this.doc.positionAt(key.offset + key.length)),
          JSON.stringify(newPrefix),
        ));
      }
    }
  }

  replaceNamespaceInEligiblePositions(ns: string, prefix: string, index: IriExpectationIndex, edits: TextEdit[]) {

    this.forEachProperty((keyNode, keyStr) => {
      if (!keyStr || !index.keyIsIriExpected(keyNode)) {return;}
      if (!keyStr.startsWith(ns)) {return;}
      const from = keyNode.offset + 1;
      const to = from + ns.length;
      edits.push(TextEdit.replace(
        Range.create(this.doc.positionAt(from), this.doc.positionAt(to)),
        `${prefix}:`
      ));
    });

    this.forEachString((strNode, value) => {
      if (!index.isIriValueStringNode(strNode)) {return;}
      if (!value.startsWith(ns)) {return;}
      const from = strNode.offset + 1;
      const to = from + ns.length;
      edits.push(TextEdit.replace(
        Range.create(this.doc.positionAt(from), this.doc.positionAt(to)),
        `${prefix}:`
      ));
    });
  }

  renameCompactPrefixEverywhere(oldPref: string, newPref: string, index: IriExpectationIndex, edits: TextEdit[]) {
    const oldPrefixColon = `${oldPref}:`;

    this.forEachProperty((keyNode, keyStr) => {
      if (!keyStr || !index.keyIsIriExpected(keyNode)) {return;}
      if (!keyStr.startsWith(oldPrefixColon)) {return;}
      const from = keyNode.offset + 1;
      const to = from + oldPrefixColon.length;
      edits.push(TextEdit.replace(
        Range.create(this.doc.positionAt(from), this.doc.positionAt(to)),
        `${newPref}:`
      ));
    });

    this.forEachString((strNode, value) => {
      if (!index.isIriValueStringNode(strNode)) {return;}
      if (!value.startsWith(oldPrefixColon)) {return;}
      const from = strNode.offset + 1;
      const to = from + oldPrefixColon.length;
      edits.push(TextEdit.replace(
        Range.create(this.doc.positionAt(from), this.doc.positionAt(to)),
        `${newPref}:`
      ));
    });
  }

  private forEachProperty(cb: (keyNode: Node, keyStr: string | null) => void) {
    const visit = (n: Node) => {
      if (n.type === 'object') {
        for (const p of n.children ?? []) {
          if (p.type !== 'property' || p.children?.length !== 2) {continue;}
          const keyNode = p.children[0];
          let keyStr: string | null = null;
          try { 
            keyStr = JSON.parse(this.text.slice(keyNode.offset, keyNode.offset + keyNode.length)); 
          } catch { /**/ }
          cb(keyNode, keyStr);
          visit(p.children[1]);
        }
      } else if (n.type === 'array') {
        for (const c of n.children ?? []) {visit(c);}
      }
    };
    visit(this.ast);
  }

  private contextValueNode(): Node | undefined {
    if (this.ast.type !== 'object') {return undefined;}
    for (const property of this.ast.children ?? []) {
      if (property.type !== 'property' || property.children?.length !== 2) {continue;}
      const key = property.children[0];
      if (key.type !== 'string') {continue;}
      try {
        if (JSON.parse(this.text.slice(key.offset, key.offset + key.length)) === '@context') {
          return property.children[1];
        }
      } catch {/**/}
    }
    return undefined;
  }

  private forEachString(cb: (strNode: Node, value: string) => void) {
    const visit = (n: Node) => {
      if (n.type === 'string') {
        try { 
          cb(n, JSON.parse(this.text.slice(n.offset, n.offset + n.length))); 
        } catch {
          //
        }
      }
      n.children?.forEach(visit);
    };
    visit(this.ast);
  }
}
