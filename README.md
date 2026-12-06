# Dactilo: traductor en vivo al Alfabeto Manual Argentino (LSA)

Escribí o dictá cualquier texto en español y miralo al instante deletreado con las señas del **Alfabeto Manual Argentino** oficial de la Confederación Argentina de Sordos (CAS, 2022).

## Uso

```bash
npm install
npm run dev        # servidor de desarrollo
npm test           # pruebas unitarias (Vitest)
npm run build      # build de producción en dist/
node scripts/e2e.mjs http://localhost:5173/ screenshots   # pruebas E2E + capturas (Playwright)
```

## Cómo se construyó la base de señas

1. `source/cas.pdf`: lámina oficial descargada de https://cas.org.ar/alfabeto-manual-argentino/
2. `npm run extract` (`scripts/extract_signs.py`, requiere `pymupdf pillow numpy`): rasteriza el PDF, detecta la grilla 6×5 por proyección de los anillos celestes y recorta cada seña en `src/assets/signs/*.webp`. Las imágenes se incrustan en el bundle como data URI (`?inline`), así la app funciona aunque un proxy bloquee las peticiones de imágenes. La celda de la V se divide en dos variantes. `source/contact_sheet.png` permite revisar cada recorte a ojo.

> Los videos de YouTube (TV Pública, Diputados TV, CNSordos) se usan como **referencia insertada**: no se pueden descargar y los intérpretes de noticieros usan señas léxicas, no deletreo.

## Reglas de deletreo

- Las tildes y la diéresis se ignoran. La **Ñ** tiene seña propia.
- **CH** tiene seña propia. **LL** y **RR** se deletrean como letras dobles.
- **V**: variante 1 (por defecto) o 2 (regional).
- Los números y los signos se muestran como texto, sin seña.

## Publicación web gratuita (acceso libre)

La aplicación compila a archivos 100 % estáticos en `dist/` (con rutas relativas y todas las imágenes incrustadas) e incluye soporte **PWA** (`manifest.webmanifest` + `sw.js`) para instalarse y usarse sin conexión tras la primera visita.

- **GitHub Pages (automático):** el repositorio incluye [.github/workflows/deploy.yml](.github/workflows/deploy.yml). Al subir a la rama `main` y activar *Settings → Pages → Source: GitHub Actions*, la página queda publicada automáticamente en `https://<usuario>.github.io/<repo>/`.
- **Cloudflare Pages / Netlify / Vercel:** conectar el repositorio (comando de build `npm run build`, directorio `dist`) o subir directamente la carpeta `dist/` en Netlify Drop.

## Créditos y licencia

- **Código fuente:** licencia [MIT](LICENSE).
- **Ilustraciones:** © CAS – Departamento de LSA – Señario (2022), disponibles en https://cas.org.ar/alfabeto-manual-argentino/. No están cubiertas por la licencia MIT y se reproducen únicamente con fines educativos, de acceso libre y sin fines de lucro, manteniendo la atribución.
- El deletreo manual **no** equivale a la Lengua de Señas Argentina, que es una lengua completa.
