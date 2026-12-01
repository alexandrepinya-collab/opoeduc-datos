# OpoEduc · datos

Datos públicos que usa la app OpoEduc para preparar oposiciones en España:
- **Convocatorias de acceso** del BOE y de los boletines autonómicos (hoy, el BOIB).
- **Temarios** sacados de las bases.
- **Texto literal de las leyes**, de la legislación consolidada del BOE.
- **Preguntas tipo test** generadas por IA a partir de ese texto y verificadas.

Una tarea de GitHub Actions (`.github/workflows/datos-semanales.yml`) lo rehace **cada lunes** y lo publica en GitHub Pages
(`packs/manifest.json` y los packs que lista). El formato está descrito en el contrato de packs del proyecto (schema 1 y 2).

- Sin claves de IA funciona igual; solo no se crean preguntas nuevas.
- Las claves van como *secrets* del repositorio (`GROQ_API_KEY`, `OPENROUTER_API_KEY`), nunca en el código.
- Variables opcionales del repositorio: `COMUNIDADES` (por defecto `illes-balears`) y `MAX_LLM_CALLS` (por defecto 60 por ejecución).

Fuentes: BOE (datos abiertos) y BOIB. Los textos legales son los oficiales, sin modificar.
