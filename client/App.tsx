import Handlebars from 'handlebars';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { mergeDefaults } from './defaults';
import { fromText, looksLikeLayout, templatesFromDrop, templatesFromInput } from './files';
import { baseEngine, buildPartialMap, extractVars, hasBodySlot, helperNamesOf, renderTemplate } from './hbs';
import VarsPanel from './VarsPanel';

import type { TemplateFile } from './hbs';

import './styles.css';

type Data = Record<string, unknown>;
type Width = 'email' | 'mobile' | 'full';

const WIDTHS: Record<Width, string> = { email: '620px', mobile: '390px', full: '100%' };
const HELPERS = helperNamesOf(baseEngine);

function parseError(source: string) {
	try {
		Handlebars.parse(source);
		return null;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

function missingHelpers(html: string) {
	const names = new Set<string>();
	for (const match of html.matchAll(/data-lens-missing="(?<name>[^"]+)"/g))
		if (match.groups?.name) names.add(match.groups.name);

	return [...names];
}

function usePasteTarget(onPaste: (name: string, source: string) => void) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState('pasted.hbs');
	const [source, setSource] = useState('');

	const submit = () => {
		if (!source.trim()) return;
		onPaste(name.trim() || 'pasted.hbs', source);
		setSource('');
		setOpen(false);
	};

	return { open, setOpen, name, setName, source, setSource, submit };
}

export default function App() {
	const [layout, setLayout] = useState<TemplateFile | null>(null);
	const [skipLayout, setSkipLayout] = useState(false);
	const [templates, setTemplates] = useState<TemplateFile[]>([]);
	const [activeId, setActiveId] = useState<string | null>(null);
	const [data, setData] = useState<Data>({});
	const [useLayout, setUseLayout] = useState(true);
	const [view, setView] = useState<'rendered' | 'html'>('rendered');
	const [width, setWidth] = useState<Width>('email');
	const [query, setQuery] = useState('');
	const [dragging, setDragging] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);

	const layoutInput = useRef<HTMLInputElement>(null);
	const filesInput = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLUListElement>(null);

	const ready = Boolean(layout) || skipLayout;

	const addTemplates = useCallback(
		(incoming: TemplateFile[]) => {
			if (!incoming.length) return;
			let files = incoming;
			let nextLayout: TemplateFile | null = null;

			if (!layout && !skipLayout) {
				const guess = incoming.find(looksLikeLayout) ?? null;
				if (guess) {
					nextLayout = guess;
					files = incoming.filter((file) => file.id !== guess.id);
					setLayout(guess);
					setNotice(`Using ${guess.path} as the layout.`);
				}
			}

			setTemplates((current) => {
				const seen = new Set(current.map((file) => file.path));
				const merged = [...current, ...files.filter((file) => !seen.has(file.path))];
				merged.sort((a, b) => a.path.localeCompare(b.path));
				return merged;
			});
			setActiveId((current) => current ?? files[0]?.id ?? null);
			if (nextLayout && !files.length) setActiveId(null);
		},
		[layout, skipLayout],
	);

	const layoutPaste = usePasteTarget((name, source) => {
		setLayout(fromText(name, source));
		setSkipLayout(false);
	});
	const templatePaste = usePasteTarget((name, source) => addTemplates([fromText(name, source)]));

	const active = useMemo(() => templates.find((file) => file.id === activeId) ?? null, [templates, activeId]);

	const filtered = useMemo(() => {
		const needle = query.trim().toLowerCase();
		if (!needle) return templates;
		return templates.filter((file) => file.path.toLowerCase().includes(needle));
	}, [templates, query]);

	const broken = useMemo(() => {
		const map = new Map<string, string>();
		for (const file of templates) {
			const error = parseError(file.source);
			if (error) map.set(file.id, error);
		}
		return map;
	}, [templates]);

	const layoutHasSlot = layout ? hasBodySlot(layout.source) : false;
	const withLayout = useLayout && Boolean(layout) && layoutHasSlot;

	const tree = useMemo(() => {
		if (!active) return [];
		const sources = withLayout && layout ? [layout.source, active.source] : [active.source];
		return extractVars(sources, HELPERS, buildPartialMap(templates, active.id));
	}, [active, layout, templates, withLayout]);

	useEffect(() => {
		setData((current) => mergeDefaults(tree, current));
	}, [tree]);

	const result = useMemo(() => {
		if (!active) return null;
		return renderTemplate({
			template: active,
			layout,
			partials: templates,
			data,
			useLayout: withLayout,
		});
	}, [active, layout, templates, data, withLayout]);

	const missing = result ? missingHelpers(result.html) : [];

	const onDrop = useCallback(
		async (event: React.DragEvent) => {
			event.preventDefault();
			setDragging(false);
			const files = await templatesFromDrop(event.dataTransfer);
			if (!files.length) {
				setNotice('No .hbs files in that drop.');
				return;
			}
			setNotice(null);
			addTemplates(files);
		},
		[addTemplates],
	);

	const move = useCallback(
		(delta: number) => {
			if (!filtered.length) return;
			const index = filtered.findIndex((file) => file.id === activeId);
			const next = filtered[Math.min(Math.max(0, (index === -1 ? 0 : index) + delta), filtered.length - 1)];
			if (next) setActiveId(next.id);
		},
		[filtered, activeId],
	);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as HTMLElement | null;
			if (target && /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
			if (event.key === 'ArrowDown' || event.key === 'j') move(1);
			if (event.key === 'ArrowUp' || event.key === 'k') move(-1);
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [move]);

	useEffect(() => {
		listRef.current?.querySelector('.file.on')?.scrollIntoView({ block: 'nearest' });
	}, [activeId]);

	const openInTab = () => {
		if (!result) return;
		const url = URL.createObjectURL(new Blob([result.html], { type: 'text/html' }));
		window.open(url, '_blank', 'noopener');
		setTimeout(() => URL.revokeObjectURL(url), 30_000);
	};

	const download = () => {
		if (!result || !active) return;
		const url = URL.createObjectURL(new Blob([result.html], { type: 'text/html' }));
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = `${active.name.replace(/\.hbs$/i, '')}.html`;
		anchor.click();
		URL.revokeObjectURL(url);
	};

	return (
		<div
			className={`app${dragging ? ' dragging' : ''}`}
			onDragLeave={(event) => {
				if (event.currentTarget === event.target) setDragging(false);
			}}
			onDragOver={(event) => {
				event.preventDefault();
				setDragging(true);
			}}
			onDrop={(event) => void onDrop(event)}
		>
			<input
				accept=".hbs,.handlebars"
				hidden
				onChange={async (event) => {
					const [file] = await templatesFromInput(event.target.files);
					if (file) {
						setLayout(file);
						setSkipLayout(false);
						setNotice(null);
					}
					event.target.value = '';
				}}
				ref={layoutInput}
				type="file"
			/>
			<input
				accept=".hbs,.handlebars"
				hidden
				multiple
				onChange={async (event) => {
					addTemplates(await templatesFromInput(event.target.files));
					event.target.value = '';
				}}
				ref={filesInput}
				type="file"
			/>
			<header className="topbar">
				<h1 className="brand">
					Template <span>Lens</span>
				</h1>
				{ready && (
					<div className="topbar-right">
						<div className="chip">
							<span className="chip-key">layout</span>
							<span className="chip-val">{layout ? layout.path : 'none'}</span>
							<button onClick={() => layoutInput.current?.click()} type="button">
								change
							</button>
						</div>
						<button className="btn" onClick={() => filesInput.current?.click()} type="button">
							Import templates
						</button>
						<button className="btn ghost" onClick={() => templatePaste.setOpen(true)} type="button">
							Paste
						</button>
					</div>
				)}
			</header>
			{ready ? (
				<main className="grid">
					<nav className="files">
						<div className="files-head">
							<input
								className="search"
								onChange={(event) => setQuery(event.target.value)}
								placeholder={`Search ${templates.length} file${templates.length === 1 ? '' : 's'}`}
								value={query}
							/>
						</div>
						{templates.length === 0 ? (
							<div className="files-empty">
								<p>Drop your .hbs files or a folder here.</p>
								<button className="btn small" onClick={() => filesInput.current?.click()} type="button">
									Choose files
								</button>
							</div>
						) : (
							<ul className="file-list" ref={listRef}>
								{filtered.map((file) => {
									const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
									return (
										<li key={file.id}>
											<button
												className={`file${file.id === activeId ? ' on' : ''}`}
												onClick={() => setActiveId(file.id)}
												type="button"
											>
												<span className="file-name">
													{file.name.replace(/\.hbs$/i, '')}
													{broken.has(file.id) && <em className="dot" title={broken.get(file.id)} />}
												</span>
												{dir && <span className="file-dir">{dir}</span>}
											</button>
										</li>
									);
								})}
								{filtered.length === 0 && <li className="files-empty">No match.</li>}
							</ul>
						)}
						<div className="files-foot">
							<button className="mini ghost" onClick={() => filesInput.current?.click()} type="button">
								+ files
							</button>
							{templates.length > 0 && (
								<button
									className="mini ghost"
									onClick={() => {
										setTemplates([]);
										setActiveId(null);
									}}
									type="button"
								>
									clear
								</button>
							)}
						</div>
					</nav>
					<section className="stage">
						<div className="toolbar">
							<div className="seg">
								<button className={view === 'rendered' ? 'on' : ''} onClick={() => setView('rendered')} type="button">
									Preview
								</button>
								<button className={view === 'html' ? 'on' : ''} onClick={() => setView('html')} type="button">
									HTML
								</button>
							</div>
							<div className="seg">
								{(['email', 'mobile', 'full'] as Width[]).map((option) => (
									<button
										className={width === option ? 'on' : ''}
										key={option}
										onClick={() => setWidth(option)}
										type="button"
									>
										{option === 'email' ? '620' : option === 'mobile' ? '390' : 'full'}
									</button>
								))}
							</div>
							<label className={`switch${layout && !layoutHasSlot ? ' disabled' : ''}`}>
								<input
									checked={withLayout}
									disabled={!layout || !layoutHasSlot}
									onChange={(event) => setUseLayout(event.target.checked)}
									type="checkbox"
								/>
								in layout
							</label>
							<div className="toolbar-right">
								<button
									className="mini ghost"
									disabled={!result}
									onClick={() => void navigator.clipboard.writeText(result?.html ?? '')}
									type="button"
								>
									Copy HTML
								</button>
								<button className="mini ghost" disabled={!result} onClick={download} type="button">
									Download
								</button>
								<button className="mini ghost" disabled={!result} onClick={openInTab} type="button">
									Open ↗
								</button>
							</div>
						</div>
						{notice && (
							<p className="banner info">
								{notice}
								<button onClick={() => setNotice(null)} type="button">
									×
								</button>
							</p>
						)}
						{layout && !layoutHasSlot && (
							<p className="banner warn">
								{layout.path} has no {'{{{body}}}'} slot, so templates are previewed on their own.
							</p>
						)}
						{result?.error && (
							<p className="banner error">
								{result.errorWhere === 'layout' ? 'Layout error' : 'Template error'}: {result.error}
							</p>
						)}
						{missing.length > 0 && (
							<p className="banner warn">
								Unknown helper{missing.length > 1 ? 's' : ''}: {missing.join(', ')}
							</p>
						)}
						{active ? (
							view === 'rendered' ? (
								<div className="viewport">
									<iframe
										className="paper"
										sandbox="allow-popups allow-popups-to-escape-sandbox"
										srcDoc={result?.html ?? ''}
										style={{ width: WIDTHS[width] }}
										title={active.path}
									/>
								</div>
							) : (
								<pre className="source">
									<code>{result?.html ?? ''}</code>
								</pre>
							)
						) : (
							<div className="stage-empty">
								<p>Pick a template on the left to preview it.</p>
							</div>
						)}
					</section>
					<VarsPanel data={data} onData={setData} tree={tree} />
				</main>
			) : (
				<main className="onboard">
					<div className="onboard-card">
						<h2>Start with a layout</h2>
						<p>
							Drop <code>layout.hbs</code> here, choose it, or paste its source. The layout is the shell — your
							templates render into its <code>{'{{{body}}}'}</code> slot.
						</p>
						<div className="onboard-actions">
							<button className="btn" onClick={() => layoutInput.current?.click()} type="button">
								Choose layout file
							</button>
							<button className="btn ghost" onClick={() => layoutPaste.setOpen(true)} type="button">
								Paste layout
							</button>
						</div>
						<button className="link" onClick={() => setSkipLayout(true)} type="button">
							No layout — preview files standalone
						</button>
					</div>
					<p className="onboard-note">Nothing is uploaded or saved. Everything is rendered here in the browser.</p>
				</main>
			)}
			{(layoutPaste.open || templatePaste.open) && (
				<PasteModal isLayout={layoutPaste.open} target={layoutPaste.open ? layoutPaste : templatePaste} />
			)}
			{dragging && <div className="drop-veil">Drop .hbs files or a folder</div>}
		</div>
	);
}

type PasteTarget = ReturnType<typeof usePasteTarget>;

function PasteModal({ target, isLayout }: { readonly target: PasteTarget; readonly isLayout: boolean }) {
	return (
		<div className="modal-veil" onClick={() => target.setOpen(false)}>
			<div className="modal" onClick={(event) => event.stopPropagation()}>
				<h3>{isLayout ? 'Paste layout source' : 'Paste template source'}</h3>
				<input onChange={(event) => target.setName(event.target.value)} placeholder="name.hbs" value={target.name} />
				<textarea
					autoFocus
					onChange={(event) => target.setSource(event.target.value)}
					placeholder={isLayout ? '<html>…{{{body}}}…</html>' : '<tr><td>Hello {{name}}</td></tr>'}
					spellCheck={false}
					value={target.source}
				/>
				<div className="modal-actions">
					<button className="btn ghost" onClick={() => target.setOpen(false)} type="button">
						Cancel
					</button>
					<button className="btn" onClick={target.submit} type="button">
						Use it
					</button>
				</div>
			</div>
		</div>
	);
}
