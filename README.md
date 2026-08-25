# Template Lens

Preview Handlebars (`.hbs`) templates in the browser — pick a layout, drop your template files, fill in
the variables, see the result.

**Stack:** Bun + React 19 (same setup as Frameforge / Slack status). Rendering happens client-side, so
nothing is uploaded, written to disk, or remembered between sessions.

## Run

```bash
bun install
bun run dev        # hot reload
bun run start      # http://localhost:3457
```

`PORT` overrides the port.

## Use

1. **Start with a layout** — drop `layout.hbs`, choose it, or paste its source. The layout is the shell
   your templates render into via its `{{{body}}}` slot. No layout? Click _preview files standalone_.
2. **Import templates** — drop files (or a whole folder), or use _Import templates_ / _Paste_. Dropping a
   folder walks it recursively for `.hbs` files.
3. **Click a file** to preview it. `↑`/`↓` or `j`/`k` move through the list.

Dropping a set that contains `layout.hbs` (or `base.hbs` / `wrapper.hbs`) picks it up as the layout
automatically.

## Variables

Every `{{name}}`, `{{#if paid}}`, `{{#each items}}` and `{{> partial}}` in the layout, the template, and
any partial it pulls in is read out of the Handlebars AST and turned into a form:

| In the template                     | In the panel                                      |
| ----------------------------------- | ------------------------------------------------- |
| `{{customer.name}}`                 | nested text field                                 |
| `{{#if paid}}`                      | checkbox                                          |
| `{{#each items}}{{title}}{{/each}}` | repeatable item list, one row of fields per entry |
| `{{{richNote}}}`                    | text field tagged **raw html**                    |

Fields start filled with sample values guessed from the name (`email` → an address, `otp1` → a digit,
`brand.name` → a company), so a template looks right the moment you open it. **JSON** switches the panel
to the raw payload if you'd rather paste real data in; **Reset to samples** starts over.

## Partials and helpers

Every imported file is registered as a partial under its path, its path without `.hbs`, and its bare
name — so `{{> signature}}` and `{{> auth/signature}}` both resolve if you imported that file.

These helpers are built in: `eq` `ne` `gt` `gte` `lt` `lte` `and` `or` `not` `json` `uppercase`
`lowercase` `inc` `default`.

Helpers your app registers but this tool doesn't know are **not** an error — the invocation renders as a
visible `{{helperName}}` placeholder and the toolbar lists what was missing, so the rest of the template
still previews.

## Toolbar

| Control                       | Does                                     |
| ----------------------------- | ---------------------------------------- |
| Preview / HTML                | rendered output, or the HTML it produced |
| in layout                     | render inside the layout or on its own   |
| Copy HTML / Download / Open ↗ | take the output elsewhere                |

Under the toolbar, the measure strip names the file you're looking at and how it's being rendered. Its
ruler sets the preview width — 620 for email, 390 for a phone, or full — and the readout on the right
reports the width the preview is actually getting, in px. In the HTML view it reports the output size
instead, which is worth watching: Gmail clips a message past ~102 kB.

A red dot next to a filename means that file doesn't parse; select it to see the error.

## Notes

- Templates are read in the browser and held in memory only — reloading the page clears everything
- Previews render in a sandboxed iframe with scripts disabled
- Emails that reference remote images need those URLs to be reachable from your machine
