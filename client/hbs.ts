import Handlebars from 'handlebars';

export interface TemplateFile {
	id: string;
	name: string;
	path: string;
	source: string;
}

export type VarKind = 'string' | 'boolean' | 'list' | 'raw';

export interface VarNode {
	path: string;
	key: string;
	kind: VarKind;
	triple: boolean;
	children: VarNode[];
}

export interface RenderResult {
	html: string;
	error: string | null;
	errorWhere: 'template' | 'layout' | null;
}

const BODY_SLOT = /\{\{\{?\s*body\s*\}?\}\}/;

export function hasBodySlot(source: string) {
	return BODY_SLOT.test(source);
}

function stringify(value: unknown) {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return value.toString();
	if (typeof value === 'symbol') return value.description ?? '';
	const json = JSON.stringify(value) as string | undefined;
	return json ?? '';
}

function createEngine() {
	const hbs = Handlebars.create();

	hbs.registerHelper('eq', (a: unknown, b: unknown) => a === b);
	hbs.registerHelper('ne', (a: unknown, b: unknown) => a !== b);
	hbs.registerHelper('gt', (a: number, b: number) => a > b);
	hbs.registerHelper('gte', (a: number, b: number) => a >= b);
	hbs.registerHelper('lt', (a: number, b: number) => a < b);
	hbs.registerHelper('lte', (a: number, b: number) => a <= b);
	hbs.registerHelper('and', (...args: unknown[]) => args.slice(0, -1).every(Boolean));
	hbs.registerHelper('or', (...args: unknown[]) => args.slice(0, -1).some(Boolean));
	hbs.registerHelper('not', (a: unknown) => !a);
	hbs.registerHelper('json', (a: unknown) => JSON.stringify(a, null, 2));
	hbs.registerHelper('uppercase', (a: unknown) => stringify(a).toUpperCase());
	hbs.registerHelper('lowercase', (a: unknown) => stringify(a).toLowerCase());
	hbs.registerHelper('inc', (a: number) => Number(a) + 1);
	hbs.registerHelper('default', (a: unknown, b: unknown) => (a === undefined || a === null || a === '' ? b : a));

	return hbs;
}

/**
 * Unknown helpers are common in templates pulled out of an app that registers its own.
 * Rendering the invocation as a visible placeholder beats refusing to preview the file.
 */
function installLenientFallbacks(hbs: typeof Handlebars) {
	hbs.registerHelper('helperMissing', function helperMissing(this: unknown, ...args: unknown[]) {
		const options = args[args.length - 1] as Handlebars.HelperOptions & { name: string };
		const fn = options.fn as ((context: unknown) => string) | undefined;
		if (fn) return fn(this);
		return new hbs.SafeString(`<span data-lens-missing="${options.name}">{{${options.name}}}</span>`);
	});
}

interface Scope {
	/** Where bare paths in this block land in the data tree. */
	context: string[];
	/** Block params (`as |item|`) mapped to their data path; null means "not addressable". */
	params: Map<string, string[] | null>;
}

function isPathExpression(node: hbs.AST.Node): node is hbs.AST.PathExpression {
	return node.type === 'PathExpression';
}

function resolvePath(node: hbs.AST.PathExpression, scope: Scope): string[] | null {
	if (node.data || node.depth > 0) return null;
	const parts = node.parts.filter((part): part is string => typeof part === 'string');
	if (!parts.length || parts.length !== node.parts.length) return null;

	const first = parts[0] ?? '';
	if (first === 'this' || first === '.') return null;

	if (scope.params.has(first)) {
		const base = scope.params.get(first);
		if (!base) return null;
		return [...base, ...parts.slice(1)];
	}

	return [...scope.context, ...parts];
}

interface Collected {
	path: string[];
	kind: VarKind;
	triple: boolean;
}

function hashPairs(hash: hbs.AST.Hash | undefined) {
	return hash?.pairs ?? [];
}

function partialName(statement: hbs.AST.PartialStatement): string | null {
	const name = statement.name as hbs.AST.Expression | undefined;
	if (!name) return null;
	if (isPathExpression(name)) return name.original;
	if (name.type === 'StringLiteral') return (name as hbs.AST.StringLiteral).value;
	return null;
}

