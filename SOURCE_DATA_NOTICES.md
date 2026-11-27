# Resource name data

`src/shared/data/mcmod-names.json` contains public project names, English names,
abbreviations and source identifiers collected from MC百科 (https://www.mcmod.cn/)
on 2026-11-11. The original source pages state CC BY-NC-SA 3.0 for publicly
editable content unless otherwise specified:
https://creativecommons.org/licenses/by-nc-sa/3.0/

Source mod entries: `https://www.mcmod.cn/class/<id>.html`
Source modpack entries: `https://www.mcmod.cn/modpack/<id>.html`

Changes: extracted names, omitted entries without Chinese names, removed display
prefixes into a separate abbreviation field, grouped by resource type. Article
text, descriptions and images are not included. Retrieval, counts, schema and
checksums are recorded in `mcmod-names.source.json`.

The source data notice is separate from the AGPL-3.0-only application source
license. The small manually curated names and descriptions in `modNames.ts`
are maintained by Moko Launcher contributors.
