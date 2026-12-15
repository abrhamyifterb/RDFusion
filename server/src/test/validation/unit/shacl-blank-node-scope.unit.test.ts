/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import type { Connection } from 'vscode-languageserver/node';

import { ShaclValidator } from '../../../business/validation/shacl-validator';
import { Cache } from '../../../data/cache/lru-cache';
import { DataManager } from '../../../data/data-manager';
import { ShapeManager } from '../../../data/shacl/shape-manager';

function connection(): Connection {
	return {
		console: { error: vi.fn(), log: vi.fn(), info: vi.fn(), warn: vi.fn() } as any,
	} as unknown as Connection;
}

const prefixes = [
	'@prefix sh: <http://www.w3.org/ns/shacl#> .',
	'@prefix ex: <http://example.com/> .',
];

describe('SHACL blank-node document scope', () => {
	it('does not merge equal property-shape labels from different files', async () => {
		const conn = connection();
		const dataManager = new DataManager(new Cache(10), conn);
		const shapeManager = new ShapeManager(conn);
		const nameShapes = await dataManager.parseDocument('file:///name-shapes.ttl', [
			...prefixes,
			'ex:NameShape a sh:NodeShape ; sh:targetClass ex:Person ; sh:property _:same .',
			'_:same sh:path ex:name ; sh:minCount 1 ; sh:message "name required" .',
		].join('\n'), 1);
		const emailShapes = await dataManager.parseDocument('file:///email-shapes.ttl', [
			...prefixes,
			'ex:EmailShape a sh:NodeShape ; sh:targetClass ex:Person ; sh:property _:same .',
			'_:same sh:path ex:email ; sh:minCount 1 ; sh:message "email required" .',
		].join('\n'), 1);
		shapeManager.updateShapeIndex('file:///name-shapes.ttl', nameShapes);
		shapeManager.updateShapeIndex('file:///email-shapes.ttl', emailShapes);

		const data = await dataManager.parseDocument('file:///data.ttl', [
			...prefixes,
			'ex:alice a ex:Person ; ex:name "Alice" .',
		].join('\n'), 1);
		const diagnostics = await new ShaclValidator(shapeManager).validate(data);

		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0].message).toContain('email required');
	});

	it('preserves blank-node identity when shapes and target data share one RDF document', async () => {
		const conn = connection();
		const dataManager = new DataManager(new Cache(10), conn);
		const shapeManager = new ShapeManager(conn);
		const uri = 'file:///embedded-shapes-and-data.ttl';
		const parsed = await dataManager.parseDocument(uri, [
			...prefixes,
			'_:person a ex:Person ; ex:name "Alice" .',
			'ex:EmbeddedShape a sh:NodeShape ; sh:targetNode _:person ; sh:property [',
			'  sh:path ex:email ; sh:minCount 1 ; sh:message "embedded email required"',
			'] .',
		].join('\n'), 1);
		shapeManager.updateShapeIndex(uri, parsed);

		const diagnostics = await new ShaclValidator(shapeManager).validate(parsed);

		expect(diagnostics).toHaveLength(1);
		expect(diagnostics[0].message).toContain('embedded email required');
	});
});
