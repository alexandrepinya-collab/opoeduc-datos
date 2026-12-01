# OpoEduc · pipeline de packs por comunidad

Proceso de servidor (Node ≥ 20, **sin dependencias**) que construye, para una comunidad autónoma, el *pack* de datos que descarga la app
(`docs/packs-contrato.md`, schema 1): convocatorias del año publicadas en el **BOE** (y en el **BOIB** para Illes Balears) clasificadas por
área, sus **temarios** extraídos de las bases, los **textos legales literales** del BOE consolidado y **preguntas de test** generadas por IA a partir
de esos textos y **verificadas**. Es repetible, reanudable y programable (una vez al mes).

```
packs/manifest.json                       índice (bytes y sha256 reales, counts, cobertura honesta)
packs/<ccaa>/<AAAA.MM>/pack.json          el pack (≤ 10 MB, minificado)
```

## Novedades del 24-nov-2026: búsqueda periódica (semanal desde el 1-dic), pack común de leyes y GitHub

- **Versión diaria** `AAAA.MM.DD` y **ventana móvil de 12 meses** (por defecto `--desde = --hasta − 364 días`).
- **Schema 2** (contrato §10):
  - las leyes **estatales** van al pack común `packs/leyes-estado/<versión>/pack.json`, que solo se republica si cambia una ley (`huella`);
  - el pack de cada comunidad lleva sus leyes autonómicas y `leyesComunes`.
- **Catálogo de leyes:** 82 normas, en `lib/leyes.mjs` (base) y `lib/leyes-catalogo-ampliado.mjs`, más 24 de reserva. Se verifican contra la API del BOE en cada ejecución.
- **Formato oficial del examen** (`lib/examen.mjs`): se guarda en `oposiciones[].examen`, solo con lo que las bases dicen de forma inequívoca.
- **Estado que se conserva** (`pipeline/datos/`):
  - `preguntas-banco.json`: banco acumulado. En cada ejecución solo se gasta IA en artículos sin pregunta; si un artículo cambia de texto, su pregunta se retira.
  - `areas-ia.json`: el área que la IA asignó a cada convocatoria ambigua.
- **Nube (GitHub):**
  - `github/datos-semanales.yml` es la tarea SEMANAL (lunes por la mañana; el propietario la pidió semanal el 1-dic-2026) del repositorio público de datos;
  - `github/recuperar-publicado.mjs`: si GitHub ha borrado la caché (no se usa en 7 días), recupera de GitHub Pages lo ya publicado, para que el pack común de leyes no cambie de versión si ninguna ley ha cambiado;
  - `github/preparar-repo-datos.mjs` monta ese repositorio en local y revisa que no lleve claves ni correos;
  - `preparar-web.mjs` prepara la carpeta para GitHub Pages: el manifest y solo los packs publicados.
- **Sin claves de IA** todo funciona igual; solo no se crean preguntas nuevas.

## Ejecutarlo cada mes (comando exacto)

```bash
cd OpoEduc                                       # la carpeta del proyecto
pipeline/run-monthly.sh illes-balears            # varias: pipeline/run-monthly.sh illes-balears madrid
# equivale a:
node --env-file=.env pipeline/build.mjs --ccaa illes-balears --desde 2026-01-01 --hasta $(date +%F) --max-llm-calls 800 --max-preguntas 150
node pipeline/validate.mjs packs/manifest.json   # build ya valida siempre antes de publicar; esto es la comprobación final
```

`run-monthly.sh` no está programado (lo lanzas tú o un `launchd`/`cron`; p. ej. el día 2 de cada mes: `0 4 2 * * cd …/OpoEduc && pipeline/run-monthly.sh illes-balears`).
Solo toma un candado (`pipeline/work/.lock`) para que no se pisen dos ejecuciones. Las claves se leen **solo** de `.env` vía `node --env-file=.env`
(`GROQ_API_KEY`, opcional `OPENROUTER_API_KEY`); nunca se escriben en logs, caché, packs ni tests. Sin claves el pack sale igual, sin preguntas nuevas.

