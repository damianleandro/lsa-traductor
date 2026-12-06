// Verificación end-to-end con Playwright: flujo de traducción, reproductor,
// variantes, diálogo, videos, URL compartible y capturas (escritorio y móvil).
// Uso: node scripts/e2e.mjs [URL] [carpeta-de-capturas]
import { chromium } from 'playwright';
import fs from 'node:fs';

const URL_BASE = process.argv[2] ?? 'http://localhost:5173/';
const OUT = process.argv[3] ?? 'screenshots';
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? '✅' : '❌'} ${name}${extra ? ` — ${extra}` : ''}`); };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/ytimg|youtube|fonts/.test(m.text())) errors.push(m.text()); });
const failed404 = [];
page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(URL_BASE)) failed404.push(r.url()); });

await page.goto(URL_BASE, { waitUntil: 'networkidle' });
await page.screenshot({ path: `${OUT}/01_inicio.png` });
check('Estado vacío visible', await page.locator('#stage-card[data-state="empty"]').count() === 1);

// Escritura en vivo
await page.locator('#input-text').pressSequentially('Hola che', { delay: 40 });
await page.waitForTimeout(300);
const tiles = await page.locator('#strip .sign-tile').count();
check('Tira en vivo: "Hola che" → 6 señas (H,O,L,A,CH,E)', tiles === 6, `tiles=${tiles}`);
check('Contador de señas', (await page.locator('#char-count').textContent()).trim() === '6 señas');
check('Escenario sigue la última letra escrita (E)', (await page.locator('#stage-letter').textContent()) === 'E');
const labels = await page.locator('#strip .sign-tile span').allTextContents();
check('Dígrafo CH con seña propia', labels.includes('CH'), labels.join(','));
await page.screenshot({ path: `${OUT}/02_escritura_en_vivo.png` });

// Imágenes cargadas
const broken = await page.$$eval('#strip img', (imgs) => imgs.filter((i) => !i.complete || i.naturalWidth === 0).length);
check('Todas las imágenes de la tira cargan', broken === 0);

// Reproductor
await page.locator('#input-text').fill('');
await page.locator('[data-example="Ñandú y chocolate"]').click();
await page.waitForTimeout(150);
check('Ejemplo inicia reproducción', (await page.locator('#btn-play').getAttribute('data-playing')) === 'true');
await page.waitForTimeout(900);
await page.screenshot({ path: `${OUT}/03_reproduciendo.png` });
const mark = await page.locator('#readout mark').textContent();
check('Resaltado de la letra actual en el texto', !!mark, `mark="${mark}"`);
await page.locator('#btn-play').click();
check('Pausa', (await page.locator('#btn-play').getAttribute('data-playing')) === 'false');

// Navegación
await page.locator('#strip .sign-tile').first().click();
check('Clic en seña de la tira → escenario Ñ', (await page.locator('#stage-letter').textContent()) === 'Ñ');
await page.locator('#btn-next').click();
check('Botón siguiente → A', (await page.locator('#stage-letter').textContent()) === 'A');
await page.keyboard.press('Escape');
await page.locator('body').click({ position: { x: 5, y: 500 } });
await page.keyboard.press('ArrowRight');
check('Atajo de teclado → N', (await page.locator('#stage-letter').textContent()) === 'N');

// Variante V
await page.locator('#input-text').fill('Valentina');
await page.locator('#input-text').dispatchEvent('input');
await page.locator('label[for="vvar-2"]').click();
await page.waitForTimeout(200);
const vkey = await page.locator('#strip .sign-tile').first().getAttribute('data-key');
check('Variante 2 de V aplicada', vkey === 'v2', vkey);
await page.waitForTimeout(500);
check('URL compartible incluye texto y variante', /t=Valentina/.test(page.url()) && /v=2/.test(page.url()), page.url());

// Números / signos
await page.locator('#input-text').fill('¡Año 2026!');
await page.locator('#input-text').dispatchEvent('input');
await page.waitForTimeout(200);
const raws = await page.locator('#strip .sign-tile.is-raw').count();
check('Números y signos sin seña (raw)', raws === 6, `raw=${raws}`);
await page.screenshot({ path: `${OUT}/04_numeros_signos.png` });

// Alfabeto
await page.locator('#alfabeto').scrollIntoViewIfNeeded();
const cards = await page.locator('.alpha-card').count();
check('Grilla del alfabeto con 28 señas', cards === 28, `cards=${cards}`);
await page.waitForTimeout(600);
await page.locator('#alfabeto').screenshot({ path: `${OUT}/05_alfabeto.png` });
await page.locator('#alpha-v').click();
await page.waitForTimeout(400);
check('Diálogo V muestra 2 variantes', (await page.locator('#dialog-imgs img').count()) === 2);
await page.screenshot({ path: `${OUT}/06_dialogo_v.png` });
await page.locator('#dialog-use').click();
check('“Agregar al texto” suma la letra', (await page.locator('#input-text').inputValue()).endsWith('V'));

// Videos
await page.locator('#contexto').scrollIntoViewIfNeeded();
check('Galería con 6 videos', (await page.locator('.video-card').count()) === 6);
await page.waitForTimeout(1200);
await page.locator('#contexto').screenshot({ path: `${OUT}/07_videos.png` });
await page.locator('.video-poster').first().click();
check('Clic en video inserta iframe de YouTube', (await page.locator('.video-frame iframe').count()) === 1);

// Carga desde URL compartida
const p2 = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await p2.goto(`${URL_BASE}?t=${encodeURIComponent('Buenos días')}&v=2`, { waitUntil: 'networkidle' });
check('Abrir enlace compartido restaura el texto', (await p2.locator('#input-text').inputValue()) === 'Buenos días');
await p2.close();

// Imágenes bloqueadas (simula el proxy de la vista previa del usuario)
const blk = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
let blockedCount = 0;
await blk.route('**/*', (r) => {
  if (r.request().resourceType() === 'image') { blockedCount++; return r.abort(); }
  return r.continue();
});
await blk.goto(`${URL_BASE}?t=${encodeURIComponent('Hola che')}`, { waitUntil: 'networkidle' });
await blk.waitForTimeout(400);
const imgState = await blk.$$eval('#strip img, .alpha-card img, .video-poster img, #stage-img', (imgs) => ({
  total: imgs.length,
  ok: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
}));
check('Con peticiones de imagen bloqueadas, todas las imágenes se ven', imgState.total > 0 && imgState.ok === imgState.total, `${imgState.ok}/${imgState.total}, peticiones bloqueadas=${blockedCount}`);
await blk.locator('#alfabeto').scrollIntoViewIfNeeded();
await blk.waitForTimeout(300);
await blk.locator('#alfabeto').screenshot({ path: `${OUT}/05_alfabeto.png` });
await blk.locator('#contexto').scrollIntoViewIfNeeded();
await blk.waitForTimeout(300);
await blk.locator('#contexto').screenshot({ path: `${OUT}/07_videos.png` });
await blk.locator('#chart-open').click();
await blk.waitForFunction(() => document.querySelector('#chart-img').naturalWidth > 0, null, { timeout: 5000 }).catch(() => {});
check('Diálogo con la lámina oficial completa', await blk.$eval('#chart-img', (i) => i.naturalWidth > 0));
await blk.screenshot({ path: `${OUT}/09_lamina.png` });
await blk.close();

// Móvil
const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await m.goto(`${URL_BASE}?t=${encodeURIComponent('Hola, ¿cómo estás?')}`, { waitUntil: 'networkidle' });
await m.waitForTimeout(500);
await m.screenshot({ path: `${OUT}/08_movil.png`, fullPage: false });
const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
check('Móvil sin desbordamiento horizontal', !overflow);
await m.close();

check('Sin errores de JavaScript', errors.length === 0, errors.join(' | '));
check('Sin recursos locales 404', failed404.length === 0, failed404.join(' | '));

await browser.close();
const failedCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failedCount}/${results.length} verificaciones OK`);
process.exit(failedCount ? 1 : 0);
