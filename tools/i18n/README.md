# BeNexe Pressley translations

Bundled translations of the WordPress plugin (`plugin/pressley`, text domain `benexe-pressley`) into
Catalan (`ca`), Spanish of Spain (`es_ES`) and French of France (`fr_FR`).

There is no PHP or WP-CLI needed: `build.mjs` replaces `wp i18n make-pot` and `wp i18n make-json`.

## Commands (from the repository root)

| Command | What it does |
| --- | --- |
| `npm run i18n` (= `node tools/i18n/build.mjs`) | Extracts the strings, writes the POT, and compiles the `.po`, `.mo` and JSON files. **Fails** (exit 1) if any string is untranslated or a translation breaks a placeholder or tag. |
| `node tools/i18n/build.mjs --report-missing` | Writes nothing (not even the POT). Prints the untranslated strings per locale as JSON on stdout and exits 0. Use it after adding strings. |
| `node tools/i18n/build.mjs --check` | Runs every check, writes nothing. Exit 1 on any problem. |

JavaScript extraction uses `@babel/parser`, which comes with the plugin build tools: run
`npm install --prefix plugin/pressley` once if the script says it is missing. `gettext-parser` comes from
the root `npm install`.

## What is extracted

- PHP: `benexe-pressley.php`, `uninstall.php`, `includes/**/*.php`, with calls to `__`, `_e`, `_x`, `_ex`, `_n`,
  `_nx`, `_n_noop`, `_nx_noop`, `esc_html__`, `esc_html_e`, `esc_html_x`, `esc_attr__`, `esc_attr_e`,
  `esc_attr_x` that use the `'benexe-pressley'` domain. The plugin header's *Plugin Name* and *Description* are
  extracted too.
- JS: `src/**/*.js`, with calls to `__`, `_x`, `_n` and `_nx` from `@wordpress/i18n`.
- A `/* translators: … */` comment just before the call (or before the `sprintf(` that wraps it, in the
  same statement) becomes a `#.` comment in the POT. Strings with placeholders and no translators comment
  give a warning.
- Strings that are not wrapped in a translation function stay English. That is deliberate: tool
  descriptions and errors written for the AI model are not translated.

## Output (`plugin/pressley/languages/`)

| File | Used by |
| --- | --- |
| `benexe-pressley.pot` | Template for translators (Poedit, translate.wordpress.org). |
| `benexe-pressley-{locale}.po` / `.mo` | PHP strings, loaded by `load_plugin_textdomain()`. |
| `benexe-pressley-{locale}-dfbff627e6c248bcb3b61d7d06da9ca9.json` | Dashboard strings, loaded by `wp_set_script_translations( 'pressley-admin', 'benexe-pressley', …/languages )`. The hash is `md5( "build/index.js" )`, the script path relative to the plugin folder, which is what `load_script_textdomain()` looks for. The file has only the strings found in `src/`. |

When nothing but the date would change, the files are left untouched, so running the build twice does not
create a diff.

## Adding or changing a string

1. Write the string in the source with the `'benexe-pressley'` domain. Add a `/* translators: */` comment when
   it has placeholders. Use numbered placeholders (`%1$s`, `%2$s`) when there is more than one.
   If one English word needs two meanings (for example "Copy" as a button and "Copy" as a noun), use
   `_x( 'Copy', 'noun', 'benexe-pressley' )` so each meaning gets its own entry.
2. Run `node tools/i18n/build.mjs --report-missing` to see what needs translating.
3. Add each entry to the three files in `tools/i18n/translations/` (format below).
4. Run `npm run i18n`. It must end with exit code 0. Then run `npm run build --prefix plugin/pressley`
   if you changed JS, so the bundle contains the new string.

Strings removed from the source give an *obsolete translation* warning. Delete them from the JSON files.

## Translation files

`tools/i18n/translations/{ca,es_ES,fr_FR}.json` are plain JSON objects. The key is the English source
string, exactly as it appears in the code:

```json
{
	"Change log": "Registre de canvis",
	"%d change": [ "%d canvi", "%d canvis" ],
	"post type\u0004Page": "Pàgina"
}
```

- A plural string (`_n`) is keyed by its **singular** and its value is `[ singular, plural ]`.
- A string with context (`_x`) is keyed by `context + "\u0004" + string`.
- A translation must keep every printf placeholder (`%s`, `%d`, `%1$s`…). Positional ones must stay in the
  same order. Numbered ones can move. Tags used by `createInterpolateElement` (`<strong>`, `<a>`) must
  stay as they are. The build fails if they do not.

## Style guide

Plain, warm, non-technical copy for small business owners (restaurants, hotels, shops).

- **ca**: address the user as *tu*. Imperative for buttons ("Connecta", "Continua"). Use the straight
  apostrophe `'` and the `«»` quotation marks. The approved mockup terms are fixed: "El majordom del teu
  web", "Registre de canvis", "Desfer aquest canvi", "Sí, desfés-lo", "Torna'l a aplicar", "Còpia /
  Guardada 30 dies", "Constructor detectat", "Pàgines bloquejades", "Revocar l'accés"… "web" is masculine
  (*el web*). The WordPress plugin is an *extensió*, and the Claude Desktop file is *l'extensió* too, so
  say "extensió de WordPress" or "Pressley" when it could be confused.
- **es_ES**: *tú*, Spain Spanish ("ordenador", "móvil"). Infinitive for buttons and menu actions
  ("Guardar", "Cancelar", "Continuar"). `«»` quotation marks. *la web*. Plugin = "plugin".
- **fr_FR**: *vous*, infinitive for buttons ("Enregistrer", "Annuler"). Straight apostrophe `'`.
  A no-break space (U+00A0, written ` ` in the JSON) before `: ; ! ?`, inside `« »` and between a
  number and `€`. *modification* (feminine) is the word for "change". Plugin = "extension".
- Never translate: Pressley, Claude, ChatGPT, Gemini, WooCommerce, Elementor, WordPress, MCP, API, HTTPS,
  wp-config.php, constant names, file names, commands.
- WordPress glossary: Posts = Entrades / Entradas / Articles, Pages = Pàgines / Páginas / Pages,
  Media = Mitjans / Medios / Médias, Trash = Paperera / Papelera / Corbeille, Media Library = Biblioteca de
  mitjans / Biblioteca de medios / Médiathèque, Widgets = Ginys / Widgets / Widgets.
