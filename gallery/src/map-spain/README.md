# map-spain

A plugin of the gallery: two maps of Spain for the map component, `pt-map`, which comes with the **Maps** plugin. It has no code of its own, only the shapes.

```html
<pt-map data="sales_by_province" region="province" value="revenue" map="es-provinces" format="money0"></pt-map>
<pt-map data="sales_by_community" region="community" value="revenue" map="es-communities"></pt-map>
```

| Map | Places | Rows name them by |
| --- | --- | --- |
| `es-provinces` | The 52 provinces, Ceuta and Melilla among them | ISO 3166-2 code (`ES-M`), INE number (`28`, `01` or `1`), or name |
| `es-communities` | The 17 autonomous communities, and Ceuta and Melilla | ISO 3166-2 code (`ES-AN`), INE number (`01`), or name |

Names are compared without accents or case, and each place also answers to its other usual names: `A Coruña` or `La Coruña`, `Bizkaia` or `Vizcaya`, `Illes Balears` or `Baleares`, `Catalunya` or `Cataluña`, `Euskadi` or `País Vasco`.

The Canary Islands are drawn south-west of the peninsula, nearer than they are, as maps of Spain usually show them.

Install it from the gallery (an installation admin, in **Administration › Plugins**, or `npm run cli -- plugin install map-spain`) and start the server again. It has nothing to turn on: its maps are there for every team that turned on **Maps** in its settings.

## Where the shapes come from

[Natural Earth](https://www.naturalearthdata.com/) 1:10m states and provinces (version 5.2), which is in the public domain. Each province was taken as it is there, with its ISO 3166-2 code, given the name it officially has today and the INE number, and the Canary Islands were moved 4.5° east and 6.3° north. The communities are the provinces joined. Both were simplified to 15% of their points with [mapshaper](https://github.com/mbloch/mapshaper), keeping every island, and written as TopoJSON.