### Banderas de `build.mjs`

| bandera | por defecto | qué hace |
|---|---|---|
| `--ccaa <id>` | (obligatoria) | uno de los 19 ids del contrato (§2) |
| `--desde / --hasta AAAA-MM-DD` | 1 de enero del año de `--hasta` / hoy | ventana de publicación |
| `--max-llm-calls N` | 300 (`run-monthly.sh`: 800) | **tope duro** de peticiones HTTP a la IA por ejecución (cuenta también `/models` y los 429); al agotarse se para limpio |
| `--max-preguntas N` | 150 | objetivo de preguntas **verificadas** (`0` = sin preguntas) |
| `--max-por-ley N` | 12 | tope de preguntas por ley (las leyes más citadas por los temarios del pack se atienden primero) |
| `--verificador fragmento\|base` | fragmento | `fragmento`: el verificador debe **citar** el pasaje del texto que respalda su elección y el código lo comprueba; `base`: solo letra |
| `--solo <etapa>` | todas | `sumarios · clasificar · detalle · temarios · leyes · preguntas · empaquetar` (usa lo que dejaron las anteriores en `pipeline/work/<ccaa>/`) |
| `--dry` | no | no publica nada y **no llama a la IA** (solo lee BOE/BOIB o caché y enseña el resumen) |
| `--offline` | no | solo caché de disco (reproducir una ejecución sin red) |
| `--no-boib` | no | omite el adaptador autonómico |
| `--version AAAA.MM` | mes de `--hasta` | carpeta del pack |
| `--leyes-max-bytes` | 8 MB | tope de texto legal en el pack; además manda el límite total de 10 MB (lo que ocupan oposiciones+temarios+preguntas se descuenta). Las leyes entran **completas y por prioridad** (núcleo primero); una que no cabe no entra a medias, salvo los artículos citados por temarios/preguntas |
| `--incluir-bolsas` | no | incluye las bolsas de trabajo del BOIB (`borsa de treball`); por defecto se excluyen porque no son oposiciones |

## Etapas

1. **sumarios** — `GET /datosabiertos/api/boe/sumario/AAAAMMDD` (JSON) de cada día de la ventana; `normalizeSumario` aplana *diario → sección → departamento → epígrafe → ítem*
   (cada nivel puede venir como objeto **o** lista). Secciones **II.B, III y V.B**. Para Illes Balears, además, el adaptador **BOIB** recorre calendario mensual → boletín →
   «Secció II · Subsecció segona. Oposicions i concursos» (también 75 días antes de `--desde`: las bases que cita una convocatoria del BOE son de un BOIB anterior).
2. **clasificar** — solo *convocatorias de acceso* (oposición, concurso-oposición, concurso de acceso a plazas docentes universitarias; se excluyen libres designaciones, concursos de traslado y actos de trámite).
   Ámbito: `estado` (entra en **todos** los packs) · `ccaa` · `local` · `otro`; comunidad por la **provincia entre paréntesis** del título («Ayuntamiento de Calvià (Illes Balears)»), el departamento autonómico, o
   la universidad. Si no se puede saber con certeza → `ccaa: null` y **no entra** en packs autonómicos (se cuenta en el resumen). Sin LLM para esto.
3. **detalle** — descarga cada documento (BOE `xml.php?id=…`, BOIB HTML) y extrae **literalmente**: plazas, grupo (solo si es único), plazo (días hábiles/naturales o fechas explícitas), nota «Bases de la convocatoria en: BOIB núm. N, de …»,
   `puesto` (nombre corto de la plaza/cuerpo, por reglas sobre el anuncio, las notas o el título; se comprueba que aparece literal en la fuente; si no, `null`), `grupo` (castellano y catalán: «subgrup C1», «Grupo A, Subgrupo A1»; en documentos largos solo si es único; si no figura, se deriva de la escala/subescala —`grupoPor:"escala"`—) y
   área por reglas (departamento + epígrafe + descripción de la plaza) y las secuencias «Tema N.» del programa. Lo desconocido es `null`. `hasta` se calcula solo cuando el plazo cuenta desde la publicación en el mismo boletín;
   en días hábiles se excluyen sábados, domingos y festivos **nacionales** y se marca `plazoSolicitudes.aproximado:true`. Las convocatorias locales del BOE se **enlazan con sus bases del BOIB** (mismo ente + fecha/número + plaza).
