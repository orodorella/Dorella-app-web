// Mediciones de rendimiento de la tienda web (SOLO contra un entorno local aislado con datos ficticios).
// Uso: BASE=http://localhost:3502 SLUGS=joyas-ana-tienda,tienda-grande RUNS=8 OUT=e2e/resultados/antes.json node e2e/rendimiento.mjs
import { chromium, devices } from '@playwright/test';
import fs from 'node:fs';
import sharp from 'sharp';

const BASE = process.env.BASE || 'http://localhost:3502';
const SLUGS = (process.env.SLUGS || 'joyas-ana-tienda,tienda-grande').split(',');
const RUNS = +(process.env.RUNS || 8);
const OUT = process.env.OUT || 'e2e/resultados/rendimiento.json';
const PERFILES = {
  escritorio: { opts: { viewport: { width: 1440, height: 900 } }, net: { latency: 20, down: 10_000_000, up: 5_000_000 }, cpu: 1 },
  movil: { opts: { ...devices['Pixel 7'] }, net: { latency: 150, down: 1.6e6 / 8, up: 750e3 / 8 }, cpu: 4 }, // 4G rápido + CPU 4× más lenta
};

// Emula /cdn-cgi/image/ (solo cuando la web se construyó con NEXT_PUBLIC_TIENDA_IMG_RESIZE=1): redimensiona de verdad con sharp
// y responde como el borde de Cloudflare (public, max-age=14400, ~90 ms). Los originales se descargan una vez y se guardan.
const originales = new Map(); const variantes = new Map();
async function emularCdnCgi(ctx, net) {
  // Las respuestas que Playwright simula no pasan por la limitación de red de CDP: se modela aquí el mismo ancho de banda
  // compartido y la misma latencia del perfil (sin ser más favorable que la red real).
  let libre = 0;
  await ctx.route('**/cdn-cgi/image/**', async (route) => {
    const u = route.request().url(); const m = u.match(/cdn-cgi\/image\/width=(\d+),quality=(\d+),format=auto\/(https?:\/\/.+)$/);
    if (!m) return route.abort();
    const key = `${m[1]}|${m[2]}|${m[3]}`;
    if (!variantes.has(key)) {
      if (!originales.has(m[3])) originales.set(m[3], Buffer.from(await (await fetch(m[3])).arrayBuffer()));
      variantes.set(key, await sharp(originales.get(m[3])).resize({ width: +m[1], withoutEnlargement: true }).webp({ quality: +m[2] }).toBuffer());
    }
    const body = variantes.get(key); const ahora = Date.now(); const ini = Math.max(ahora, libre); libre = ini + (body.length / net.down) * 1000;
    await new Promise((r) => setTimeout(r, Math.max(0, libre - ahora) + net.latency + 90));
    await route.fulfill({ status: 200, contentType: 'image/webp', headers: { 'cache-control': 'public, max-age=14400' }, body: variantes.get(key) });
  });
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };

/** Ejecuta en la página: marca t0, hace la acción y espera la condición; devuelve ms. */
const medir = (page, action, cond, timeout = 30000) => page.evaluate(async ({ action, cond, timeout }) => {
  const t0 = performance.now();
  // eslint-disable-next-line no-new-func
  new Function(action)();
  const test = new Function(`return (${cond})`);
  return await new Promise((res) => { const tick = () => { if (test()) return res(performance.now() - t0); if (performance.now() - t0 > timeout) return res(-1); requestAnimationFrame(tick); }; tick(); });
}, { action, cond, timeout });

