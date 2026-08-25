import type { VarNode } from './hbs';

const SAMPLES: [RegExp, string][] = [
	[/^otp\d*$|^(?:code|pin)$/i, '7'],
	[/email/i, 'ada@example.com'],
	[/(?:^|_)(?:url|link|href|cta)/i, 'https://example.com'],
	[/(?:image|img|logo|avatar|photo|banner)/i, 'https://placehold.co/120x120'],
	[/(?:date|day|when|deadline|expiry|expires)/i, '24 Aug 2026'],
	[/time$/i, '6:30 PM'],
	[/(?:amount|price|total|cost|fee|balance)/i, '1,299'],
	[/(?:count|qty|quantity|number|num)$/i, '3'],
	[/^year$/i, '2026'],
	[/(?:phone|mobile|contact)/i, '+91 98765 43210'],
	[/(?:reason|message|note|comment|description|body|content)/i, 'Sample text for preview purposes.'],
	[/(?:brand|college|school|university|org|company|team|club)/i, 'The Esports Club'],
	[/(?:event|program|tournament)/i, 'Summer Showdown'],
	[/(?:name|user|member|student|player)/i, 'Ada Lovelace'],
	[/(?:title|subject|heading)/i, 'Sample Title'],
	[/(?:status|state)/i, 'Approved'],
	[/(?:id|slug|token|ref)$/i, 'ABC123'],
];

function humanize(key: string) {
	const spaced = key
		.replaceAll(/[_-]+/g, ' ')
		.replaceAll(/(?<lower>[a-z\d])(?<upper>[A-Z])/g, '$<lower> $<upper>')
		.trim();
	return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function sampleFor(node: VarNode, index = 0): unknown {
	if (node.kind === 'boolean') return true;
	if (node.kind === 'list') return [buildObject(node.children, 1), buildObject(node.children, 2)];
	if (node.children.length) return buildObject(node.children, index);

	// `brand.name` should read as a brand rather than a person, so the whole path decides.
	for (const [pattern, value] of SAMPLES)
		if (pattern.test(node.key) || pattern.test(node.path)) return vary(value, index);

	return vary(humanize(node.key), index);
}

/** Numbering repeated list items makes it obvious which row is which; numbering a price does not. */
function vary(value: string, index: number) {
	if (index <= 0) return value;
	if (/^\d+$/.test(value)) return String(((Number(value) + index * 2) % 9) + 1);
	if (/\d/.test(value) || value.startsWith('http')) return value;
	return `${value} ${index}`;
}

function buildObject(nodes: VarNode[], index: number): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const node of nodes) out[node.key] = sampleFor(node, index);
	return out;
}

export function buildDefaults(tree: VarNode[]): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const node of tree) out[node.key] = sampleFor(node);
	return out;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Keeps whatever the user already typed while filling in fields a newly opened template needs. */
export function mergeDefaults(tree: VarNode[], current: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = { ...current };
	for (const node of tree) {
		const existing = out[node.key];
		if (existing === undefined) {
			out[node.key] = sampleFor(node);
			continue;
		}
		if (node.children.length && isPlainObject(existing)) out[node.key] = mergeDefaults(node.children, existing);

		if (node.kind === 'list' && Array.isArray(existing) && node.children.length)
			out[node.key] = existing.map((item) => (isPlainObject(item) ? mergeDefaults(node.children, item) : item));
	}
	return out;
}

export function readPath(data: unknown, path: string): unknown {
	return path.split('.').reduce<unknown>((acc, key) => {
		if (Array.isArray(acc)) return acc[Number(key)];
		if (isPlainObject(acc)) return acc[key];
		return undefined;
	}, data);
}

export function writePath<T>(data: T, path: string, value: unknown): T {
	const [head, ...rest] = path.split('.');
	if (head === undefined) return data;

	if (Array.isArray(data)) {
		const index = Number(head);
		const next = [...data];
		next[index] = rest.length ? writePath(next[index] ?? {}, rest.join('.'), value) : value;
		return next as T;
	}

	const base: Record<string, unknown> = isPlainObject(data) ? data : {};
	const child = base[head];
	return {
		...base,
		[head]: rest.length
			? writePath(isPlainObject(child) || Array.isArray(child) ? child : {}, rest.join('.'), value)
			: value,
	} as T;
}
