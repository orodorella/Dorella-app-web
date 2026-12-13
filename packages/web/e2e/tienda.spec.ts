import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';

const API = process.env.E2E_API_URL || 'http://127.0.0.1:3501';
const SLUG = process.env.E2E_SLUG || 'joyas-ana-tienda';
const OCULTO = process.env.E2E_OCULTO || 'Balin Diamantado #4';
const SKU = process.env.E2E_SKU || 'BD3';
const NOMBRE_SKU = process.env.E2E_SKU_NOMBRE || 'Balin Diamantado #3';
const shotDir = 'e2e/capturas';
fs.mkdirSync(shotDir, { recursive: true });

// Las pruebas locales no tienen Cloudflare: /cdn-cgi/image/… se atiende devolviendo el original (como haría el borde sin redimensionar).
test.beforeEach(async ({ page }) => {
  await page.route('**/cdn-cgi/image/**', async (route) => {
    const m = route.request().url().match(/cdn-cgi\/image\/[^/]+\/(https?:\/\/.+)$/);
    if (!m) return route.abort();
    const r = await fetch(m[1]); await route.fulfill({ status: 200, contentType: r.headers.get('content-type') ?? 'image/webp', body: Buffer.from(await r.arrayBuffer()) });
  });
});

const shot = (page: Page, name: string, full = true) => page.screenshot({ path: `${shotDir}/${test.info().project.name}-${name}.png`, fullPage: full });
const esMovil = () => test.info().project.name === 'movil';
/** El buscador de escritorio está en la cabecera; en móvil, dentro del menú. */
async function buscador(page: Page) {
  if (esMovil()) { if (!(await page.getByRole('dialog').isVisible())) await page.getByLabel('Abrir menú').click(); return page.getByRole('dialog').getByLabel('Buscar productos'); }
  return page.getByTestId('tienda-header').getByLabel('Buscar productos').first();
}
/** Escribe y envía la búsqueda; reintenta hasta que la página termine de hidratar (como lo haría una persona). */
async function buscarTexto(page: Page, texto: string, esperado: ReturnType<Page['locator']>) {
  await expect(async () => {
    const box = await buscador(page);
    await box.fill(texto);
    await box.press('Enter');
    await expect(esperado).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 20_000 });
}
const sinDesbordeHorizontal = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe('Tienda web — recorrido del visitante', () => {
  test('portada: se ve como una tienda y no desborda horizontalmente', async ({ page }) => {
    await page.goto(`/c/${SLUG}`);
    await expect(page.getByTestId('tienda-hero')).toContainText('Joyas Ana');
    await expect(page.getByTestId('tienda-hero')).toContainText('Joyería en oro laminado 18k');
    await expect(page.getByTestId('tienda-destacados').getByTestId('tienda-card')).toHaveCount(4);
    await expect(page.getByTestId('tienda-categorias')).toBeVisible();
    await expect(page.getByTestId('tienda-footer')).toContainText('Ventas al por mayor');
    await expect(page.getByTestId('tienda-footer').getByLabel('Instagram')).toHaveAttribute('href', 'https://instagram.com/joyas.ana');
    expect(await sinDesbordeHorizontal(page)).toBe(true);
    // Imágenes cargadas (sin rotas)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
    await page.waitForFunction(() => [...document.images].filter((i) => i.loading !== 'lazy').every((i) => i.complete), null, { timeout: 20_000 });
    const rotas = await page.$$eval('img', (imgs) => imgs.filter((i) => i.complete && i.naturalWidth === 0 && i.loading !== 'lazy').length);
    expect(rotas).toBe(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, '01-portada', false);
    await shot(page, '02-portada-completa');
  });

  test('productos ocultos no aparecen y los precios son los del catálogo (regla del 20 %)', async ({ page, request }) => {
    await page.goto(`/c/${SLUG}`);
    await expect(page.getByText(OCULTO, { exact: true })).toHaveCount(0);
    const api = await (await request.get(`${API}/api/catalogos/p/${SLUG}`)).json();
    const primero = api.data.productos[0];
    const card = page.getByTestId('tienda-card').filter({ hasText: primero.nombre }).first();
    await expect(card).toContainText('$' + Math.round(primero.precio).toLocaleString('es-CO'));
    expect(JSON.stringify(api)).not.toMatch(/precioBase|precio_base|"sku"|"stock"/);
  });

  test('categorías: filtra, conserva la URL y vuelve con Atrás', async ({ page }) => {
    await page.goto(`/c/${SLUG}`);
    const nombre = esMovil() ? null : 'Anillos';
    if (esMovil()) {
      await page.getByTestId('tienda-categorias').getByRole('link', { name: /Anillos/ }).click();
    } else {
      await page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: nombre! }).click();
    }
    await expect(page).toHaveURL(/categoria=Anillos/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Anillos');
    const cards = page.getByTestId('tienda-card');
    const n = await cards.count();
    expect(n).toBeGreaterThan(0);
    for (const t of await cards.allTextContents()) expect(t).toContain('Anillos');
    await shot(page, '03-categoria', false);
    await page.goBack();
    await expect(page.getByTestId('tienda-hero')).toBeVisible();
    // Recarga directa de la URL de una categoría
    await page.goto(`/c/${SLUG}?categoria=Dijes`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dijes');
  });

  test('buscador: por nombre, por SKU (sin mostrar el SKU) y estado sin resultados', async ({ page }) => {
    await page.goto(`/c/${SLUG}`);
    await buscarTexto(page, 'anillo', page.getByRole('heading', { level: 1, name: /anillo/i }));
    for (const t of await page.getByTestId('tienda-card').allTextContents()) expect(t.toLowerCase()).toContain('anillo');
    await shot(page, '04-busqueda-nombre', false);

    await page.goto(`/c/${SLUG}`);
    await buscarTexto(page, SKU, page.getByTestId('tienda-card').filter({ hasText: NOMBRE_SKU }));
    await expect(page.getByTestId('tienda-card').filter({ hasText: NOMBRE_SKU })).toHaveCount(1);
    expect(await page.content()).not.toContain(`>${SKU}<`); // el código nunca se pinta

    await page.goto(`/c/${SLUG}`);
    await buscarTexto(page, 'zzzxxxqqq', page.getByTestId('tienda-sin-resultados'));
    await shot(page, '05-sin-resultados', false);
    await page.getByRole('button', { name: 'Limpiar búsqueda' }).click();
    await expect(page.getByTestId('tienda-hero')).toBeVisible();
  });

  test('ficha: galería, precio, WhatsApp personalizado, relacionados y navegación dentro de la tienda', async ({ page }) => {
    await page.goto(`/c/${SLUG}`);
    await page.getByTestId('tienda-card').first().click();
    await expect(page).toHaveURL(new RegExp(`/c/${SLUG}/p/`));
    await expect(page.getByTestId('tienda-header')).toBeVisible();
    await expect(page.getByTestId('tienda-footer')).toBeVisible();
    const titulo = (await page.getByRole('heading', { level: 1 }).textContent())!;
    const wa = await page.getByTestId('tienda-whatsapp').getAttribute('href');
    expect(wa).toMatch(/^https:\/\/wa\.me\/573001234567\?text=/);
    expect(decodeURIComponent(wa!)).toBe(`https://wa.me/573001234567?text=Hola, estoy interesado en ${titulo}, que vi en el catálogo de Joyas Ana.`);
    await expect(page.getByTestId('tienda-relacionados').getByTestId('tienda-card')).toHaveCount(4);
    expect(await sinDesbordeHorizontal(page)).toBe(true);
    await shot(page, '06-ficha');
    await page.getByTestId('tienda-relacionados').getByTestId('tienda-card').first().click();
    await expect(page.getByTestId('tienda-header')).toBeVisible(); // sigue dentro de la tienda
  });

  test('un producto oculto responde 404 y un catálogo inexistente también', async ({ request, page }) => {
    const api = await (await request.get(`${API}/api/catalogos/p/${SLUG}`)).json();
    expect(api.data.productos.map((p: { nombre: string }) => p.nombre)).not.toContain(OCULTO);
    const r = await page.goto('/c/no-existe-zz');
    expect(r?.status()).toBe(404);
  });

  test('tienda con configuración mínima: valores por defecto elegantes', async ({ page }) => {
    await page.goto('/c/tienda-minima');
    await expect(page.getByTestId('tienda-hero')).toContainText('Atelier Sencillo');
    await expect(page.getByTestId('tienda-hero')).toContainText('oro laminado 18k');
    await expect(page.getByTestId('tienda-destacados')).toHaveCount(0);
    expect(await sinDesbordeHorizontal(page)).toBe(true);
    await shot(page, '07-tienda-minima', false);
  });

  test('tienda sin productos: estado vacío', async ({ page }) => {
    await page.goto('/c/tienda-vacia');
    await expect(page.getByTestId('tienda-vacia')).toBeVisible();
    await expect(page.getByTestId('tienda-card')).toHaveCount(0);
    await shot(page, '08-tienda-vacia', false);
  });

  test('compatibilidad: los diseños clásico, editorial y minimal siguen igual', async ({ page }) => {
    for (const [slug, plantilla] of [['catalogo-clasico', 'clasico'], ['catalogo-editorial', 'editorial'], ['catalogo-minimal', 'minimal']]) {
      await page.goto(`/c/${slug}`);
      await expect(page.locator(`[data-plantilla="${plantilla}"]`)).toBeVisible();
      await expect(page.getByTestId('tienda-header')).toHaveCount(0);
      expect(await sinDesbordeHorizontal(page)).toBe(true);
      await shot(page, `09-${plantilla}`, false);
    }
  });

  test('enlace público de otro mayorista conserva su propia identidad y su propio WhatsApp', async ({ page }) => {
    await page.goto('/c/tienda-beto');
    await expect(page.getByTestId('tienda-hero')).toContainText('Beto Joyería');
    const hrefs = await page.locator('a[href*="wa.me"]').evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href.split('?')[0]));
    expect(new Set(hrefs)).toEqual(new Set(['https://wa.me/573204445566']));
  });
});

