import { describe, expect, it, vi } from 'vitest';
import type { Connection, TextDocuments } from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';

import { assertTurtleTransformationSafe } from '../../../business/triple-management/formatting/turtle/turtle-transformation-verifier';
import { UnicodeEscapesCommand } from '../../../business/triple-management/unicode-escape/unicode-escapes-command';
import { UnicodeEscapesTransformer } from '../../../business/triple-management/unicode-escape/unicode-escapes-transformer';

function connection(overrides: Partial<Connection> = {}): Connection {
	return {
		console: { error: vi.fn(), log: vi.fn(), info: vi.fn(), warn: vi.fn() },
		...overrides,
	} as unknown as Connection;
}

describe('Unicode escape transformations', () => {
	it.each(['encode', 'decode'])('preserves RDF semantics in %s mode', async mode => {
		const source = [
			'@prefix ex: <http://example.com/> .',
			'# comment café \\u263A must remain unchanged',
			'_:nœud ex:label "blank node label stays legal" .',
			'<http://example.com/café/🙂> ex:value "café 🙂 line\\nquote \\"" ;',
			'  ex:single \'apostrophe \\u263A\' ;',
			'  ex:long """multiline café',
			'content""" .',
		].join('\n');
		const output = new UnicodeEscapesTransformer().transform(source, mode);

		await expect(assertTurtleTransformationSafe(
			source,
			output,
			'file:///unicode-test.ttl',
			connection(),
		)).resolves.toBeUndefined();
		expect(output).toContain('# comment café \\u263A must remain unchanged');
		expect(output).toContain('_:nœud');
	});

	it('does not edit when transformed output changes RDF data', async () => {
		const source = '@prefix ex: <http://example.com/> .\nex:s ex:p ex:o .';
		const uri = 'file:///unicode-command.ttl';
		const document = TextDocument.create(uri, 'turtle', 1, source);
		const applyEdit = vi.fn();
		const showWarningMessage = vi.fn();
		const commandConnection = connection({
			window: { showWarningMessage } as unknown as Connection['window'],
			workspace: { applyEdit } as unknown as Connection['workspace'],
		});
		const documents = { get: () => document } as unknown as TextDocuments<TextDocument>;
		const transformSpy = vi.spyOn(UnicodeEscapesTransformer.prototype, 'transform').mockReturnValue(
			'@prefix ex: <http://example.com/> .\nex:s ex:p ex:changed .',
		);

		try {
			await new UnicodeEscapesCommand(commandConnection, documents).execute({ uri, mode: 'encode' });
		} finally {
			transformSpy.mockRestore();
		}

		expect(applyEdit).not.toHaveBeenCalled();
		expect(showWarningMessage).toHaveBeenCalledWith(
			expect.stringContaining('generated output changes the RDF data'),
		);
	});
});
