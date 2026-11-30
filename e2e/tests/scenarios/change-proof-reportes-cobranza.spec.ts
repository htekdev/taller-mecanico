import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { expectVisible, showPhaseLabel } from '../visual-assert';
import { LoginPage } from '../../pages/LoginPage';
import { DashboardPage } from '../../pages/DashboardPage';

test('change-proof-reportes-cobranza — solo facturas y TFT con pagos vinculados', async ({ page }, testInfo) => {
  const shop = { id: '00000000-0000-4000-8000-000000000001', nombre: 'Taller de demostración' };
  const user = { id: '00000000-0000-4000-8000-000000000002', email: 'reporte-demo@example.invalid', aud: 'authenticated', role: 'authenticated' };
  const jwt = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' })).toString('base64url'),
    'synthetic-signature-not-a-real-credential',
  ].join('.');
  const pago = (monto: number) => [{ id: `p-${monto}`, fecha: '2026-11-30', monto, metodoPago: 'Transferencia' }];
  const jobs = ['liquidada', 'parcial', 'pendiente', 'sin-factura', 'multiple', 'cancelada', 'cero'].map(id => ({
    id, taller_id: shop.id, cliente_id: 'cliente-demo', vehiculo_id: 'vehiculo-demo',
    fecha: '2026-11-30', descripcion: `SERVICIO-${id}`, total: 100, iva: 0,
    mano_de_obra: 100, mano_de_obra_items: [], partes: [], refacciones_total: 0, costo_refacciones: 0,
    requiere_factura: true, estado: 'completado', estado_facturacion: id === 'sin-factura' ? 'sin_facturar' : 'facturado',
    tipo_cliente: 'ayuntamiento', tft_estado: 'con_tft', tft_numero: 'MISMA-TFT',
    pagos: id === 'parcial' ? pago(100) : id === 'sin-factura' ? pago(20) : [],
  }));
  const invoice = (id: string, trabajoId: string, amount: number, extra = {}) => ({
    id, taller_id: shop.id, numero_factura: `FAC-${id.toUpperCase()}`, trabajo_id: trabajoId,
    cliente_id: 'cliente-demo', vehiculo_id: 'vehiculo-demo', fecha: '2026-11-30',
    conceptos: [], subtotal: 100, total: 100, pagos: amount ? pago(amount) : [], ...extra,
  });
  const invoices = [
    invoice('liquidada', 'liquidada', 100), invoice('parcial', 'parcial', 30), invoice('pendiente', 'pendiente', 0),
    invoice('multi-pagada', 'multiple', 150), invoice('multi-pendiente', 'multiple', 40),
    invoice('cancelada', 'cancelada', 0, { notas: 'CANCELADA' }), invoice('cero', 'cero', 0, { total: 0 }),
  ];
  const writes: string[] = [];
  let releaseMemberships!: () => void;
  const membershipsAllowed = new Promise<void>(resolve => { releaseMemberships = resolve; });
  await page.route('**/auth/v1/**', route => route.fulfill({ json: route.request().url().includes('/user') ? user : {
    access_token: jwt, refresh_token: 'synthetic-refresh', token_type: 'bearer', expires_in: 3600, user,
  } }));
  await page.route('**/rest/v1/**', async route => {
    const table = new URL(route.request().url()).pathname.split('/').at(-1);
    // Navigation autosaves member UI preferences. Acknowledge locally only;
    // no database request (including preferences) reaches a real server.
    if (table === 'taller_members' && route.request().method() === 'PATCH') return route.fulfill({ json: [] });
    if (route.request().method() !== 'GET') {
      writes.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
      return route.abort();
    }
    if (table === 'taller_members') await membershipsAllowed;
    const rows: Record<string, unknown[]> = {
      taller_members: [
        { role: 'owner', talleres: shop },
        { role: 'owner', talleres: { ...shop, id: '00000000-0000-4000-8000-000000000003', nombre: 'Otro taller de demostración' } },
      ],
      clientes: [{ id: 'cliente-demo', nombre: 'Ayuntamiento de Prueba', telefono: '' }],
      vehiculos: [{ id: 'vehiculo-demo', cliente_id: 'cliente-demo', marca: 'Demo', modelo: 'Camión', anio: '2026', placa: 'DEMO' }],
      trabajos: jobs, facturas: invoices,
    };
    await route.fulfill({ json: rows[table ?? ''] ?? [] });
  });
  await page.goto('/');
  await page.locator('input[type=email]').fill(user.email);
  await page.locator('input[type=password]').fill('synthetic-demo-only');
  await page.locator('button[type=submit]').click();
  await expect(page.getByRole('heading', { name: 'Selecciona tu Taller', exact: true })).toBeVisible();
  // Reproduce CI: invite checking finishes before memberships load. An empty
  // list displays the create form transiently, without authorizing creation.
  await expect(page.getByPlaceholder('Ej. Taller Mecánico González')).toBeVisible();
  const dashboardReady = new LoginPage(page).waitForDashboardReady();
  releaseMemberships();
  await dashboardReady;
  await expect(page.getByRole('heading', { name: 'Selecciona tu Taller', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('taller_id'))).toMatch(/^00000000-0000-4000-8000-00000000000[13]$/);
  await new DashboardPage(page).navigateToModule('cuentas');
  await showPhaseLabel(page, 'Por cobrar → cliente → reporte: conservar modo general');
  await page.getByPlaceholder('Nombre del cliente...').fill('Ayuntamiento de Prueba');
  await page.getByRole('button', { name: /Ayuntamiento de Prueba.*Debe/ }).click();
  await page.getByRole('button', { name: /Ver Reporte/ }).click();
  const modal = page.getByRole('dialog', { name: /Reporte de Saldo/ });
  await expectVisible(modal.getByText('SERVICIO-sin-factura'), 'General conserva trabajos sin factura');
  await expect(modal.getByText('$310.00', { exact: true })).toBeVisible();
  await showPhaseLabel(page, 'Solo facturas: pendientes + parciales; liquidadas y no facturados fuera');
  await modal.getByLabel('Incluir en el reporte').selectOption('facturas');
  for (const folio of ['FAC-PARCIAL', 'FAC-PENDIENTE', 'FAC-MULTI-PENDIENTE']) {
    await expectVisible(modal.locator('td.font-mono').filter({ hasText: folio }), `Incluye ${folio}`);
  }
  await expect(modal.getByText('SERVICIO-sin-factura')).toHaveCount(0);
  await expect(modal.getByText('FAC-LIQUIDADA', { exact: true })).toHaveCount(0);
  await expect(modal.getByText('FAC-MULTI-PAGADA', { exact: true })).toHaveCount(0);
  await expect(modal.getByText('$230.00', { exact: true })).toBeVisible();
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const selector = modal.getByLabel('Incluir en el reporte');
    await expectVisible(selector, `Selector visible a ${width}px`);
    const bounds = await selector.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    for (const button of await modal.getByRole('button').all()) {
      const box = await button.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    await page.screenshot({ path: testInfo.outputPath(`solo-facturas-${width}.png`) });
  }
  const pdfTexts: string[] = [];
  const pdfImages: string[] = [];
  const standardFontDataUrl = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts').replace(/\\/g, '/') + '/';
  const inspectDownload = async (label: string, button: ReturnType<typeof page.getByRole>) => {
    const event = page.waitForEvent('download');
    await button.click();
    const download = await event;
    const filename = testInfo.outputPath(`${label}.pdf`);
    await download.saveAs(filename);
    await testInfo.attach(label, { path: filename, contentType: 'application/pdf' });
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: new Uint8Array(await readFile(filename)), standardFontDataUrl });
    const pdf = await task.promise;
    const texts: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const pdfPage = await pdf.getPage(n);
      const { items } = await pdfPage.getTextContent();
      texts.push(items.map(item => 'str' in item ? item.str : '').join(' '));
      for (const item of items) {
        if (!('str' in item) || !item.str.trim()) continue;
        expect(item.transform[5], item.str).toBeGreaterThan(15);
        expect(item.transform[4] + item.width, item.str).toBeLessThan(pdfPage.view[2] - 15);
      }
      const viewport = pdfPage.getViewport({ scale: 1.25 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await pdfPage.render({ canvas: null, canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D, viewport }).promise;
      const png = canvas.toBuffer('image/png');
      await testInfo.attach(`${label}-pagina-${n}`, { body: png, contentType: 'image/png' });
      pdfImages.push(`data:image/png;base64,${png.toString('base64')}`);
    }
    const text = texts.join(' ').replace(/\s+/g, ' ');
    pdfTexts.push(text);
    await task.destroy();
    return text;
  };
  const facturasPDF = await inspectDownload('solo-facturas', modal.getByRole('button', { name: /Descargar PDF/ }));
  expect(facturasPDF).toContain('230.00');
  expect(facturasPDF).toContain('FAC-PARCIAL');
  expect(facturasPDF).not.toContain('Servicios sin factura');
  expect(facturasPDF).not.toContain('FAC-LIQUIDADA');
  await modal.getByLabel('Incluir en el reporte').selectOption('todos');
  await expectVisible(modal.getByText('SERVICIO-sin-factura'), 'General sigue disponible sin modificar registros');
  await modal.getByRole('button', { name: 'Cerrar reporte' }).click();
  await page.locator('nav button').filter({ hasText: 'Trabajos' }).click();
  await page.getByRole('button', { name: /Ayuntamiento/ }).click();
  await showPhaseLabel(page, 'Ayuntamiento: TFT respeta el pago de cada factura, sin doble conteo');
  await page.evaluate(() => {
    const original = URL.createObjectURL;
    URL.createObjectURL = function (blob) {
      if (blob instanceof Blob && blob.type === 'application/pdf') {
        URL.createObjectURL = original;
        throw new Error('Failed to fetch dynamically imported module');
      }
      return original.call(URL, blob);
    };
  });
  const tftButton = page.getByRole('button', { name: /Con TFT sin pago/ });
  await tftButton.click();
  const exportError = page.locator('p[role="alert"]');
  await expect(exportError).toHaveText('No se pudo generar el reporte. Verifica tu conexión, actualiza la página e intenta de nuevo.');
  await expect(exportError).not.toContainText('Failed to fetch');
  await expect(tftButton).toBeEnabled();
  await showPhaseLabel(page, 'Fallo simulado: aviso en español y reintento sin recargar');
  const ayuntamientoPDF = await inspectDownload('ayuntamiento-tft-pendiente', page.getByRole('button', { name: /Con TFT sin pago/ }));
  await expect(exportError).toHaveCount(0);
  const compacto = ayuntamientoPDF.replace(/\s+/g, '');
  for (const folio of ['FAC-PARCIAL', 'FAC-PENDIENTE', 'FAC-MULTI-PENDIENTE']) expect(compacto).toContain(folio);
  expect(compacto).not.toContain('FAC-LIQUIDADA');
  expect(compacto).not.toContain('FAC-MULTI-PAGADA');
  expect(compacto).not.toContain('FAC-CANCELADA');
  expect(ayuntamientoPDF).toContain('310.00');
  expect(ayuntamientoPDF).toContain('Parcial');
  expect(ayuntamientoPDF).toContain('Pendiente');
  expect(writes).toEqual([]);
  await testInfo.attach('PDFs-texto-verificado', { body: pdfTexts.join('\n\n'), contentType: 'text/plain' });
  await showPhaseLabel(page, 'PDFs reales descargados: facturas $230; TFT $310 incluye $80 sin factura');
  await page.evaluate(images => {
    const gallery = document.createElement('div');
    gallery.id = 'pdf-proof';
    gallery.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#ddd;overflow:auto;padding:16px';
    images.forEach(src => {
      const image = document.createElement('img'); image.src = src;
      image.style.cssText = 'display:block;width:100%;margin-bottom:20px'; gallery.appendChild(image);
    });
    document.body.appendChild(gallery);
  }, pdfImages);
  await expectVisible(page.locator('#pdf-proof img').first(), 'PDF real de solo facturas');
  await page.locator('#pdf-proof img').last().scrollIntoViewIfNeeded();
  await expectVisible(page.locator('#pdf-proof img').last(), 'PDF real de TFT y pagos vinculados');
});