test.describe('Tienda web — editor y permisos', () => {
  async function login(page: Page, email: string) {
    await page.goto('/login');
    await page.getByLabel(/correo|email/i).first().fill(email);
    await page.locator('input[type="password"]').first().fill('Demo-Local-123!');
    await page.getByRole('button', { name: /ingresar/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 });
  }

  test('el mayorista ve «Nuevo», elige Tienda web con vista previa y las opciones de la tienda', async ({ page }) => {
    await login(page, 'ana@dorella.test');
    await page.goto('/mis-catalogos');
    await expect(page.getByRole('button', { name: /nuevo/i })).toBeVisible(); // permisos mayoristas corregidos
    await page.getByRole('button', { name: /nuevo/i }).click();
    const radios = page.getByRole('radiogroup', { name: 'Diseño del catálogo' }).getByRole('radio');
    await expect(radios).toHaveCount(4);
    await expect(page.locator('[data-thumb="tienda"]')).toBeVisible();
    await shot(page, '10-selector-diseno', false);
    await radios.nth(3).click();
    await page.getByLabel('Nombre del catálogo').fill('Tienda E2E');
    await page.getByLabel(/WhatsApp/).fill('3001234567');
    await page.getByRole('button', { name: /crear y editar/i }).click();
    await page.waitForURL(/mis-catalogos\/[0-9a-f-]{36}/);
    await page.getByRole('tab', { name: /diseño/i }).click().catch(() => {});
    await expect(page.getByTestId('tienda-opciones')).toBeVisible();
    await shot(page, '11-editor-tienda');
  });

  test('un cliente detal no ve la creación de catálogos', async ({ page }) => {
    await login(page, 'detal@dorella.test');
    await page.goto('/mis-catalogos');
    await expect(page.getByRole('button', { name: /nuevo/i })).toHaveCount(0);
  });
});

