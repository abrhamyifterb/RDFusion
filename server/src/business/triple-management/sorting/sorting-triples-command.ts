import { Connection, TextEdit, TextDocuments } from 'vscode-languageserver';
import { DataManager } from '../../../data/data-manager';
import { ParsedGraph } from '../../../data/irdf-parser';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { SortFormatter } from './sort-formatter';
import { fullDocumentRange, getParsedGraphForCommand, hasParseDiagnostics } from '../parsed-document-helper.js';
import {
	assertTurtleCommentsPreserved,
	createTurtleCommentPlan,
	restoreTurtleComments,
	TurtleCommentPreservationError,
} from '../formatting/turtle/turtle-comment-preserver.js';
import {
	assertTurtleTransformationSafe,
	TurtleTransformationSafetyError,
} from '../formatting/turtle/turtle-transformation-verifier.js';

export class SortTriplesCommand {
	constructor(
		private dataManager:    DataManager,
		private connection:     Connection,
		private documents:      TextDocuments<TextDocument>
	) {}

	public async execute(args: { uri: string, mode: string, direction: string }): Promise<void> {
		try {
			const uri    = args.uri;
			const doc = this.documents.get(uri);
			if (!doc) {return;}
			const parsed = await getParsedGraphForCommand(this.dataManager, this.documents, uri) as ParsedGraph | undefined;
			if (!parsed) {
				this.connection.console.error(`[Sort Triples] Could not sort because no parsed RDF data is available for ${uri}`);
				return;
			}

			if (hasParseDiagnostics(parsed)) {
				this.connection.console.error(`[Sort Triples] Could not sort because the RDF document has parse errors: ${uri}`);
				return;
			}

			const commentCount = parsed.comments?.length ?? 0;
			if (commentCount > 0) {
				const proceedTitle = 'Sort and preserve comments';
				const choice = await this.connection.window.showWarningMessage(
					`This document contains ${commentCount} Turtle comment${commentCount === 1 ? '' : 's'}. Comment text will be preserved, but inline comments may move to a nearby standalone line.`,
					{ title: proceedTitle },
					{ title: 'Cancel' },
				);
				if (choice?.title !== proceedTitle) {return;}
			}

			const commentPlan = createTurtleCommentPlan(doc.getText(), parsed);
			const sortFormatter = new SortFormatter();
			const sortedWithoutComments = await sortFormatter.sortAndGroup(
				parsed,
				args.mode,
				args.direction,
				commentPlan.commentsBeforeSubject,
			);
			const sortedText = restoreTurtleComments(sortedWithoutComments, commentPlan);
			assertTurtleCommentsPreserved(sortedText, parsed.comments ?? []);
			await assertTurtleTransformationSafe(doc.getText(), sortedText, uri, this.connection);

			if (this.documents.get(uri)?.version !== doc.version) {
				this.connection.window.showWarningMessage('Sorting was cancelled because the document changed while sorting.');
				return;
			}
			const fullRange = fullDocumentRange(doc);

			await this.connection.workspace.applyEdit({
				changes: { [uri]: [ TextEdit.replace(fullRange, sortedText) ] }
			});
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} catch (error: any) {
			if (
				error instanceof TurtleCommentPreservationError
				|| error instanceof TurtleTransformationSafetyError
			) {
				this.connection.window.showWarningMessage(error.message);
			}
			this.connection.console.error(`[Sort Triples] Failed to sort triples: ${error.message || error.toString()}`);
			console.error(`[Sort Triples] Failed to sort triples: ${error.message || error.toString()}`);
			return;
		}
	}
}
