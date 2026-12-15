import { describe, expect, it, vi } from 'vitest';
import type { Connection } from 'vscode-languageserver';

import { Cache } from '../../../data/cache/lru-cache';
import { DataManager } from '../../../data/data-manager';
import MillianRDFParser from '../../../data/turtle/ttl-parser';
import { MergeGroupService } from '../../../business/triple-management/merge-files/merge-group';
import { MergeGroupCommand } from '../../../business/triple-management/merge-files/merge-and-group-command';

function connection(): Connection {
	return { console: { error: vi.fn(), log: vi.fn(), info: vi.fn(), warn: vi.fn() } } as unknown as Connection;
}

describe('MergeGroupService RDF semantics', () => {
	it('keeps blank-node scopes independent across source documents', async () => {
		const service = new MergeGroupService(new DataManager(new Cache(10), connection()));
		const output = await service.mergeAndGroup({ files: [
			{
				uri: 'file:///first.ttl',
				version: 1,
				text: '@prefix ex: <http://example.com/> .\nex:first ex:p _:same .\n_:same ex:value "first" .',
			},
			{
				uri: 'file:///second.ttl',
				version: 1,
				text: '@prefix ex: <http://example.com/> .\nex:second ex:p _:same .\n_:same ex:value "second" .',
			},
		] });

		const parsed = await new MillianRDFParser().parse(output);
		expect(parsed.errors).toHaveLength(0);
		const rootObjects = parsed.quads
			.filter(item => item.subject.termType === 'NamedNode' && item.predicate.value.endsWith('/p'))
			.map(item => item.object.value);
		expect(rootObjects).toHaveLength(2);
		expect(new Set(rootObjects).size).toBe(2);
		const objectByRoot = new Map(parsed.quads
			.filter(item => item.subject.termType === 'NamedNode' && item.predicate.value.endsWith('/p'))
			.map(item => [item.subject.value, item.object.value]));
		const valueByBlank = new Map(parsed.quads
			.filter(item => item.subject.termType === 'BlankNode' && item.predicate.value.endsWith('/value'))
			.map(item => [item.subject.value, item.object.value]));
		expect(valueByBlank.get(objectByRoot.get('http://example.com/first')!)).toBe('first');
		expect(valueByBlank.get(objectByRoot.get('http://example.com/second')!)).toBe('second');
	});

	it('retains namespace IRIs that do not end in a slash or hash', async () => {
		const service = new MergeGroupService(new DataManager(new Cache(10), connection()));
		const output = await service.mergeAndGroup({ files: [{
			uri: 'file:///urn.ttl',
			version: 1,
			text: '@prefix ex: <urn:example:> .\nex:subject ex:predicate ex:object .',
		}] });

		expect(output).toContain('@prefix ex: <urn:example:> .');
		const parsed = await new MillianRDFParser().parse(output);
		expect(parsed.quads[0]?.subject.value).toBe('urn:example:subject');
	});

	it('rejects named graphs instead of silently dropping graph identity', async () => {
		const service = new MergeGroupService(new DataManager(new Cache(10), connection()));

		await expect(service.mergeAndGroup({ files: [{
			uri: 'file:///named-graph.jsonld',
			version: 1,
			text: JSON.stringify({
				'@context': { ex: 'http://example.com/' },
				'@id': 'ex:graph',
				'@graph': [{ '@id': 'ex:subject', 'ex:predicate': { '@id': 'ex:object' } }],
			}),
		}] })).rejects.toThrow('named graphs');
	});

	it('rejects source files with parse errors', async () => {
		const service = new MergeGroupService(new DataManager(new Cache(10), connection()));

		await expect(service.mergeAndGroup({ files: [{
			uri: 'file:///invalid.ttl',
			version: 1,
			text: '@prefix ex: <http://example.com/> .\nex:s ex:p',
		}] })).rejects.toThrow('parse errors');
	});

	it('requires confirmation before dropping source comments', async () => {
		const showWarningMessage = vi.fn().mockResolvedValue({ title: 'Cancel' });
		const commandConnection = {
			console: { error: vi.fn(), log: vi.fn(), info: vi.fn(), warn: vi.fn() },
			window: { showWarningMessage, showErrorMessage: vi.fn() },
		} as unknown as Connection;
		const command = new MergeGroupCommand(new DataManager(new Cache(10), commandConnection), commandConnection);
		const result = await command.execute({ files: [{
			uri: 'file:///commented.ttl',
			version: 1,
			text: '# keep me\n@prefix ex: <http://example.com/> .\nex:s ex:p ex:o .',
		}] });

		expect(showWarningMessage).toHaveBeenCalledOnce();
		expect(result).toBe('');
	});
});