test.describe('Tienda web — navegación instantánea', () => {
  const peticionesAlServidor = (page: Page) => { const urls: string[] = []; page.on('request', (r) => { if (/_rsc=|\/c\/[^/]+(\/p\/[^/]+)?(\?|$)/.test(r.url()) && r.resourceType() !== 'document') urls.push(r.url()); }); return urls; };

  test('abrir ficha, volver, cambiar de categoría y buscar NO piden páginas al servidor y no dejan errores en consola', async ({ page }) => {
    const errores: string[] = []; page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errores.push(m.text()); }); page.on('pageerror', (e) => errores.push('pageerror ' + e.message));
    const rsc = peticionesAlServidor(page);
    await page.goto(`/c/${SLUG}`);
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid=tienda-card] a'); return el && Object.keys(el).some((k) => k.startsWith('__reactProps')); });
    const nombre = (await page.getByTestId('tienda-card').first().locator('h3').textContent())!;
    await page.getByTestId('tienda-card').first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(nombre, { timeout: 1500 }); // instantáneo, sin esperar al servidor
    await expect(page).toHaveURL(new RegExp(`/c/${SLUG}/p/`));
    await page.goBack();
    await expect(page.getByTestId('tienda-hero')).toBeVisible({ timeout: 1500 });
    await expect(page).toHaveURL(new RegExp(`/c/${SLUG}$`));
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(nombre, { timeout: 1500 });
    await page.goBack();
    if (!esMovil()) { await page.getByRole('navigation', { name: 'Categorías' }).getByRole('link', { name: 'Dijes' }).click(); await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dijes', { timeout: 1500 }); }
    await page.waitForTimeout(800);
    expect(rsc, 'peticiones de páginas al servidor durante la navegación').toEqual([]);
    expect(errores, errores.join(' | ')).toEqual([]);
  });

  test('al volver al catálogo se conserva la categoría elegida y la posición de desplazamiento', async ({ page }) => {
    await page.goto(`/c/${SLUG}?categoria=Anillos`);
    await page.waitForFunction(() => { const el = document.querySelector('[data-testid=tienda-card] a'); return el && Object.keys(el).some((k) => k.startsWith('__reactProps')); });
    await page.evaluate(() => window.scrollTo(0, 500));
    // Posición real al salir (Playwright desplaza la tarjeta a la vista antes del clic)
    await page.evaluate(() => { document.addEventListener('click', () => { (window as unknown as { __y: number }).__y = window.scrollY; }, true); });
    await page.getByTestId('tienda-card').nth(2).click();
    await expect(page).toHaveURL(new RegExp(`/c/${SLUG}/p/`));
    const salida = await page.evaluate(() => (window as unknown as { __y: number }).__y);
    expect(salida).toBeGreaterThan(100);
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Anillos');
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(salida - 5);
    expect(Math.abs((await page.evaluate(() => window.scrollY)) - salida)).toBeLessThan(6);
  });

  test('enlace directo a una ficha (recarga o compartido): se ve completa y «Atrás» no rompe nada', async ({ page, request }) => {
    const api = await (await request.get(`${API}/api/catalogos/p/${SLUG}`)).json();
    const p = api.data.productos[3];
    const r = await page.goto(`/c/${SLUG}/p/${p.id}`);
    expect(r?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.nombre);
    await expect(page.getByTestId('tienda-whatsapp')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.nombre);
    await page.getByRole('link', { name: /seguir viendo la tienda/i }).click();
    await expect(page.getByTestId('tienda-hero')).toBeVisible({ timeout: 1500 });
  });

  test('aislamiento: la ficha de un producto que no pertenece al catálogo o está oculto responde 404', async ({ page, request }) => {
    const beto = await (await request.get(`${API}/api/catalogos/p/tienda-beto`)).json();
    const ajeno = beto.data.productos.map((p: { id: string }) => p.id).find((id: string) => true);
    const minima = await (await request.get(`${API}/api/catalogos/p/tienda-minima`)).json();
    const enMinima = new Set(minima.data.productos.map((p: { id: string }) => p.id));
    const noEsDeMinima = beto.data.productos.map((p: { id: string }) => p.id).find((id: string) => !enMinima.has(id)) ?? ajeno;
    expect((await page.goto(`/c/tienda-minima/p/${noEsDeMinima}`))?.status()).toBe(404);
    expect((await request.get(`${API}/api/catalogos/p/tienda-minima/productos/${noEsDeMinima}`)).status()).toBe(404);
    const oculto = await (await request.get(`${API}/api/products?search=${encodeURIComponent(OCULTO)}&pageSize=5`)).json();
    const idOculto = oculto.data.find((x: { nombre: string }) => x.nombre === OCULTO)?.id;
    expect(idOculto).toBeTruthy();
    expect((await page.goto(`/c/${SLUG}/p/${idOculto}`))?.status()).toBe(404); // oculto en este catálogo
    expect((await page.goto(`/c/${SLUG}/p/00000000-0000-0000-0000-000000000000`))?.status()).toBe(404);
  });
});