4. **temarios** — temas extraídos de las bases (determinista, **no IA**: `extraidoPorIA:false`). `verificado:true` solo si un segundo paso comprueba que cada título aparece en el texto de origen y la numeración crece. Programas idénticos
   de varias convocatorias comparten temario. Cada tema se enlaza con las leyes del catálogo que **su título** cita.
5. **leyes** — legislación consolidada (`/legislacion-consolidada/id/<BOE-A-…>/metadatos` y `/texto`, **una vez** y cacheada). El id de cada ley se **verifica** contra su título oficial; se usa la versión vigente de cada bloque, sin notas
   editoriales, sin artículos derogados. Núcleo: CE, Ley 39/2015, Ley 40/2015, TREBEP, Estatut IB (LO 1/2007), LRBRL, LO 3/2007, LOPDGDD, LCSP + las que citen los temarios (catálogo en `lib/leyes.mjs`).
6. **preguntas** — IA (Groq → OpenRouter `:free`) genera 1 pregunta por artículo **solo desde el texto literal**; entra en el pack únicamente si pasa: opciones distintas · reglas de calidad **por código** (la correcta no supera en > 25 % la mediana de los distractores; sin distractores absolutos/absurdos, negaciones triviales, opciones desproporcionadas ni «todas/ninguna»; sin preguntas de fechas de reforma, entrada en vigor o «última actualización»; artículos con notas de vigencia fuera) ·
   la justificación cita el artículo y un fragmento `«…»` **literal** · un **verificador independiente (otro modelo, que no ve la clave)** elige la misma opción **y cita un pasaje literal del texto que contenga las cifras de la opción elegida** · `fuente.leyId` existe. Cuotas de variedad: «correcta = la más larga» ≲ 35 %, «Según el art. X» ≲ 38 %, ≤ 12 por ley. Tras verificar, el orden de las opciones se baraja de forma determinista (semilla = id) repartiendo la correcta por igual entre A–D. El **nivel** se deriva por heurística del contenido (plazos/cifras, opciones parecidas, excepciones, longitud), no de la etiqueta del LLM. Se mide y se informa cada rechazo.
7. **empaquetar** — áreas con IA solo para lo que las reglas no resuelven (en lote), ensamblado, **`validate.mjs` siempre**, escritura **atómica** de `pack.json` y `manifest.json` (si el manifest no valida se revierte el pack nuevo).

## Reanudación y caché

* `pipeline/cache/http/` (gzip, por hash de URL) — nada del BOE/BOIB se pide dos veces (también los 404 de domingos). `pipeline/cache/llm/` — cada petición a la IA por hash de su contenido (**sin cabeceras ni claves**).
* Si se corta (red, cuota diaria de Groq, `--max-llm-calls`), **relanza el mismo comando**: lo hecho sale de caché y solo se pide lo pendiente.
* `pipeline/work/<ccaa>/*.json` — salida de cada etapa (permite `--solo`).
* Para forzar datos nuevos de un día ya cacheado (p. ej. un sumario corregido) borra su entrada de `pipeline/cache/http`. El mes en curso del BOIB caduca a las 12 h.

## Añadir una comunidad

1. **Solo BOE** (ya funciona para las 19): `pipeline/run-monthly.sh madrid`. Las convocatorias estatales entran siempre; las locales/autonómicas del BOE se asignan por provincia/departamento/universidad (`lib/ccaa.mjs`).
   Cobertura honesta: `boletinAutonomico:"ninguna"`.
