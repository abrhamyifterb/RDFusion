import { Connection } from 'vscode-languageserver';
import { DataManager } from '../../../data/data-manager';
import { MergeGroupService } from './merge-group';
import { countJsonComments } from '../formatting/jsonld/jsonld-transformation-verifier.js';

export interface MergeParams {
	files: {
		uri: string;
		text: string;
		version: number;
	}[];
}

export class MergeGroupCommand {
	constructor(
		private dataManager:    DataManager,
		private connection:     Connection
	) {}

	public async execute(params: MergeParams): Promise<string> {
		try {
			const parsedGraphs = await Promise.all(params.files.map(file =>
				this.dataManager.parseDocument(file.uri, file.text, file.version)
			));
			const commentCount = parsedGraphs.reduce((total, parsed, index) => {
				if ('comments' in parsed && Array.isArray(parsed.comments)) {
					return total + parsed.comments.length;
				}
				return total + countJsonComments(params.files[index].text);
			}, 0);
			if (commentCount > 0) {
				const proceedTitle = 'Merge without comments';
				const choice = await this.connection.window.showWarningMessage(
					`The selected files contain ${commentCount} comment${commentCount === 1 ? '' : 's'}. RDF graph data will be merged, but source comments cannot be mapped reliably and will not be included.`,
					{ title: proceedTitle },
					{ title: 'Cancel' },
				);
				if (choice?.title !== proceedTitle) {return '';}
			}
			const mergeAndGroup = new MergeGroupService(this.dataManager);
			const mergedGrouped = await mergeAndGroup.mergeAndGroup(params);
			return mergedGrouped;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} catch (err: any) {
			this.connection.window.showErrorMessage(`[Merge] Failed to merge RDF files: ${err.message || err.toString()}`);
			console.error(`[Merge] Failed to merge RDF files: ${err.message || err.toString()}`);
			return '';
		}
	}
}
