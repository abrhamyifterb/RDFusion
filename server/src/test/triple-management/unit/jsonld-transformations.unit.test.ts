import { describe, expect, it, vi } from 'vitest';
import type { Connection, TextDocuments } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';

import type { PrefixRegistry } from '../../../business/autocomplete/prefix/prefix-registry';
import { JsonLdDifferentModesCommand } from '../../../business/triple-management/formatting/jsonld/jsonld-formatting-command';
import { JsonldFrameCommand } from '../../../business/triple-management/formatting/jsonld/jsonld-frame-command';
import {
	assertJsonLdTransformationSafe,
	countJsonComments,
} from '../../../business/triple-management/formatting/jsonld/jsonld-transformation-verifier';
import type { DataManager } from '../../../data/data-manager';
import { JsonLdParser } from '../../../data/jsonld/jsonld-parser';
import { getSharedDocumentLoader } from '../../../data/jsonld/auto-document-loader';

const source = JSON.stringify({
	'@context': {
		ex: 'http://example.com/',
		name: 'ex:name',
		friend: { '@id': 'ex:friend', '@type': '@id' },
		tag: 'ex:tag',
	},
	'@graph': [
		{
			'@id': 'ex:alice',
			name: { '@value': 'Alice', '@language': 'en' },
			friend: '_:shared',
			tag: ['one', 'two'],
		},
		{ '@id': '_:shared', name: 'Shared node' },
	],
}, null, 2);

function connection(applyEdit = vi.fn(), showWarningMessage = vi.fn()): Connection {
	return {
		console: { error: vi.fn(), log: vi.fn(), info: vi.fn(), warn: vi.fn() },
		window: { showWarningMessage },
		workspace: { applyEdit },
	} as unknown as Connection;
}

describe('JSON-LD transformation semantics', () => {
	it.each(['expand', 'flatten', 'compact'])('preserves RDF data in %s mode', async mode => {
		const uri = `file:///transform-${mode}.jsonld`;
		const document = TextDocument.create(uri, 'jsonld', 1, source);
		const parsed = await new JsonLdParser().parse(source);
		expect(parsed.diagnostics.filter(item => item.severity === 1)).toHaveLength(0);
		const applyEdit = vi.fn().mockResolvedValue({ applied: true });
		const commandConnection = connection(applyEdit);
		const documents = { get: () => document } as unknown as TextDocuments<TextDocument>;
		const dataManager = {
			getSnapshot: () => ({ version: document.version, parsedGraph: parsed }),
		} as unknown as DataManager;
		const registry = { getAll: () => [] } as unknown as PrefixRegistry;

		await new JsonLdDifferentModesCommand(dataManager, commandConnection, documents, registry).execute({ uri, mode });

		expect(applyEdit).toHaveBeenCalledOnce();
		const edit = applyEdit.mock.calls[0][0] as { changes: Record<string, { newText: string }[]> };
		const output = JSON.parse(edit.changes[uri][0].newText);
		await expect(assertJsonLdTransformationSafe(
			JSON.parse(source),
			output,
			commandConnection,
			getSharedDocumentLoader(),
		)).resolves.toBeUndefined();
	});

	it('detects JSON comments without treating comment-like strings as comments', () => {
		expect(countJsonComments('{\n// one\n"url":"http://example.com/*text*/", /* two */ "value":1\n}')).toBe(2);
	});

	it('requires confirmation before removing JSONC comments', async () => {
		const commented = '{\n// keep this\n"@context":{"ex":"http://example.com/"},\n"@id":"ex:item"\n}';
		const uri = 'file:///comments.jsonld';
		const document = TextDocument.create(uri, 'jsonld', 1, commented);
		const parsed = await new JsonLdParser().parse(commented);
		const applyEdit = vi.fn();
		const showWarningMessage = vi.fn().mockResolvedValue({ title: 'Cancel' });
		const documents = { get: () => document } as unknown as TextDocuments<TextDocument>;
		const dataManager = {
			getSnapshot: () => ({ version: document.version, parsedGraph: parsed }),
		} as unknown as DataManager;

		await new JsonLdDifferentModesCommand(
			dataManager,
			connection(applyEdit, showWarningMessage),
			documents,
			{ getAll: () => [] } as unknown as PrefixRegistry,
		).execute({ uri, mode: 'expand' });

		expect(showWarningMessage).toHaveBeenCalledOnce();
		expect(applyEdit).not.toHaveBeenCalled();
	});

	it('rejects generated JSON-LD that changes RDF data', async () => {
		await expect(assertJsonLdTransformationSafe(
			JSON.parse(source),
			{ '@id': 'http://example.com/changed' },
			connection(),
			getSharedDocumentLoader(),
		)).rejects.toThrow('generated output changes the RDF data');
	});

	it('produces valid, equivalent JSON-LD for a non-selective frame', async () => {
		const uri = 'file:///frame.jsonld';
		const document = TextDocument.create(uri, 'jsonld', 1, source);
		const parsed = await new JsonLdParser().parse(source);
		const applyEdit = vi.fn().mockResolvedValue({ applied: true });
		const commandConnection = connection(applyEdit);
		const documents = { get: () => document } as unknown as TextDocuments<TextDocument>;
		const dataManager = {
			getSnapshot: () => ({ version: document.version, parsedGraph: parsed }),
		} as unknown as DataManager;

		await new JsonldFrameCommand(dataManager, commandConnection, documents).execute({
			uri,
			data: '{}',
		});

		expect(applyEdit).toHaveBeenCalledOnce();
		const edit = applyEdit.mock.calls[0][0] as { changes: Record<string, { newText: string }[]> };
		await expect(assertJsonLdTransformationSafe(
			JSON.parse(source),
			JSON.parse(edit.changes[uri][0].newText),
			commandConnection,
			getSharedDocumentLoader(),
		)).resolves.toBeUndefined();
	});
});
