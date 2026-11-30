// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { jsPDF } from 'jspdf';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { generarPDFAyuntamiento } from '@/app/modules/trabajos';
import { mockTrabajo, mockFactura } from '../fixtures';

let document: jsPDF;
vi.mock('jspdf', async importOriginal => {
  const actual = await importOriginal<typeof import('jspdf')>();
  return { ...actual, jsPDF: function (options: ConstructorParameters<typeof actual.jsPDF>[0]) {
    document = new actual.jsPDF(options); document.save = vi.fn(); return document;
  } };
});
beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Synthetic logo unavailable'))));
afterEach(() => vi.unstubAllGlobals());
const require = createRequire(import.meta.url);
const standardFontDataUrl = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts').replace(/\\/g, '/') + '/';

describe('PDF Ayuntamiento — documento real y saldos por factura', () => {
  it('pagina muchas facturas y descripciones largas sin perder el saldo ni documentos', async () => {
    const trabajos = Array.from({ length: 60 }, (_, i) => ({
      ...mockTrabajo, id: `t-${i}`, estado: 'completado' as const, tipoCliente: 'ayuntamiento' as const,
      tftEstado: 'con_tft' as const, tftNumero: `TFT-${i}`, total: 9999,
      descripcion: i === 20 ? Array.from({ length: 110 }, (_, n) => `DETALLE-${n}`).join('\n') : `SERVICIO-${i}`,
    }));
    const facturas = trabajos.map((t, i) => ({
      ...mockFactura, id: `f-${i}`, trabajoId: t.id, clienteId: t.clienteId,
      numeroFactura: `FAC-${i}`, total: 100, pagos: [{ id: `p-${i}`, fecha: '2026-11-30', monto: 30, metodoPago: 'Transferencia' }],
    }));
    await generarPDFAyuntamiento(trabajos, [], 'con_tft_sin_pago', facturas);
    const task = getDocument({ data: new Uint8Array(document.output('arraybuffer')), standardFontDataUrl });
    const pdf = await task.promise;
    expect(pdf.numPages).toBeGreaterThan(3);
    const texts: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      texts.push(items.map(item => 'str' in item ? item.str : '').join(' '));
      for (const item of items) {
        if (!('str' in item) || !item.str.trim()) continue;
        expect(item.transform[5], item.str).toBeGreaterThan(15);
        expect(item.transform[4] + item.width, item.str).toBeLessThan(page.view[2] - 15);
      }
    }
    const text = texts.join(' ');
    for (let i = 0; i < 60; i++) expect(text).toContain(`FAC-${i}`);
    for (let i = 0; i < 110; i++) expect(text).toContain(`DETALLE-${i}`);
    expect(text).toContain('4,200.00');
    expect(text).not.toContain('9,999.00');
    await task.destroy();
  });

  it('no exporta con relaciones faltantes en lugar de inventar saldo del trabajo', async () => {
    await expect(generarPDFAyuntamiento([
      { ...mockTrabajo, tipoCliente: 'ayuntamiento', tftEstado: 'con_tft', facturaId: 'missing' },
    ], [], 'con_tft_sin_pago', [])).rejects.toThrow('No se encontró una factura vinculada');
  });

  it.each(['pendiente', 'pagada', 'cancelada'])('no descarga PDF incompleto con vínculo faltante e historia %s', async estado => {
    await expect(generarPDFAyuntamiento([
      { ...mockTrabajo, tipoCliente: 'ayuntamiento', tftEstado: 'con_tft', facturaId: 'missing' },
    ], [], 'con_tft_sin_pago', [{
      ...mockFactura, trabajoId: mockTrabajo.id, clienteId: mockTrabajo.clienteId,
      notas: estado === 'cancelada' ? 'CANCELADA' : '',
      pagos: estado === 'pagada'
        ? [{ id: 'p', fecha: '2026-11-30', monto: mockFactura.total, metodoPago: 'Transferencia' }]
        : [],
    }])).rejects.toThrow('No se encontró una factura vinculada');
  });
});
