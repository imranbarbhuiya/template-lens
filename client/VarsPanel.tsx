import { useEffect, useState } from 'react';

import { buildDefaults, readPath, sampleFor, writePath } from './defaults';

import type { VarNode } from './hbs';

type Data = Record<string, unknown>;

interface FieldProps {
	readonly node: VarNode;
	readonly prefix: string;
	readonly data: Data;
	readonly onChange: (path: string, value: unknown) => void;
	readonly depth: number;
}

function isPlainObject(value: unknown): value is Data {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function Field({ node, prefix, data, onChange, depth }: FieldProps) {
	const path = prefix ? `${prefix}.${node.key}` : node.path;
	const value = readPath(data, path);

	if (node.kind === 'list') {
		const items = Array.isArray(value) ? value : [];
		return (
			<div className="field group" data-depth={depth}>
				<div className="group-head">
					<span className="field-label">
						{node.key}
						<em className="tag">each</em>
					</span>
					<button
						className="mini"
						onClick={() => onChange(path, [...items, node.children.length ? buildDefaults(node.children) : 'Item'])}
						type="button"
					>
						+ item
					</button>
				</div>
				{items.length === 0 && <p className="empty-note">No items — the block renders nothing.</p>}
				{items.map((item, index) => (
					<div className="list-item" key={`${path}.${index}`}>
						<div className="list-item-head">
							<span className="list-index">#{index + 1}</span>
							<button
								className="mini ghost"
								onClick={() =>
									onChange(
										path,
										items.filter((_, i) => i !== index),
									)
								}
								type="button"
							>
								remove
							</button>
						</div>
						{node.children.length ? (
							node.children.map((child) => (
								<Field
									data={data}
									depth={depth + 1}
									key={child.path}
									node={child}
									onChange={onChange}
									prefix={`${path}.${index}`}
								/>
							))
						) : (
							<input
								onChange={(event) => onChange(`${path}.${index}`, event.target.value)}
								value={typeof item === 'string' ? item : JSON.stringify(item)}
							/>
						)}
					</div>
				))}
			</div>
		);
	}

	if (node.children.length) {
		return (
			<div className="field group" data-depth={depth}>
				<div className="group-head">
					<span className="field-label">{node.key}</span>
				</div>
				{node.children.map((child) => (
					<Field data={data} depth={depth + 1} key={child.path} node={child} onChange={onChange} prefix={path} />
				))}
			</div>
		);
	}

	if (node.kind === 'boolean') {
		return (
			<label className="field toggle">
				<input checked={Boolean(value)} onChange={(event) => onChange(path, event.target.checked)} type="checkbox" />
				<span className="field-label">
					{node.key}
					<em className="tag">if</em>
				</span>
			</label>
		);
	}

	const text = value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
	const multiline = text.length > 48 || text.includes('\n');

	return (
		<label className="field">
			<span className="field-label">
				{node.key}
				{node.triple && <em className="tag raw">raw html</em>}
			</span>
			{multiline ? (
				<textarea onChange={(event) => onChange(path, event.target.value)} rows={3} value={text} />
			) : (
				<input onChange={(event) => onChange(path, event.target.value)} value={text} />
			)}
		</label>
	);
}

interface PanelProps {
	readonly tree: VarNode[];
	readonly data: Data;
	readonly onData: (next: Data) => void;
}

export default function VarsPanel({ tree, data, onData }: PanelProps) {
	const [mode, setMode] = useState<'form' | 'json'>('form');
	const [draft, setDraft] = useState(() => JSON.stringify(data, null, 2));
	const [jsonError, setJsonError] = useState<string | null>(null);

	useEffect(() => {
		if (mode === 'json') setDraft(JSON.stringify(data, null, 2));
	}, [mode, data]);

	const change = (path: string, value: unknown) => {
		onData(writePath(data, path, value));
	};

	const applyJson = (text: string) => {
		setDraft(text);
		try {
			const parsed: unknown = JSON.parse(text);
			if (!isPlainObject(parsed)) throw new Error('Top level must be an object');
			setJsonError(null);
			onData(parsed);
		} catch (error) {
			setJsonError(error instanceof Error ? error.message : String(error));
		}
	};

	const reset = () => {
		const fresh: Data = {};
		for (const node of tree) fresh[node.key] = sampleFor(node);
		onData(fresh);
		setDraft(JSON.stringify(fresh, null, 2));
		setJsonError(null);
	};

	return (
		<aside className="vars">
			<header className="rail-head">
				<h2 className="plate">
					Variables <span className="count">{tree.length}</span>
				</h2>
				<div className="seg">
					<button className={mode === 'form' ? 'on' : ''} onClick={() => setMode('form')} type="button">
						Form
					</button>
					<button className={mode === 'json' ? 'on' : ''} onClick={() => setMode('json')} type="button">
						JSON
					</button>
				</div>
			</header>
			{tree.length === 0 && <p className="empty-note pad">This template has no variables — it renders as-is.</p>}
			{mode === 'form' ? (
				<div className="vars-body">
					{tree.map((node) => (
						<Field data={data} depth={0} key={node.path} node={node} onChange={change} prefix="" />
					))}
				</div>
			) : (
				<div className="vars-body">
					<textarea
						className="json"
						onChange={(event) => applyJson(event.target.value)}
						spellCheck={false}
						value={draft}
					/>
					{jsonError && <p className="json-error">{jsonError}</p>}
				</div>
			)}
			<footer className="vars-foot">
				<button className="mini ghost" onClick={reset} type="button">
					Reset to samples
				</button>
				<button
					className="mini ghost"
					onClick={() => void navigator.clipboard.writeText(JSON.stringify(data, null, 2))}
					type="button"
				>
					Copy JSON
				</button>
			</footer>
		</aside>
	);
}
