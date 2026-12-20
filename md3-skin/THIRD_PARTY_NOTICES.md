# Third-Party Notices

`md3-skin` (`MD3 Wallpaper`) embeds 135 SVG icon variants across 6 open-source icon libraries inside the `ICON_SETS` block of `index.js` (generated via Iconify batch API and local tooling). All third-party icons retain their respective licenses below.

| Pack ID | Library | License | Upstream Repository |
| :--- | :--- | :--- | :--- |
| `material` | Material Symbols (Google) | Apache-2.0 | https://github.com/google/material-design-icons |
| `phosphor` | Phosphor Icons (Duotone) | MIT | https://github.com/phosphor-icons/core |
| `fluent` | Fluent UI System Icons (Microsoft) | MIT | https://github.com/microsoft/fluentui-system-icons |
| `lucide` | Lucide Icons | ISC | https://github.com/lucide-icons/lucide |
| `mingcute` | MingCute Icon | Apache-2.0 | https://github.com/Richard9394/MingCute |
| `pixel` | Pixelarticons | MIT | https://github.com/halfmage/pixelarticons |

## Regeneration

Icon SVGs are fetched and embedded using the repository tooling:

1. `node tools/fetch-icon-sets.mjs` — fetches the 5 Iconify packs (`ph`, `fluent`, `lucide`, `mingcute`, `pixelarticons`) and combines them with Material Symbols (`tools/md3-icons.json`) into `tools/md3-icon-sets.json`.
2. `node tools/embed-icon-sets.mjs` — embeds the compacted JSON between `// ICON_SETS:BEGIN` and `// ICON_SETS:END` in `local-registry/md3-skin/index.js`.

## License Notes

- **Apache-2.0** (`material`, `mingcute`): Full license text available at https://www.apache.org/licenses/LICENSE-2.0. Icons are normalized to monochrome `viewBox` SVG strings (with `currentColor` replaced by `#000`) for CSS `mask-image` rendering.
- **MIT** (`phosphor`, `fluent`, `pixel`): Full license text available at https://opensource.org/licenses/MIT. For Phosphor Duotone, secondary shape opacity is adjusted from `0.2` to `.34` for visibility over translucent wallpapers.
- **ISC** (`lucide`): Full license text available at https://opensource.org/licenses/ISC.