function collect(
	source: string,
	knownHelpers: Set<string>,
	resolvePartial: (name: string) => string | null,
	visited: Set<string>,
	rootScope: Scope,
) {
	const found: Collected[] = [];
	let ast: hbs.AST.Program;
	try {
		ast = Handlebars.parse(source);
	} catch {
		return found;
	}

	function push(path: string[], kind: VarKind, triple: boolean) {
		found.push({ path, kind, triple });
	}

	function visitExpression(expression: hbs.AST.Expression, scope: Scope) {
		if (isPathExpression(expression)) {
			const path = resolvePath(expression, scope);
			if (path && !knownHelpers.has(path[0] ?? '')) push(path, 'raw', false);
			return;
		}
		if (expression.type === 'SubExpression') {
			const sub = expression as hbs.AST.SubExpression;
			for (const param of sub.params) visitExpression(param, scope);
			for (const pair of hashPairs(sub.hash)) visitExpression(pair.value, scope);
		}
	}

	function visitStatement(statement: hbs.AST.Statement, scope: Scope) {
		if (statement.type === 'MustacheStatement') {
			const mustache = statement as hbs.AST.MustacheStatement;
			if (isPathExpression(mustache.path)) {
				const path = resolvePath(mustache.path, scope);
				const isHelperCall = mustache.params.length > 0 || knownHelpers.has(mustache.path.parts[0] ?? '');
				if (path && !isHelperCall) push(path, 'string', !mustache.escaped);
			}
			for (const param of mustache.params) visitExpression(param, scope);
			for (const pair of hashPairs(mustache.hash)) visitExpression(pair.value, scope);
			return;
		}

		if (statement.type === 'BlockStatement') {
			visitBlock(statement as hbs.AST.BlockStatement, scope);
			return;
		}

		if (statement.type === 'PartialStatement' || statement.type === 'PartialBlockStatement')
			visitPartial(statement as hbs.AST.PartialStatement, scope);
	}

	function visitBody(program: hbs.AST.Program | undefined, scope: Scope) {
		for (const child of program?.body ?? []) visitStatement(child, scope);
	}

	function visitBlock(block: hbs.AST.BlockStatement, scope: Scope) {
		const name = isPathExpression(block.path) ? (block.path.parts[0] ?? '') : '';
		const subject = block.params[0];
		const program = block.program as hbs.AST.Program | undefined;
		const inverse = block.inverse as hbs.AST.Program | undefined;
		const blockParams = program?.blockParams ?? [];
		const subjectPath = subject && isPathExpression(subject) ? resolvePath(subject, scope) : null;

		// each/with shift the context: bare paths inside them are fields of the subject,
		// so they have to be recorded under it rather than at the top level.
		if ((name === 'each' || name === 'with') && subjectPath) {
			push(subjectPath, name === 'each' ? 'list' : 'raw', false);
			const params = new Map(scope.params);
			const [item, index] = blockParams;
			if (item) params.set(item, subjectPath);
			if (index) params.set(index, null);
			visitBody(program, { context: subjectPath, params });
			visitBody(inverse, scope);
			return;
		}

		if ((name === 'if' || name === 'unless') && subjectPath) push(subjectPath, 'boolean', false);

		for (const param of block.params) visitExpression(param, scope);
		for (const pair of hashPairs(block.hash)) visitExpression(pair.value, scope);

		const params = new Map(scope.params);
		for (const blockParam of blockParams) params.set(blockParam, null);
		visitBody(program, { context: scope.context, params });
		visitBody(inverse, scope);
	}

	function visitPartial(statement: hbs.AST.PartialStatement, scope: Scope) {
		for (const param of statement.params) visitExpression(param, scope);
		for (const pair of hashPairs(statement.hash)) visitExpression(pair.value, scope);

		const name = partialName(statement);
		if (!name || visited.has(name)) return;
		const partialSource = resolvePartial(name);
		if (partialSource === null) return;

		const subject = statement.params[0];
		const context =
			subject && isPathExpression(subject) ? (resolvePath(subject, scope) ?? scope.context) : scope.context;

		visited.add(name);
		found.push(
			...collect(partialSource, knownHelpers, resolvePartial, visited, { context, params: new Map(scope.params) }),
		);
		visited.delete(name);
	}

	visitBody(ast, rootScope);
	return found;
}

