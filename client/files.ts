import type { TemplateFile } from './hbs';

const HBS = /\.(?:hbs|handlebars|hbs\.html)$/i;

let counter = 0;

function makeId() {
	counter += 1;
	return `f${counter}`;
}

export function isTemplateName(name: string) {
	return HBS.test(name);
}

function relativePathOf(file: File) {
	const withPath = file as File & { webkitRelativePath?: string; lensPath?: string };
	const raw = withPath.lensPath || withPath.webkitRelativePath || file.name;
	return raw.replace(/^\.?\//, '');
}

export async function toTemplateFile(file: File, pathOverride?: string): Promise<TemplateFile> {
	const source = await file.text();
	const path = pathOverride ?? relativePathOf(file);
	return { id: makeId(), name: file.name, path, source };
}

export function fromText(name: string, source: string): TemplateFile {
	return { id: makeId(), name, path: name, source };
}

interface FileSystemEntryLike {
	isFile: boolean;
	isDirectory: boolean;
	name: string;
	fullPath: string;
	file: (cb: (file: File) => void, err: (error: unknown) => void) => void;
	createReader: () => { readEntries: (cb: (entries: FileSystemEntryLike[]) => void, err: () => void) => void };
}

function readEntryFile(entry: FileSystemEntryLike) {
	return new Promise<File | null>((resolve) => {
		entry.file(
			(file) => resolve(file),
			() => resolve(null),
		);
	});
}

function readDirectory(entry: FileSystemEntryLike) {
	const reader = entry.createReader();
	const all: FileSystemEntryLike[] = [];
	return new Promise<FileSystemEntryLike[]>((resolve) => {
		const next = () => {
			reader.readEntries(
				(entries) => {
					if (!entries.length) {
						resolve(all);
						return;
					}
					all.push(...entries);
					next();
				},
				() => resolve(all),
			);
		};
		next();
	});
}

async function collectEntry(entry: FileSystemEntryLike, out: TemplateFile[], prefix: string) {
	if (entry.isFile) {
		if (!isTemplateName(entry.name)) return;
		const file = await readEntryFile(entry);
		if (file) out.push(await toTemplateFile(file, `${prefix}${entry.name}`));
		return;
	}
	if (entry.isDirectory) {
		const children = await readDirectory(entry);
		for (const child of children) await collectEntry(child, out, `${prefix}${entry.name}/`);
	}
}

/** Drops can carry folders, which only the (non-standard) entry API can walk. */
export async function templatesFromDrop(dataTransfer: DataTransfer): Promise<TemplateFile[]> {
	const items = Array.from(dataTransfer.items).filter((item) => item.kind === 'file');
	const entries = items
		.map((item) => item.webkitGetAsEntry() as unknown as FileSystemEntryLike | null)
		.filter((entry): entry is FileSystemEntryLike => Boolean(entry));

	if (entries.length) {
		const out: TemplateFile[] = [];
		for (const entry of entries) await collectEntry(entry, out, '');
		if (out.length) return out;
	}

	const files = Array.from(dataTransfer.files).filter((file) => isTemplateName(file.name));
	return Promise.all(files.map((file) => toTemplateFile(file)));
}

export async function templatesFromInput(list: FileList | null): Promise<TemplateFile[]> {
	if (!list) return [];
	const files = Array.from(list).filter((file) => isTemplateName(file.name));
	return Promise.all(files.map((file) => toTemplateFile(file)));
}

export function looksLikeLayout(file: TemplateFile) {
	return /(?:^|\/)(?:layout|layouts?\/main|base|wrapper)\.(?:hbs|handlebars)$/i.test(file.path);
}