2. **Con boletín autonómico**: crea `pipeline/sources/<id>.mjs` con la misma interfaz que `boib.mjs`:
   ```js
   export const id = 'bop-madrid', nombre = '…', url = '…', ccaaSoportadas = ['madrid'];
   export async function fetchConvocatorias({ desde, hasta, fetcher, log, hoy }) { return { items: [/* normalizados */], cobertura: '…', errores: [] }; }
   export async function fetchDocumento({ fetcher, item }) { return { meta, notas: [], parrafos: [{cls,txt}], texto }; }
   ```
   Los `items` llevan el formato de `normalizeSumario` (`identificador, titulo, fecha, seccion, departamento, urlHtml, urlPdf…`) más `fuenteId`. Regístralo en `lib/etapas.mjs` (`ADAPTADORES`, `adaptadoresDe`) y añade su filtro de convocatorias (como `esCandidataAcceso`).
3. **Estatuto de autonomía propio**: añadirlo a `CATALOGO_LEYES` (con `ccaa`, `nucleo:true` y `check` = regex del título oficial: el pipeline lo verifica en cada ejecución). Hoy solo está el de Illes Balears.
4. Añade fixtures y tests (`pipeline/test/`).

## Veracidad (resumen del contrato §5)

Campos de `oposiciones` literales del BOE/BOIB o `null`/`"desconocido"` · `leyes[].texto` literal del BOE · temarios solo extraídos de las bases (si no hay → `temarioId:null`) · preguntas solo desde `leyes[].texto` y solo con `verificada:true` ·
cobertura honesta en `fuentes[]` y en el manifest. `validate.mjs` **rechaza** un pack con preguntas sin verificar, referencias rotas, duplicados, HTML en las leyes o > 10 MB.

## Límites conocidos

* El BOE de las convocatorias **locales** es un extracto: el temario está en las bases del boletín provincial/autonómico. Solo el BOIB está implementado; para el resto de provincias esas convocatorias salen **sin temario** (`temarioId:null`).
* BOIB: solo la sección II.B; hay entes que publican bases como anuncio (V) o disposición (III) y no se ven. Las *bolsas de trabajo* se incluyen (`modalidad:"bolsa"`) para que la app decida si las muestra.
* `estado`: `abierta/cerrada` solo cuando el plazo es calculable; en cualquier otro caso `desconocido`. Nunca se infiere `resuelta` (no se cruzan los actos posteriores todavía).
* `grupo`: solo ≈ 36 % de las convocatorias lo traen (150 literal + 87 derivado de la escala). En las bases estatales largas aparecen varios grupos (promoción interna, titulaciones) y no se arriesga; en laborales hay «grupo profesional» sin equivalencia A1–E. `puesto`: ≈ 79 % (89 % en locales); `null` en rectificaciones de bases, ofertas con muchas plazas sin detallar y textos sin nombre de plaza.
* Plazos en días hábiles: festivos autonómicos/locales no se conocen → `aproximado:true` y ±5 días de margen a `desconocido`.
* Temarios en formatos raros (tablas, sin la palabra «Tema», varios programas con numeración corrida) pueden no extraerse → `temarioId:null`. No hay relleno con IA a propósito.
* Normas que numeran sus artículos en letra («Artículo primero», p. ej. LO 2/1986) no se parsean: están fuera del catálogo.
* `leyes` incluye los artículos «precepto» (no disposiciones adicionales/transitorias/finales) y quita notas de pie editoriales.
* Groq cambia sus modelos (`llama-3.3-70b-versatile` ya no existe a nov-2026): el cliente descubre los vigentes con `/models` y cae al siguiente si uno se queda sin cuota diaria.
* El verificador comprueba la pregunta contra el texto, no contra el Derecho vigente fuera de ese texto; la app lo dice («revisa el texto oficial»).

## Resultado y coste observados (primera ejecución real, illes-balears, 2026-01-01 → 2026-11-06)