async function run(browser, perfil, slug) {
  const P = PERFILES[perfil];
  const ctx = await browser.newContext({ ...P.opts, locale: 'es-CO' });
  if (process.env.EMULAR_CDN === '1') await emularCdnCgi(ctx, P.net);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: P.net.latency, downloadThroughput: P.net.down, uploadThroughput: P.net.up });
  if (P.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: P.cpu });
  const bytes = { total: 0, js: 0, img: 0, html: 0, n: 0, nImg: 0 }; const types = new Map(); const reqs = [];
  cdp.on('Network.responseReceived', (e) => types.set(e.requestId, { type: e.type, url: e.response.url }));
  cdp.on('Network.loadingFinished', (e) => { const t = types.get(e.requestId); const b = e.encodedDataLength; bytes.total += b; bytes.n++; if (t?.type === 'Script') bytes.js += b; if (t?.type === 'Image') { bytes.img += b; bytes.nImg++; } if (t?.type === 'Document') bytes.html += b; reqs.push(t?.url); });
  const errors = []; page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 200)); }); page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 200)));

  const r = {};
  // 1) Carga inicial en frío
  const t0 = Date.now();
  await page.goto(`${BASE}/c/${slug}`, { waitUntil: 'commit' });
  await page.waitForSelector('[data-testid=tienda-card]', { timeout: 60000 });
  r.tarjetas_visibles_ms = Date.now() - t0;
  r.hidratado_ms = await page.evaluate(() => new Promise((res) => { const t = () => { const el = document.querySelector('[data-testid=tienda-card] a'); if (el && Object.keys(el).some((k) => k.startsWith('__reactProps'))) return res(performance.now()); requestAnimationFrame(t); }; t(); }));
  await page.waitForLoadState('load');
  const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const lcp = new Promise((res) => new PerformanceObserver((l) => res(l.getEntries().at(-1).startTime)).observe({ type: 'largest-contentful-paint', buffered: true })); return Promise.race([lcp, new Promise((r) => setTimeout(() => r(null), 500))]).then((l) => ({ ttfb: n.responseStart, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null, lcp: l, load: n.loadEventEnd })); });
  Object.assign(r, { ttfb_ms: nav.ttfb, fcp_ms: nav.fcp, lcp_ms: nav.lcp, load_ms: nav.load });
  await page.waitForTimeout(800);
  r.kb_total = Math.round(bytes.total / 1024); r.kb_js = Math.round(bytes.js / 1024); r.kb_img = Math.round(bytes.img / 1024); r.kb_html = Math.round(bytes.html / 1024); r.peticiones = bytes.n; r.imagenes = bytes.nImg;
  r.dom_nodos = await page.evaluate(() => document.getElementsByTagName('*').length);
  const nombre = await page.evaluate(() => document.querySelector('[data-testid=tienda-card] h3').textContent);

  // 2) Clic en un producto → ficha visible y con foto cargada
  const antes = bytes.n; const reqIni = reqs.length;
  const f = await page.evaluate(async (nombre) => {
    const t0 = performance.now(); let visible = -1, foto = -1;
    document.querySelector('[data-testid=tienda-card] a').click();
    await new Promise((res) => { const t = () => {
      const h = document.querySelector('h1')?.textContent === nombre && !!document.querySelector('[data-testid=tienda-whatsapp]');
      if (h && visible < 0) visible = performance.now() - t0;
      const i = document.querySelector('[data-testid=tienda-galeria] img');
      if (h && i?.complete && i.naturalWidth > 0 && foto < 0) foto = performance.now() - t0;
      if ((visible >= 0 && foto >= 0) || performance.now() - t0 > 30000) return res();
      requestAnimationFrame(t); }; t(); });
    return { visible, foto };
  }, nombre);
  r.ficha_visible_ms = f.visible; r.ficha_foto_ms = f.foto; r.ficha_interactiva_ms = f.visible;
  r.ficha_peticiones = bytes.n - antes; r.ficha_hacia_servidor = reqs.slice(reqIni).filter((u) => u && /\/c\/|_rsc|api\//.test(u)).length;
  await page.waitForTimeout(600);

  // 3) Volver al catálogo
  r.volver_ms = await (async () => { const t0 = Date.now(); await page.goBack(); await page.waitForSelector('[data-testid=tienda-hero]', { timeout: 30000 }); await page.waitForSelector('[data-testid=tienda-card]'); return Date.now() - t0; })();
  await page.waitForTimeout(400);

  // 4) Cambio de categoría
  const cat = await page.evaluate(() => document.querySelector('[data-testid=tienda-categorias] a span.block')?.textContent);
  r.categoria_ms = await medir(page, `document.querySelector('[data-testid=tienda-categorias] a').click()`, `document.querySelector('h1')?.textContent === ${JSON.stringify(cat)}`);
  await page.waitForTimeout(300);

  // 5) Búsqueda (nombre) desde el buscador visible
  await page.goto(`${BASE}/c/${slug}`, { waitUntil: 'commit' }); await page.waitForSelector('[data-testid=tienda-card]');
  // se espera a que la página termine de hidratar (en móvil limitado tarda segundos): un clic antes se perdería
  await page.waitForFunction(() => { const el = document.querySelector('[data-testid=tienda-card] a'); return el && Object.keys(el).some((k) => k.startsWith('__reactProps')); }, null, { timeout: 90000 });
  const abrir = perfil === 'movil' ? `document.querySelector('[aria-label="Abrir menú"]').click()` : '';
  if (abrir) { await page.evaluate(abrir); await page.waitForSelector('[role=dialog] input[type=search]'); }
  const box = perfil === 'movil' ? page.locator('[role=dialog] input[type=search]') : page.locator('[data-testid=tienda-header] input[type=search]').first();
  const t1 = Date.now(); await box.fill('anillo'); await page.waitForFunction(() => /anillo/i.test(document.querySelector('h1')?.textContent || ''), null, { timeout: 30000 }); r.busqueda_ms = Date.now() - t1;

  r.errores_consola = errors.length; r.errores = errors.slice(0, 3);
  await ctx.close();
  return r;
}

const browser = await chromium.launch();
const res = {};
const SOLO = (process.env.PERFILES || Object.keys(PERFILES).join(',')).split(',');
if (fs.existsSync(OUT)) Object.assign(res, JSON.parse(fs.readFileSync(OUT, 'utf8')));
for (const slug of SLUGS) for (const perfil of SOLO) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) { try { runs.push(await run(browser, perfil, slug)); } catch (e) { console.error(slug, perfil, i, e.message.slice(0, 160)); } }
  const keys = Object.keys(runs[0] ?? {}).filter((k) => typeof runs[0][k] === 'number');
  const sum = {}; for (const k of keys) { const v = runs.map((x) => x[k]).filter((x) => typeof x === 'number'); if (v.length) sum[k] = { p50: Math.round(q(v, 0.5)), p95: Math.round(q(v, 0.95)) }; }
  res[`${slug}|${perfil}`] = { n: runs.length, resumen: sum, errores: runs.flatMap((x) => x.errores ?? []).slice(0, 5) };
  console.log(`${slug} ${perfil}: ${runs.length} ejecuciones`);
  fs.mkdirSync('e2e/resultados', { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
}
await browser.close();
fs.mkdirSync('e2e/resultados', { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) { console.log('\n== ' + k + ` (n=${v.n}) errores consola: ${v.errores.length}`); for (const [m, s] of Object.entries(v.resumen)) console.log(m.padEnd(24), String(s.p50).padStart(7), String(s.p95).padStart(7)); }