function insert(nodes: VarNode[], entry: Collected) {
	let level = nodes;
	let node: VarNode | undefined;

	for (const [i, key] of entry.path.entries()) {
		const last = i === entry.path.length - 1;
		let existing = level.find((candidate) => candidate.key === key);
		if (!existing) {
			existing = {
				key,
				path: entry.path.slice(0, i + 1).join('.'),
				kind: last ? entry.kind : 'raw',
				triple: last ? entry.triple : false,
				children: [],
			};
			level.push(existing);
		}
		if (last) {
			if (existing.kind === 'raw' || (existing.kind === 'string' && entry.kind !== 'raw')) existing.kind = entry.kind;
			existing.triple ||= entry.triple;
		}
		node = existing;
		level = existing.children;
	}

	return node;
}

const RESERVED = new Set(['body', 'this', 'else']);

export function extractVars(
	sources: string[],
	helperNames: Set<string>,
	partials: Map<string, string> = new Map(),
): VarNode[] {
	const resolvePartial = (name: string) => partials.get(name) ?? null;
	const tree: VarNode[] = [];

	for (const source of sources) {
		const rootScope: Scope = { context: [], params: new Map() };
		for (const entry of collect(source, helperNames, resolvePartial, new Set(), rootScope)) {
			if (RESERVED.has(entry.path[0] ?? '')) continue;
			insert(tree, entry);
		}
	}

	const sort = (nodes: VarNode[]) => {
		nodes.sort((a, b) => a.key.localeCompare(b.key));
		for (const node of nodes) sort(node.children);
	};
	sort(tree);
	return tree;
}

export function buildPartialMap(files: TemplateFile[], excludeId?: string) {
	const map = new Map<string, string>();
	for (const file of files) {
		if (file.id === excludeId) continue;
		const withoutExt = file.path.replace(/\.hbs$/i, '');
		const base = withoutExt.split('/').pop() ?? withoutExt;
		map.set(withoutExt, file.source);
		map.set(file.path, file.source);
		if (!map.has(base)) map.set(base, file.source);
	}
	return map;
}

export function helperNamesOf(engine: ReturnType<typeof createEngine>) {
	return new Set(Object.keys(engine.helpers));
}

export const baseEngine = createEngine();

export function renderTemplate(options: {
	template: TemplateFile;
	layout: TemplateFile | null;
	partials: TemplateFile[];
	data: Record<string, unknown>;
	useLayout: boolean;
}): RenderResult {
	const { template, layout, partials, data, useLayout } = options;
	const hbs = createEngine();
	installLenientFallbacks(hbs);

	for (const [name, source] of buildPartialMap(partials, template.id)) hbs.registerPartial(name, source);

	let body: string;
	try {
		body = hbs.compile(template.source, { noEscape: false })(data);
	} catch (error) {
		return { html: '', error: messageOf(error), errorWhere: 'template' };
	}

	if (!useLayout || !layout) return { html: body, error: null, errorWhere: null };

	try {
		const html = hbs.compile(layout.source)({ ...data, body: new hbs.SafeString(body) });
		return { html, error: null, errorWhere: null };
	} catch (error) {
		return { html: body, error: messageOf(error), errorWhere: 'layout' };
	}
}

function messageOf(error: unknown) {
	if (error instanceof Error) return error.message;
	return String(error);
}

function doctypeOf(doc: Document) {
	const type = doc.doctype;
	if (!type) return '';
	let out = `<!DOCTYPE ${type.name}`;
	if (type.publicId) out += ` PUBLIC "${type.publicId}"`;
	if (type.systemId) out += `${type.publicId ? '' : ' SYSTEM'} "${type.systemId}"`;
	return `${out}>\n`;
}

/**
 * The preview frame is sandboxed without allow-scripts, so a template carrying a <script>
 * or an onclick logs a blocked-execution error on every re-render. Mail clients strip both
 * anyway, so the preview loses nothing by dropping them first.
 */
export function stripScripts(html: string) {
	const doc = new DOMParser().parseFromString(html, 'text/html');
	for (const node of doc.querySelectorAll('script')) node.remove();
	for (const node of doc.querySelectorAll('*')) {
		for (const name of node.getAttributeNames()) {
			const value = node.getAttribute(name) ?? '';
			if (name.startsWith('on')) node.removeAttribute(name);
			// Blanking the href instead would drop the link styling the preview is there to show.
			else if (/^\s*javascript:/i.test(value)) node.setAttribute(name, '#');
		}
	}
	return doctypeOf(doc) + doc.documentElement.outerHTML;
}
