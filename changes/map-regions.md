---
section: Components
upgrade: false
---
**Maps by region.** `pt-map` draws the regions inside a country as well as the countries of the world, with a new `map` attribute: `world`, or a map from a plugin of regions installed, which every team gets without turning it on. The gallery has the first one, `map-spain`, with Spain's provinces (`es-provinces`) and autonomous communities (`es-communities`), found by ISO code, INE number or any of their usual names. A map keeps its proportions now, and a page loads its shapes only when it draws one: the world's 100 KB left the plugin's script. Plugins can carry such data files (`files` in the manifest, contract 3), which their components read with `ctx.file(name)`.