| etapa | tiempo | peticiones |
|---|---|---|
| sumarios BOE (310 días) | 4,5 min | 310 (268 boletines, 42 días sin BOE) |
| BOIB (12 meses + 165 boletines + sección II) | 4 min | 344 |
| documentos (1 084 → 744 tras afinar filtros) | 11,7 min | 1 084 |
| leyes consolidadas (18) | 40 s | ≈ 37 |
| 60 preguntas verificadas | 6–7 min | 130–149 llamadas a Groq (gpt-oss-120b genera, qwen3.8-27b verifica) |
| áreas ambiguas con IA (101–135 títulos, lotes de 25) | ≈ 2 min | 5–13 llamadas |
| **primera ejecución completa** | **≈ 30 min** | caché en disco: `cache/http` 31 MB · `work/` 19 MB · `cache/llm` < 1 MB |

Una **ejecución mensual** posterior solo descarga los días/boletines/documentos nuevos (≈ 22 días de BOE + ≈ 12 boletines BOIB + ≈ 100 documentos): **3–5 min** y 0 llamadas a la IA si no cambian los artículos elegidos. Coste en dinero: **0 €** (Groq capa gratuita; OpenRouter no hizo falta).
El pack resultante (pasada de calidad, 10-nov-2026): 661 oposiciones (394 BOE + 267 BOIB) · 432 temarios (13 163 temas, todos extraídos de las bases) · 3 102 artículos de 18 leyes (todas completas, LCSP incluida) · 150 preguntas verificadas · 9,35 MB (límite 10 MB). Las 150 preguntas costaron ≈ 600 llamadas a Groq/OpenRouter `:free` en total (265 generadas, 115 rechazadas por las reglas de calidad) repartidas en varias horas por el ritmo de la capa gratuita.

## Herramientas de calidad

```bash
node pipeline/qa-preguntas.mjs packs/illes-balears/2026.11/pack.json      # sesgo de longitud/posición, % «Según el art.», fechas, absurdos, nivel, preguntas por ley
node --env-file=.env pipeline/control-negativo.mjs --pack packs/illes-balears/2026.11/pack.json --n 30   # control negativo del verificador
```
El control negativo mide cuántas preguntas con la clave mal puesta aprueba el verificador: (A) clave incorrecta a propósito; (B) la opción correcta sustituida por una afirmación **falsa plausible** (la respuesta correcta pasa a ser «ninguna»). Resultados en `pipeline/work/<ccaa>/control-negativo-<modo>.json`.

## Tests

```bash
node --test "pipeline/test/*.test.mjs"    # offline: sin red ni claves (fixtures grabadas en pipeline/test/fixtures)
node --test "ai/test/*.test.mjs"          # los de la capa de IA de la app siguen en verde
node pipeline/validate.mjs packs/manifest.json packs/illes-balears/*/pack.json
```

## Estructura

```
pipeline/build.mjs · validate.mjs · run-monthly.sh
pipeline/lib/    util · http (caché+ritmo) · llm (Groq/OpenRouter, caché, presupuesto) · ccaa · convocatorias · temario · leyes · preguntas · etapas · pack
pipeline/sources/ boe.mjs · boib.mjs        (adaptadores)
pipeline/test/    *.test.mjs · fixtures/
pipeline/cache/ · work/ · logs/             (generados; borrables, no se versionan ni se sirven)
```

## Estructura de las leyes (17-nov-2026)
`parseLeyXml` guarda bajo qué títulos/capítulos/secciones está cada artículo (rótulos literales del BOE) y el pack los publica en formato compacto: `estructuras[boeId]` + `leyes[].ubicacion` (ver `docs/packs-contrato.md`). Para un pack ya publicado:

    node pipeline/anadir-estructura.mjs --ccaa illes-balears --version 2026.11 [--dry]

Usa solo la caché (`pipeline/cache/http`), comprueba artículo por artículo que el texto coincide con el XML y publica con `publicarPack` (valida pack y manifest). La detección de leyes en los títulos de los temas ya no toma por la Constitución el «CE» de «Reglamento (CE)», «Directiva …/CE» ni la «Constitución Europea» (misma regla que la app: `ceEnTitulo` de `ai/opoai-packs.js`).

