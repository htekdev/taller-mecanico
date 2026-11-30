'use client';

import { useState, useRef, useEffect } from 'react';
import type { Factura, Trabajo, Cliente, Vehiculo, OrdenCompra, Proveedor, PagoFactura, Pago, PagoCompra, PagoServicioExterno, ManoDeObraItem } from '@/app/types';
import { Label, Input, Select, Btn, SectionTitle } from '@/app/components/ui';
import {
  fmt,
  getEstadoPagoFactura, getMontoPagadoFactura, getSaldoFactura,
  getEstadoPago, getMontoPagado, getSaldo,
  getEstadoPagoOrden, getMontoPagadoOrden, getSaldoOrden,
  getMontoPagadoServicio, getSaldoServicio, getEstadoServicio,
  BADGE_ESTADO,
  formatearFecha, getHoy,
  type FiltroCuenta,
} from '@/app/lib/utils';
import { generarComprobantePago } from '@/app/lib/pdf-comprobante';
import { seleccionarReporteSaldo, type AlcanceReporteSaldo } from '@/app/lib/reportes-cobranza';

// ─── PDF helpers ─────────────────────────────────────────────────────────────

function fmtPeso(n: number): string {
  return n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function loadLogoBase64(): Promise<string | null> {
  try {
    const res = await fetch('/logo-mj-merida.jpg');
    const buf = await res.arrayBuffer();
    let bin = '';
    new Uint8Array(buf).forEach(b => { bin += String.fromCharCode(b); });
    return 'data:image/jpeg;base64,' + btoa(bin);
  } catch { return null; }
}

// ─── PDF Generator — Estado de Cuenta (professional) ─────────────────────────

async function generarPDFReporte(
  cliente: Cliente,
  facturas: Factura[],
  trabajos: Trabajo[],
  vehiculos: Vehiculo[],
  alcance: AlcanceReporteSaldo,
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });

  const pw = 215.9, ml = 18, mr = 18, cw = pw - ml - mr;
  const DARK   = [15,  23,  42]  as [number, number, number]; // slate-900
  const MID    = [71,  85, 105]  as [number, number, number]; // slate-500
  const LIGHT  = [203,213,225]  as [number, number, number]; // slate-300
  const XLIGHT = [248,250,252]  as [number, number, number]; // slate-50
  const WHITE  = [255,255,255]  as [number, number, number];

  const fechaHoy = new Date().toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric' });

  let y = 16;

  // ═══ HEADER ═══════════════════════════════════════════════════════════════
  // Logo
  const logoB64 = await loadLogoBase64();
  if (logoB64) {
    doc.addImage(logoB64, 'JPEG', ml, y, 16, 16);
  }

  // Company name + details (right of logo)
  const cx = ml + 20;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...DARK);
  doc.text('MICRO DIESEL DE MÉRIDA', cx, y + 5);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MID);
  doc.text('Héctor Armando Rocha Sepúlveda', cx, y + 10);
  doc.text('Circuito Colonias No. 752, Col. Castilla Cámara, CP 97278  ·  Mérida, Yucatán', cx, y + 14.5);
  doc.text('Tel. (999) 317.22.46  ·  Cel. 999 359.79.70', cx, y + 18.5);

  // Thin rule under header
  y += 22;
  doc.setDrawColor(...LIGHT); doc.setLineWidth(0.4); doc.line(ml, y, ml + cw, y);
  y += 6;

  // ═══ DOCUMENT TITLE + DATE ════════════════════════════════════════════════
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...DARK);
  doc.text('CUENTAS POR COBRAR — SALDO PENDIENTE', ml, y + 4);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MID);
  doc.text(fechaHoy, ml + cw, y + 4, { align: 'right' });
  y += 10;
  doc.setFontSize(8);
  doc.text(alcance === 'facturas' ? 'Solo facturas con saldo pendiente' : 'Facturas y trabajos sin factura con saldo pendiente', ml, y);
  y += 5;

  // ═══ CLIENT BLOCK ═════════════════════════════════════════════════════════
  doc.setFillColor(...XLIGHT);
  doc.setDrawColor(...LIGHT); doc.setLineWidth(0.3);
  doc.roundedRect(ml, y, cw, 14, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MID);
  doc.text('CLIENTE', ml + 4, y + 5);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...DARK);
  doc.text(cliente.nombre.toUpperCase(), ml + 4, y + 10.5);

  const contactParts: string[] = [];
  if (cliente.telefono) contactParts.push(`Tel. ${cliente.telefono}`);
  const clienteExt = cliente as Cliente & { email?: string; email2?: string };
  if (clienteExt.email)  contactParts.push(clienteExt.email);
  if (contactParts.length) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...MID);
    doc.text(contactParts.join('   ·   '), ml + cw - 4, y + 10.5, { align: 'right' });
  }
  y += 20;

  // ═══ TABLE HELPERS ════════════════════════════════════════════════════════
  const rh = 6;
  type Columna = { label: string; w: number; align?: 'left' | 'right' | 'center' };
  let columnas: Columna[] = [];

  const thead = (cols: Columna[]) => {
    columnas = cols;
    if (y + rh * 2 > 254) { doc.addPage(); y = 18; }
    doc.setFillColor(...DARK); doc.rect(ml, y, cw, rh, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5); doc.setTextColor(...WHITE);
    let x = ml;
    cols.forEach(c => {
      const tx = c.align === 'right' ? x + c.w - 2.5 : c.align === 'center' ? x + c.w / 2 : x + 2.5;
      doc.text(c.label, tx, y + 4, { align: c.align ?? 'left' });
      x += c.w;
    });
    doc.setTextColor(...DARK);
    y += rh;
  };

  const trow = (cells: { text: string; w: number; align?: 'left' | 'right' | 'center'; bold?: boolean }[], idx: number) => {
    if (y + rh > 254) { doc.addPage(); y = 18; thead(columnas); }
    if (idx % 2 === 1) { doc.setFillColor(...XLIGHT); doc.rect(ml, y, cw, rh, 'F'); }
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...DARK);
    let x = ml;
    cells.forEach(c => {
      if (c.bold) doc.setFont('helvetica', 'bold');
      const tx = c.align === 'right' ? x + c.w - 2.5 : c.align === 'center' ? x + c.w / 2 : x + 2.5;
      const txt = (doc.splitTextToSize(c.text, c.w - 5))[0] ?? '';
      doc.text(txt, tx, y + 4, { align: c.align ?? 'left' });
      if (c.bold) doc.setFont('helvetica', 'normal');
      x += c.w;
    });
    doc.setDrawColor(...LIGHT); doc.setLineWidth(0.2); doc.line(ml, y + rh, ml + cw, y + rh);
    y += rh;
  };

  const sectionLabel = (label: string) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...MID);
    doc.text(label.toUpperCase(), ml, y + 4);
    doc.setDrawColor(...LIGHT); doc.setLineWidth(0.3);
    const textW = doc.getTextWidth(label.toUpperCase()) + 3;
    doc.line(ml + textW, y + 2, ml + cw, y + 2);
    y += 8;
  };

  // ═══ FACTURAS ═════════════════════════════════════════════════════════════
  const seleccion = seleccionarReporteSaldo(facturas, trabajos, alcance);
  const facsPend = seleccion.facturas;
  const showFacs  = facsPend.length > 0;

  if (showFacs) {
    sectionLabel('Facturas con saldo pendiente');
    const wFolio = 32, wFecha = 28, wTotal = 34, wPagado = 34, wSaldo = 34, wEst = cw - 162;
    thead([
      { label: 'FOLIO',     w: wFolio,  align: 'left'   },
      { label: 'FECHA',     w: wFecha,  align: 'left'   },
      { label: 'TOTAL',     w: wTotal,  align: 'right'  },
      { label: 'ABONADO',   w: wPagado, align: 'right'  },
      { label: 'SALDO',     w: wSaldo,  align: 'right'  },
      { label: 'ESTATUS',   w: wEst,    align: 'center' },
    ]);
    facsPend.forEach((f, i) => {
      const estado  = getEstadoPagoFactura(f);
      const pagado  = getMontoPagadoFactura(f);
      const saldo   = getSaldoFactura(f);
      const estLabel = estado === 'pagado' ? 'Pagado' : estado === 'parcial' ? 'Parcial' : 'Pendiente';
      trow([
        { text: f.numeroFactura,                                     w: wFolio  },
        { text: formatearFecha(f.fecha),                               w: wFecha  },
        { text: '$' + fmtPeso(f.total),                              w: wTotal,  align: 'right' },
        { text: '$' + fmtPeso(pagado),                               w: wPagado, align: 'right' },
        { text: '$' + fmtPeso(saldo),                                w: wSaldo,  align: 'right', bold: saldo > 0 },
        { text: estLabel,                                             w: wEst,    align: 'center' },
      ], i);
    });
    y += 4;
  }

  // ═══ TRABAJOS SIN FACTURA ═════════════════════════════════════════════════
  // trabajos ya viene pre-filtrado (solo completados) — notas completadas incluidas
  const trabsPend = seleccion.trabajos;
  if (trabsPend.length > 0) {
    sectionLabel('Servicios sin factura');
    // cw ≈ 179.9mm — dar espacio justo a columnas de dinero (antes wSal era solo 5.9mm)
    const wDesc = 48, wVeh = 32, wFecha = 22, wTotal = 28, wPag = 28, wSal = cw - 158;
    thead([
      { label: 'DESCRIPCIÓN', w: wDesc,  align: 'left'  },
      { label: 'UNIDAD',      w: wVeh,   align: 'left'  },
      { label: 'FECHA',       w: wFecha, align: 'left'  },
      { label: 'TOTAL',       w: wTotal, align: 'right' },
      { label: 'ABONADO',     w: wPag,   align: 'right' },
      { label: 'SALDO',       w: wSal,   align: 'right' },
    ]);
    trabsPend.forEach((t, i) => {
      const veh = vehiculos.find(v => v.id === t.vehiculoId);
      const vLabel = veh ? `${veh.anio} ${veh.marca} ${veh.modelo}`.trim() : '—';
      trow([
        { text: t.descripcion,                                       w: wDesc  },
        { text: vLabel,                                              w: wVeh   },
        { text: formatearFecha(t.fecha),                               w: wFecha },
        { text: '$' + fmtPeso(t.total),                              w: wTotal, align: 'right' },
        { text: '$' + fmtPeso(getMontoPagado(t)),                    w: wPag,   align: 'right' },
        { text: '$' + fmtPeso(getSaldo(t)),                          w: wSal,   align: 'right', bold: true },
      ], i);
    });
    y += 4;
  }

  // ═══ SALDO TOTAL ══════════════════════════════════════════════════════════
  const totalPend = seleccion.totalPendiente;
  if (y + 55 > 260) { doc.addPage(); y = 18; }

  y += 2;
  // Summary lines — right-aligned, clean
  const sumX = ml + cw - 85, sumW = 85;
  doc.setDrawColor(...LIGHT); doc.setLineWidth(0.3); doc.line(sumX, y, ml + cw, y);
  y += 4;

  const sumRow = (label: string, value: string, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 9 : 8);
    doc.setTextColor(...(bold ? DARK : MID));
    doc.text(label, sumX + 2, y);
    doc.text(value, ml + cw, y, { align: 'right' });
    y += 5.5;
  };

  // Double rule before grand total
  doc.setDrawColor(...DARK); doc.setLineWidth(0.4);
  doc.line(sumX, y, ml + cw, y); y += 0.8;
  doc.line(sumX, y, ml + cw, y); y += 5;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...DARK);
  doc.text('SALDO PENDIENTE', sumX + 2, y);
  doc.text('$' + fmtPeso(totalPend), ml + cw, y, { align: 'right' });
  y += 10;

  // ═══ FOOTER ═══════════════════════════════════════════════════════════════
  doc.setDrawColor(...LIGHT); doc.setLineWidth(0.3); doc.line(ml, y, ml + cw, y); y += 5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MID);
  doc.text(`Documento generado el ${fechaHoy}  ·  Este documento no tiene validez fiscal.`, ml, y);
  doc.text('MICRO DIESEL DE MÉRIDA', ml + cw, y, { align: 'right' });

  const filename = `EstadoCuenta_${cliente.nombre.replace(/[^a-zA-Z0-9]/g, '_')}_${getHoy()}`;
  doc.save(`${filename}.pdf`);
}

// ─── ReporteCliente — imprimible / compartible ────────────────────────────────

function ReporteCliente({
  cliente,
  facturas,
  trabajos,
  vehiculos,
  onCerrar,
}: {
  cliente: Cliente;
  facturas: Factura[];
  trabajos: Trabajo[];
  vehiculos: Vehiculo[];
  onCerrar: () => void;
}) {
  const reporteRef = useRef<HTMLDivElement>(null);
  const [generandoPDF, setGenerandoPDF] = useState(false);
  const [errorPDF, setErrorPDF] = useState<string | null>(null);
  const [alcance, setAlcance] = useState<AlcanceReporteSaldo>('todos');

  const seleccion = seleccionarReporteSaldo(facturas, trabajos, alcance);
  const facsPend = seleccion.facturas;
  const trabsPend = seleccion.trabajos;
  const totalPendiente = seleccion.totalPendiente;

  const handleImprimir = () => {
    const win = window.open('', '_blank');
    if (!win || !reporteRef.current) return;
    win.document.write(`
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8"/>
        <title>Reporte — ${cliente.nombre}</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 24px; color: #1e293b; font-size: 13px; }
          h1 { font-size: 20px; margin-bottom: 4px; }
          .sub { color: #64748b; font-size: 12px; margin-bottom: 20px; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
          th { background: #f1f5f9; text-align: left; padding: 6px 10px; font-size: 11px; text-transform: uppercase; color: #475569; border-bottom: 1px solid #e2e8f0; }
          td { padding: 8px 10px; border-bottom: 1px solid #f1f5f9; }
          .total-box { background: #fff1f2; border: 1px solid #fecdd3; border-radius: 8px; padding: 14px 18px; display: inline-block; }
          .total-label { font-size: 11px; font-weight: bold; color: #e11d48; text-transform: uppercase; letter-spacing: 0.08em; }
          .total-val { font-size: 26px; font-weight: 900; color: #be123c; }
          .badge { display: inline-block; padding: 2px 8px; border-radius: 20px; font-size: 11px; font-weight: 700; }
          .badge-pend { background: #fff7ed; color: #c2410c; }
          .badge-parc { background: #eff6ff; color: #1d4ed8; }
          .footer { margin-top: 24px; font-size: 11px; color: #94a3b8; }
          @media print { body { padding: 0; } }
        </style>
      </head>
      <body>
        ${reporteRef.current.innerHTML}
        <div class="footer">Generado: ${new Date().toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
        <script>window.onload = () => { window.print(); }<\/script>
      </body>
      </html>
    `);
    win.document.close();
  };

  const fechaHoy = new Date().toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric' });

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center p-4 overflow-y-auto">
      <div role="dialog" aria-modal="true" aria-labelledby="reporte-saldo-titulo" className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl my-4">
        {/* Modal header */}
        <div className="flex flex-wrap gap-3 items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="reporte-saldo-titulo" className="text-lg font-bold text-slate-800">📄 Reporte de Saldo</h2>
            <p className="text-sm text-slate-500">{cliente.nombre}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn
              variant="success"
              size="sm"
              className="min-h-11"
              disabled={generandoPDF}
              onClick={async () => {
                setGenerandoPDF(true);
                setErrorPDF(null);
                try { await generarPDFReporte(cliente, facsPend, trabsPend, vehiculos, alcance); }
                catch (err) {
                  console.error('[cuentas] generarPDFReporte error:', err);
                  setErrorPDF('⚠️ No se pudo generar el PDF. Verifica tu conexión e intenta de nuevo.');
                }
                finally { setGenerandoPDF(false); }
              }}
            >
              {generandoPDF ? '⏳ Generando...' : '⬇️ Descargar PDF'}
            </Btn>
            <Btn variant="primary" size="sm" className="min-h-11" onClick={handleImprimir}>🖨️ Imprimir</Btn>
            <Btn variant="ghost" size="sm" className="min-h-11" onClick={onCerrar}>Cerrar reporte</Btn>
          </div>
          {errorPDF && (
            <div role="alert" className="mx-6 mt-3 px-4 py-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
              {errorPDF}
            </div>
          )}
        </div>

        <div className="px-6 pt-4">
          <label htmlFor="alcance-reporte-saldo" className="block text-sm font-semibold text-slate-700 mb-1">Incluir en el reporte</label>
          <Select id="alcance-reporte-saldo" className="min-h-11" value={alcance} onChange={e => setAlcance(e.target.value as AlcanceReporteSaldo)} disabled={generandoPDF}>
            <option value="todos">Facturas y trabajos sin factura</option>
            <option value="facturas">Solo facturas con saldo pendiente</option>
          </Select>
        </div>

        {/* Printable content */}
        <div ref={reporteRef} className="px-6 py-5 overflow-x-auto print:overflow-visible">
          <h1 className="text-xl font-black text-slate-800 mb-1">Estado de Cuenta</h1>
          <p className="text-sm font-semibold text-slate-600">{alcance === 'facturas' ? 'Solo facturas con saldo pendiente' : 'Facturas y trabajos sin factura con saldo pendiente'}</p>
          <p className="text-sm text-slate-500 mb-6">
            Cliente: <strong>{cliente.nombre}</strong>
            {cliente.telefono && <> · Tel: {cliente.telefono}</>}
            <br />Fecha: {fechaHoy}
          </p>

          {/* Facturas pendientes */}
          {facsPend.length > 0 && (
            <div className="mb-6">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest mb-2">🧾 Facturas con saldo pendiente</h3>
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="text-left py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Folio</th>
                    <th className="text-left py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Fecha</th>
                    <th className="text-right py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Total</th>
                    <th className="text-right py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Pagado</th>
                    <th className="text-right py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Saldo</th>
                    <th className="text-center py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {facsPend.map(f => {
                    const estado = getEstadoPagoFactura(f);
                    const badge = BADGE_ESTADO[estado];
                    return (
                      <tr key={f.id} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono text-xs text-slate-600">{f.numeroFactura}</td>
                        <td className="py-2 px-3 text-slate-600">{formatearFecha(f.fecha)}</td>
                        <td className="py-2 px-3 text-right text-slate-800 font-medium">${fmt(f.total)}</td>
                        <td className="py-2 px-3 text-right text-emerald-600 font-medium">${fmt(getMontoPagadoFactura(f))}</td>
                        <td className="py-2 px-3 text-right text-rose-600 font-bold">${fmt(getSaldoFactura(f))}</td>
                        <td className="py-2 px-3 text-center"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Trabajos sin factura pendientes */}
          {trabsPend.length > 0 && (
            <div className="mb-6">
              <h3 className="text-xs font-bold text-slate-600 uppercase tracking-widest mb-2">🔧 Trabajos con saldo pendiente</h3>
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50">
                    <th className="text-left py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Descripción</th>
                    <th className="text-left py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Fecha</th>
                    <th className="text-left py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Unidad</th>
                    <th className="text-right py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Total</th>
                    <th className="text-right py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Pagado</th>
                    <th className="text-right py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Saldo</th>
                    <th className="text-center py-2 px-3 text-xs text-slate-500 font-semibold border-b border-slate-200">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {trabsPend.map(t => {
                    const veh = vehiculos.find(v => v.id === t.vehiculoId);
                    const estado = getEstadoPago(t);
                    const badge = BADGE_ESTADO[estado];
                    return (
                      <tr key={t.id} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="py-2 px-3 text-slate-700 max-w-[180px] truncate">{t.descripcion}</td>
                        <td className="py-2 px-3 text-slate-600">{formatearFecha(t.fecha)}</td>
                        <td className="py-2 px-3 text-slate-500 text-xs">{veh ? `${veh.anio} ${veh.marca} ${veh.modelo}`.trim() : '—'}</td>
                        <td className="py-2 px-3 text-right text-slate-800 font-medium">${fmt(t.total)}</td>
                        <td className="py-2 px-3 text-right text-emerald-600 font-medium">${fmt(getMontoPagado(t))}</td>
                        <td className="py-2 px-3 text-right text-rose-600 font-bold">${fmt(getSaldo(t))}</td>
                        <td className="py-2 px-3 text-center"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {facsPend.length === 0 && trabsPend.length === 0 && (
            <div className="text-center py-8 text-slate-400">
              <div className="text-3xl mb-2">✅</div>
              <p className="font-medium text-slate-500">{alcance === 'facturas' ? 'Este cliente no tiene facturas con saldo pendiente' : 'Este cliente no tiene saldos pendientes'}</p>
            </div>
          )}

          {/* Total box */}
          {totalPendiente > 0 && (
            <div className="mt-4 bg-rose-50 border border-rose-200 rounded-xl px-5 py-4 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold text-rose-500 uppercase tracking-widest mb-1">Total por Cobrar a {cliente.nombre}</div>
                <div className="text-3xl font-black text-rose-700">${fmt(totalPendiente)}</div>
              </div>
              <div className="text-4xl">💰</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function mesLabel(yyyyMM: string): string {
  const [year, month] = yyyyMM.split('-').map(Number);
  const d = new Date(year, month - 1, 15);
  return d.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
}

// ─── VistaCuentas (Por Cobrar) ────────────────────────────────────────────────

export function VistaCuentas({
  facturas,
  trabajos,
  clientes,
  vehiculos,
  onRegistrarPagoFactura,
  onRegistrarPagoTrabajo,
  onEliminarPagoFactura,
  onEliminarPagoTrabajo,
  onCancelarFactura,
  onReactivarFactura,
  onCancelarNota,
  onReactivarNota,
}: {
  facturas: Factura[];
  trabajos: Trabajo[];
  clientes: Cliente[];
  vehiculos: Vehiculo[];
  onRegistrarPagoFactura: (facturaId: string, pago: Omit<PagoFactura, 'id'>) => void;
  onRegistrarPagoTrabajo: (trabajoId: string, pago: Omit<Pago, 'id'>) => void;
  onEliminarPagoFactura: (facturaId: string, pagoId: string) => void;
  onEliminarPagoTrabajo: (trabajoId: string, pagoId: string) => void;
  onCancelarFactura: (facturaId: string) => void;
  onReactivarFactura: (facturaId: string) => void;
  onCancelarNota: (trabajoId: string) => void;
  onReactivarNota: (trabajoId: string) => void;
}) {
  const hoy = getHoy();
  const [generandoComprobanteId, setGenerandoComprobanteId] = useState<string | null>(null);
  const [errorComprobante, setErrorComprobante] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<FiltroCuenta>('todos');
  const [filtroTipo, setFiltroTipo] = useState<'todos' | 'notas' | 'facturas'>('todos');
  const [clienteFiltroId, setClienteFiltroId] = useState<string>('');
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [mostrarReporte, setMostrarReporte] = useState(false);
  const [expandidoF, setExpandidoF] = useState<string | null>(null);
  const [expandidoT, setExpandidoT] = useState<string | null>(null);
  const [pagoFormF, setPagoFormF] = useState({ monto: 0, fecha: hoy, metodoPago: 'Efectivo' });
  const [pagoFormT, setPagoFormT] = useState({ monto: 0, fecha: hoy, nota: '' });
  const [confirmCancelarId, setConfirmCancelarId] = useState<string | null>(null);
  // Tracks which pago id (within the currently expanded item) is pending delete confirmation
  const [confirmEliminarPagoId, setConfirmEliminarPagoId] = useState<string | null>(null);
  const [filtroMes, setFiltroMes] = useState<string>('todos');
  const [showMesDropdown, setShowMesDropdown] = useState(false);
  const mesDropdownRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showMesDropdown) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (mesDropdownRef.current && !mesDropdownRef.current.contains(e.target as Node)) {
        setShowMesDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [showMesDropdown]);

  // Por cobrar: solo trabajos COMPLETADOS (no en progreso) sin factura formal.
  // Regla de negocio: (1) terminado, (2) facturado o nota completa → aparece en por cobrar.
  // Notas completadas SÍ aparecen (son recibos simples con saldo pendiente).
  // Se excluyen trabajos que ya tienen una Factura formal asociada (evita duplicados).
  // Se excluyen notas canceladas (folioFiscal === '__CANCELADA__').
  const legacyTrabajos = trabajos.filter(t =>
    t.estado === 'completado' &&
    !t.facturaId &&
    !facturas.some(f => f.trabajoId === t.id) &&
    t.folioFiscal !== '__CANCELADA__'
  );

  // Cancelled notas (for restore)
  const notasCanceladas = trabajos.filter(t =>
    t.estado === 'completado' &&
    t.folioFiscal === '__CANCELADA__'
  );

  // Clients that actually have records in AR
  const clientesConRegistros = clientes.filter(c =>
    facturas.some(f => f.clienteId === c.id) || legacyTrabajos.some(t => t.clienteId === c.id)
  ).sort((a, b) => a.nombre.localeCompare(b.nombre));

  // Filtered by text search (for dropdown suggestions)
  const clientesFiltrados = busquedaCliente.trim()
    ? clientesConRegistros.filter(c => c.nombre.toLowerCase().includes(busquedaCliente.toLowerCase()))
    : clientesConRegistros;

  const clienteSeleccionado = clienteFiltroId ? clientes.find(c => c.id === clienteFiltroId) ?? null : null;

  // Apply client filter first, then status filter
  const facturasPorCliente = clienteFiltroId ? facturas.filter(f => f.clienteId === clienteFiltroId) : facturas;
  const legacyPorCliente   = clienteFiltroId ? legacyTrabajos.filter(t => t.clienteId === clienteFiltroId) : legacyTrabajos;

  // Active (non-cancelled) facturas
  const facturasActivasPorCliente = facturasPorCliente.filter(f => f.notas !== 'CANCELADA');

  // Months available from current pool (for the month picker dropdown)
  const mesesDisponibles = [...new Set([
    ...facturasActivasPorCliente.map(f => f.fecha.slice(0, 7)),
    ...legacyPorCliente.map(t => t.fecha.slice(0, 7)),
  ])].filter(Boolean).sort((a, b) => b.localeCompare(a));

  const facturasFiltradas = filtroTipo === 'notas' ? [] : [...facturasActivasPorCliente]
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .filter(f => {
      if (filtro !== 'todos' && getEstadoPagoFactura(f) !== filtro) return false;
      if (filtroMes !== 'todos' && f.fecha.slice(0, 7) !== filtroMes) return false;
      return true;
    });

  const legacyFiltrados = filtroTipo === 'facturas' ? [] : legacyPorCliente.filter(t => {
    if (filtro !== 'todos' && getEstadoPago(t) !== filtro) return false;
    if (filtroMes !== 'todos' && t.fecha.slice(0, 7) !== filtroMes) return false;
    return true;
  });

  // Global total pending (all clients) — cancelled facturas excluded
  const totalPendienteGlobal = facturas.filter(f => f.notas !== 'CANCELADA' && getEstadoPagoFactura(f) !== 'pagado').reduce((s, f) => s + getSaldoFactura(f), 0)
    + legacyTrabajos.filter(t => getEstadoPago(t) !== 'pagado').reduce((s, t) => s + getSaldo(t), 0);

  // Client-specific pending total — use facturasActivasPorCliente (already excludes cancelled)
  const totalPendienteCliente = clienteFiltroId
    ? facturasActivasPorCliente.filter(f => getEstadoPagoFactura(f) !== 'pagado').reduce((s, f) => s + getSaldoFactura(f), 0)
      + legacyPorCliente.filter(t => getEstadoPago(t) !== 'pagado').reduce((s, t) => s + getSaldo(t), 0)
    : 0;

  const totalPendiente = clienteFiltroId ? totalPendienteCliente : totalPendienteGlobal;

  // Counts scoped to the active month filter (so badges match the visible list)
  const facturasPorMes = filtroMes === 'todos' ? facturasActivasPorCliente
    : facturasActivasPorCliente.filter(f => f.fecha.slice(0, 7) === filtroMes);
  const legacyPorMes = filtroMes === 'todos' ? legacyPorCliente
    : legacyPorCliente.filter(t => t.fecha.slice(0, 7) === filtroMes);

  const counts = {
    todos:     facturasPorMes.length + legacyPorMes.length,
    pendiente: facturasPorMes.filter(f => getEstadoPagoFactura(f) === 'pendiente').length + legacyPorMes.filter(t => getEstadoPago(t) === 'pendiente').length,
    parcial:   facturasPorMes.filter(f => getEstadoPagoFactura(f) === 'parcial').length  + legacyPorMes.filter(t => getEstadoPago(t) === 'parcial').length,
    pagado:    facturasPorMes.filter(f => getEstadoPagoFactura(f) === 'pagado').length   + legacyPorMes.filter(t => getEstadoPago(t) === 'pagado').length,
  };

  const limpiarFiltroCliente = () => {
    setClienteFiltroId('');
    setBusquedaCliente('');
    setFiltro('todos');
  };

  return (
    <div>
      {mostrarReporte && clienteSeleccionado && (
        <ReporteCliente
          cliente={clienteSeleccionado}
          facturas={facturasActivasPorCliente}
          trabajos={legacyPorCliente}
          vehiculos={vehiculos}
          onCerrar={() => setMostrarReporte(false)}
        />
      )}

      <SectionTitle title="Cuentas por Cobrar" subtitle="Pagos de clientes: facturas emitidas y trabajos pendientes de cobro." />

      {/* ── Búsqueda / filtro por cliente ── */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-4 mb-5">
        <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-end">
          <div className="flex-1 w-full">
            <Label>🔍 Buscar cliente</Label>
            {clienteSeleccionado ? (
              <div className="flex items-center gap-2 mt-1 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                <span className="font-semibold text-indigo-800 flex-1">{clienteSeleccionado.nombre}</span>
                {clienteSeleccionado.telefono && <span className="text-xs text-indigo-500">{clienteSeleccionado.telefono}</span>}
                <button type="button" onClick={limpiarFiltroCliente} className="text-indigo-400 hover:text-indigo-700 text-lg font-bold leading-none ml-1">×</button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  type="text"
                  placeholder="Nombre del cliente..."
                  value={busquedaCliente}
                  onChange={e => setBusquedaCliente(e.target.value)}
                />
                {busquedaCliente && clientesFiltrados.length > 0 && (
                  <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-52 overflow-y-auto">
                    {clientesFiltrados.map(c => {
                      const saldo = facturas.filter(f => f.clienteId === c.id && f.notas !== 'CANCELADA' && getEstadoPagoFactura(f) !== 'pagado').reduce((s, f) => s + getSaldoFactura(f), 0)
                        + legacyTrabajos.filter(t => t.clienteId === c.id && getEstadoPago(t) !== 'pagado').reduce((s, t) => s + getSaldo(t), 0);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className="w-full text-left px-4 py-2.5 hover:bg-indigo-50 transition-colors border-b border-slate-100 last:border-0 flex items-center justify-between gap-3"
                          onClick={() => { setClienteFiltroId(c.id); setBusquedaCliente(''); }}
                        >
                          <div>
                            <span className="font-semibold text-slate-800 text-sm">{c.nombre}</span>
                            {c.telefono && <span className="text-xs text-slate-400 ml-2">{c.telefono}</span>}
                          </div>
                          {saldo > 0 && <span className="text-xs font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full shrink-0">Debe ${fmt(saldo)}</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
                {busquedaCliente && clientesFiltrados.length === 0 && (
                  <div className="absolute z-20 top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg px-4 py-3 text-sm text-slate-400">
                    No se encontró ningún cliente con ese nombre
                  </div>
                )}
              </div>
            )}
          </div>

          {clienteSeleccionado && (
            <Btn
              variant="primary"
              size="sm"
              onClick={() => setMostrarReporte(true)}
              disabled={totalPendienteCliente === 0}
            >
              📄 Ver Reporte
            </Btn>
          )}
        </div>

        {!clienteSeleccionado && clientesConRegistros.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="text-xs text-slate-400 self-center">Pendientes:</span>
            {clientesConRegistros
              .filter(c => {
                const s = facturas.filter(f => f.clienteId === c.id && f.notas !== 'CANCELADA' && getEstadoPagoFactura(f) !== 'pagado').reduce((a, f) => a + getSaldoFactura(f), 0)
                  + legacyTrabajos.filter(t => t.clienteId === c.id && getEstadoPago(t) !== 'pagado').reduce((a, t) => a + getSaldo(t), 0);
                return s > 0;
              })
              .slice(0, 6)
              .map(c => {
                const saldo = facturas.filter(f => f.clienteId === c.id && f.notas !== 'CANCELADA' && getEstadoPagoFactura(f) !== 'pagado').reduce((s, f) => s + getSaldoFactura(f), 0)
                  + legacyTrabajos.filter(t => t.clienteId === c.id && getEstadoPago(t) !== 'pagado').reduce((s, t) => s + getSaldo(t), 0);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setClienteFiltroId(c.id)}
                    className="text-xs font-semibold px-3 py-1 rounded-full bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 transition-colors"
                  >
                    {c.nombre} · ${fmt(saldo)}
                  </button>
                );
              })
            }
          </div>
        )}
      </div>

      {/* ── Total por cobrar ── */}
      {totalPendiente > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl px-5 py-4 mb-5 flex flex-wrap gap-6 items-center justify-between">
          <div>
            <div className="text-xs font-bold text-rose-500 uppercase tracking-widest mb-1">
              {clienteSeleccionado ? `Saldo pendiente — ${clienteSeleccionado.nombre}` : 'Total por Cobrar'}
            </div>
            <div className="text-2xl font-extrabold text-rose-700">${fmt(totalPendiente)}</div>
          </div>
          {clienteSeleccionado && (
            <Btn variant="primary" size="sm" onClick={() => setMostrarReporte(true)}>
              📄 Generar Reporte
            </Btn>
          )}
        </div>
      )}

      <div className="flex gap-2 mb-3 flex-wrap">
        {(['todos','pendiente','parcial','pagado'] as FiltroCuenta[]).map(f => (
          <button key={f} onClick={() => setFiltro(f)}
            className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-all ${filtro === f ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600'}`}>
            {f === 'todos' ? 'Todos' : BADGE_ESTADO[f].label} ({counts[f]})
          </button>
        ))}
      </div>

      {/* ── Filtro por tipo ── */}
      <div className="flex gap-2 mb-5 flex-wrap">
        {([
          { key: 'todos', label: '📋 Todo' },
          { key: 'notas', label: '📄 Solo notas' },
          { key: 'facturas', label: '🧾 Solo facturas' },
        ] as const).map(({ key, label }) => (
          <button key={key} onClick={() => setFiltroTipo(key)}
            className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-all ${filtroTipo === key ? 'bg-slate-800 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-800'}`}>
            {label}
          </button>
        ))}
      </div>

      {/* ── Filtro por mes ── */}
      <div className="flex gap-2 mb-5 flex-wrap">
        <div className="relative" ref={mesDropdownRef}>
          <button
            type="button"
            aria-haspopup="listbox"
            data-testid="mes-dropdown-cobrar"
            aria-expanded={showMesDropdown}
            onClick={() => setShowMesDropdown(v => !v)}
            onKeyDown={e => e.key === 'Escape' && setShowMesDropdown(false)}
            className={`flex items-center gap-1.5 px-4 py-3 rounded-full text-sm font-semibold transition-all ${filtroMes !== 'todos' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600'}`}
          >
            📅 {filtroMes === 'todos' ? 'Todos los meses' : mesLabel(filtroMes)} ▾
          </button>
          {showMesDropdown && (
            <div role="listbox" aria-label="Seleccionar mes" className="absolute z-30 top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg min-w-[190px] max-h-[60vh] overflow-y-auto">
              <button
                type="button"
                role="option"
                aria-selected={filtroMes === 'todos'}
                onClick={() => { setFiltroMes('todos'); setShowMesDropdown(false); }}
                className={`w-full text-left px-4 py-3 text-sm transition-colors hover:bg-indigo-50 ${filtroMes === 'todos' ? 'font-bold text-indigo-700 bg-indigo-50' : 'text-slate-700'}`}
              >
                Todos los meses
              </button>
              {mesesDisponibles.map(mes => (
                <button
                  key={mes}
                  type="button"
                  role="option"
                  aria-selected={filtroMes === mes}
                  onClick={() => { setFiltroMes(mes); setShowMesDropdown(false); }}
                  className={`w-full text-left px-4 py-3 text-sm border-t border-slate-100 transition-colors hover:bg-indigo-50 capitalize ${filtroMes === mes ? 'font-bold text-indigo-700 bg-indigo-50' : 'text-slate-700'}`}
                >
                  {mesLabel(mes)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── NOTAS first (por solicitud de Sofia) ── */}
      {legacyFiltrados.length > 0 && (
        <div className="mb-4">
          <h3 className="text-sm font-bold text-slate-600 mb-2 uppercase tracking-wide">📄 Notas</h3>
          <div className="space-y-2">
            {legacyFiltrados.map(trabajo => {
              const cliente  = clientes.find(c => c.id === trabajo.clienteId);
              const vehiculo = vehiculos.find(v => v.id === trabajo.vehiculoId);
              const estado   = getEstadoPago(trabajo);
              const montoPag = getMontoPagado(trabajo);
              const saldo    = getSaldo(trabajo);
              const badge    = BADGE_ESTADO[estado];
              const isExp    = expandidoT === trabajo.id;
              return (
                <div key={trabajo.id} className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className={`grid grid-cols-1 sm:grid-cols-6 gap-2 items-center px-4 py-3 ${isExp ? 'bg-slate-50' : 'bg-white hover:bg-slate-50'} transition-colors`}>
                    <div className="sm:col-span-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-800 text-sm">{cliente?.nombre ?? '—'}</span>
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex gap-2 flex-wrap">
                        <span>{formatearFecha(trabajo.fecha)}</span>
                        {vehiculo && <span>· {[vehiculo.anio, vehiculo.marca, vehiculo.modelo].filter(Boolean).join(' ')}</span>}
                        <span>· {trabajo.descripcion}</span>
                      </div>
                    </div>
                    <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Total</div><div className="font-semibold text-slate-800">${fmt(trabajo.total)}</div></div>
                    <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Pagado</div><div className="font-semibold text-emerald-600">${fmt(montoPag)}</div></div>
                    <div className="flex items-center justify-between sm:justify-end gap-2">
                      <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Saldo</div><div className={`font-bold ${saldo > 0 ? 'text-rose-600' : 'text-slate-400'}`}>${fmt(saldo)}</div></div>
                      {estado === 'pagado' && (
                        <button
                          type="button"
                          onClick={() => {
                            setGenerandoComprobanteId(trabajo.id);
                            generarComprobantePago(
                              trabajo,
                              clientes.find(c => c.id === trabajo.clienteId),
                              vehiculos.find(v => v.id === trabajo.vehiculoId)
                            ).catch((err: unknown) => {
                              console.error('[cuentas] generarComprobantePago error:', err);
                              setErrorComprobante('No se pudo generar el comprobante. Intenta de nuevo.');
                              setTimeout(() => setErrorComprobante(null), 4000);
                            }).finally(() => setGenerandoComprobanteId(null));
                          }}
                          disabled={generandoComprobanteId === trabajo.id}
                          className="text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-3 min-h-[44px] rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          title="Generar comprobante de pago"
                        >
                          {generandoComprobanteId === trabajo.id ? '⏳' : '🧾 Comprobante'}
                        </button>
                      )}
                      <Btn size="sm" variant={isExp ? 'ghost' : estado !== 'pagado' ? 'success' : 'ghost'} onClick={() => { setExpandidoT(isExp ? null : trabajo.id); setPagoFormT({ monto: 0, fecha: hoy, nota: '' }); setConfirmCancelarId(null); setConfirmEliminarPagoId(null); }}>
                        {isExp ? '✕' : estado !== 'pagado' ? '+ Pago' : 'Ver'}
                      </Btn>
                    </div>
                  </div>
                  {isExp && (
                    <div className="px-4 pb-4 pt-3 bg-slate-50 border-t border-slate-200 space-y-3">
                      {(trabajo.pagos ?? []).length > 0 && (
                        <div>
                          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Historial de pagos</p>
                          <div className="space-y-1">
                            {(trabajo.pagos ?? []).map(p => (
                              <div key={p.id}>
                                <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm">
                                  <div className="flex gap-3">
                                    <span className="text-slate-500">{formatearFecha(p.fecha)}</span>
                                    {p.nota && <span className="text-slate-500 italic">{p.nota}</span>}
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-emerald-600">+ ${fmt(p.monto)}</span>
                                    {confirmEliminarPagoId !== p.id && (
                                      <button
                                        type="button"
                                        title="Eliminar pago"
                                        onClick={() => setConfirmEliminarPagoId(p.id)}
                                        className="text-slate-300 hover:text-rose-500 transition-colors text-base leading-none ml-1"
                                      >🗑</button>
                                    )}
                                  </div>
                                </div>
                                {confirmEliminarPagoId === p.id && (
                                  <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 mt-1 flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-semibold text-amber-800 flex-1">¿Eliminar este pago de ${fmt(p.monto)}? El saldo se reajustará.</span>
                                    <button type="button" onClick={() => { onEliminarPagoTrabajo(trabajo.id, p.id); setConfirmEliminarPagoId(null); }} className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors">Sí, eliminar</button>
                                    <button type="button" onClick={() => setConfirmEliminarPagoId(null)} className="px-3 py-1 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors">Cancelar</button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {estado !== 'pagado' && (
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <div><Label>Fecha</Label><Input type="date" value={pagoFormT.fecha} onChange={e => setPagoFormT(f => ({ ...f, fecha: e.target.value }))} /></div>
                          <div><Label>Monto ($)</Label><Input type="number" placeholder="0.00" min="0.01" step="0.01" value={pagoFormT.monto || ''} onChange={e => setPagoFormT(f => ({ ...f, monto: Number(e.target.value) }))} /></div>
                          <div><Label>Nota</Label><Input type="text" placeholder="Efectivo, transferencia..." value={pagoFormT.nota} onChange={e => setPagoFormT(f => ({ ...f, nota: e.target.value }))} /></div>
                          <div className="flex items-end"><Btn variant="success" fullWidth disabled={pagoFormT.monto <= 0} onClick={() => { onRegistrarPagoTrabajo(trabajo.id, { monto: Math.min(pagoFormT.monto, saldo), fecha: pagoFormT.fecha, nota: pagoFormT.nota || undefined }); setPagoFormT({ monto: 0, fecha: hoy, nota: '' }); setExpandidoT(null); }}>✓ Registrar</Btn></div>
                        </div>
                      )}
                      {estado === 'pagado' && <p className="text-xs text-emerald-600 font-semibold text-center">✅ Completamente pagado.</p>}
                      {/* Cancelar nota */}
                      {confirmCancelarId === trabajo.id ? (
                        <div className="bg-rose-50 border border-rose-300 rounded-lg px-4 py-3 flex items-center gap-3 flex-wrap">
                          <span className="text-xs font-semibold text-rose-800 flex-1">⚠️ ¿Cancelar esta nota? Se ocultará de cuentas por cobrar. Puedes reactivarla después.</span>
                          <button type="button" onClick={() => { onCancelarNota(trabajo.id); setConfirmCancelarId(null); setExpandidoT(null); }} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors">Sí, cancelar</button>
                          <button type="button" onClick={() => setConfirmCancelarId(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors">No</button>
                        </div>
                      ) : (
                        <div className="flex justify-end">
                          <button type="button" onClick={() => setConfirmCancelarId(trabajo.id)} className="text-xs text-rose-500 hover:text-rose-700 font-medium transition-colors">🚫 Cancelar nota</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── FACTURAS below notas ── */}
      {facturasFiltradas.length > 0 && (
        <div className="mb-4">
          <h3 className="text-sm font-bold text-slate-600 mb-2 uppercase tracking-wide">🧾 Facturas emitidas</h3>
          <div className="space-y-2">
            {facturasFiltradas.map(factura => {
              const cliente  = clientes.find(c => c.id === factura.clienteId);
              const estado   = getEstadoPagoFactura(factura);
              const montoPag = getMontoPagadoFactura(factura);
              const saldo    = getSaldoFactura(factura);
              const badge    = BADGE_ESTADO[estado];
              const isExp    = expandidoF === factura.id;
              return (
                <div key={factura.id} className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className={`grid grid-cols-1 sm:grid-cols-6 gap-2 items-center px-4 py-3 ${isExp ? 'bg-slate-50' : 'bg-white hover:bg-slate-50'} transition-colors`}>
                    <div className="sm:col-span-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">{factura.numeroFactura}</span>
                        <span className="font-semibold text-slate-800 text-sm">{cliente?.nombre ?? '—'}</span>
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">{formatearFecha(factura.fecha)}</div>
                    </div>
                    <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Total</div><div className="font-semibold text-slate-800">${fmt(factura.total)}</div></div>
                    <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Pagado</div><div className="font-semibold text-emerald-600">${fmt(montoPag)}</div></div>
                    <div className="flex items-center justify-between sm:justify-end gap-2">
                      <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Saldo</div><div className={`font-bold ${saldo > 0 ? 'text-rose-600' : 'text-slate-400'}`}>${fmt(saldo)}</div></div>
                      <Btn size="sm" variant={isExp ? 'ghost' : estado !== 'pagado' ? 'success' : 'ghost'}
                        onClick={() => { setExpandidoF(isExp ? null : factura.id); setPagoFormF({ monto: 0, fecha: hoy, metodoPago: 'Efectivo' }); setConfirmCancelarId(null); setConfirmEliminarPagoId(null); }}>
                        {isExp ? '✕' : estado !== 'pagado' ? '+ Pago' : 'Ver'}
                      </Btn>
                    </div>
                  </div>
                  {isExp && (
                    <div className="px-4 pb-4 pt-3 bg-slate-50 border-t border-slate-200 space-y-3">
                      {(factura.pagos ?? []).length > 0 && (
                        <div>
                          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Historial de pagos</p>
                          <div className="space-y-1">
                            {(factura.pagos ?? []).map(p => (
                              <div key={p.id}>
                                <div className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm">
                                  <div className="flex gap-3">
                                    <span className="text-slate-500">{formatearFecha(p.fecha)}</span>
                                    <span className="text-slate-500">{p.metodoPago}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-emerald-600">+ ${fmt(p.monto)}</span>
                                    {confirmEliminarPagoId !== p.id && (
                                      <button
                                        type="button"
                                        title="Eliminar pago"
                                        onClick={() => setConfirmEliminarPagoId(p.id)}
                                        className="text-slate-300 hover:text-rose-500 transition-colors text-base leading-none ml-1"
                                      >🗑</button>
                                    )}
                                  </div>
                                </div>
                                {confirmEliminarPagoId === p.id && (
                                  <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 mt-1 flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-semibold text-amber-800 flex-1">¿Eliminar este pago de ${fmt(p.monto)}? El saldo se reajustará.</span>
                                    <button type="button" onClick={() => { onEliminarPagoFactura(factura.id, p.id); setConfirmEliminarPagoId(null); }} className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors">Sí, eliminar</button>
                                    <button type="button" onClick={() => setConfirmEliminarPagoId(null)} className="px-3 py-1 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors">Cancelar</button>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {estado !== 'pagado' && (
                        <div>
                          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Registrar Pago</p>
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            <div><Label>Fecha</Label><Input type="date" value={pagoFormF.fecha} onChange={e => setPagoFormF(f => ({ ...f, fecha: e.target.value }))} /></div>
                            <div><Label>Monto ($)</Label><Input type="number" placeholder="0.00" min="0.01" step="0.01" value={pagoFormF.monto || ''} onChange={e => setPagoFormF(f => ({ ...f, monto: Number(e.target.value) }))} /></div>
                            <div><Label>Método</Label>
                              <Select value={pagoFormF.metodoPago} onChange={e => setPagoFormF(f => ({ ...f, metodoPago: e.target.value }))}>
                                {['Efectivo','Transferencia','Tarjeta','Cheque','Otro'].map(m => <option key={m}>{m}</option>)}
                              </Select></div>
                            <div className="flex items-end"><Btn variant="success" fullWidth disabled={pagoFormF.monto <= 0} onClick={() => { onRegistrarPagoFactura(factura.id, { monto: Math.min(pagoFormF.monto, saldo), fecha: pagoFormF.fecha, metodoPago: pagoFormF.metodoPago }); setPagoFormF({ monto: 0, fecha: hoy, metodoPago: 'Efectivo' }); setExpandidoF(null); }}>✓ Registrar</Btn></div>
                          </div>
                        </div>
                      )}
                      {estado === 'pagado' && <p className="text-xs text-emerald-600 font-semibold text-center">✅ Esta factura está completamente pagada.</p>}
                      {/* Cancelar desde cuentas */}
                      {confirmCancelarId === factura.id ? (
                        <div className="bg-rose-50 border border-rose-300 rounded-lg px-4 py-3 flex items-center gap-3 flex-wrap">
                          <span className="text-xs font-semibold text-rose-800 flex-1">⚠️ ¿Cancelar esta factura? Se ocultará de todas las vistas. Puedes reactivarla en el módulo Facturas.</span>
                          <button type="button" onClick={() => { onCancelarFactura(factura.id); setConfirmCancelarId(null); setExpandidoF(null); }} className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors">Sí, cancelar</button>
                          <button type="button" onClick={() => setConfirmCancelarId(null)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50 transition-colors">No</button>
                        </div>
                      ) : (
                        <div className="flex justify-end">
                          <button type="button" onClick={() => setConfirmCancelarId(factura.id)} className="text-xs text-rose-500 hover:text-rose-700 font-medium transition-colors">🚫 Cancelar factura</button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Notas canceladas restore */}
      {notasCanceladas.length > 0 && (
        <div className="mt-3">
          <details>
            <summary className="text-xs text-slate-500 cursor-pointer hover:text-slate-700 font-medium">
              Ver notas canceladas ({notasCanceladas.length})
            </summary>
            <div className="mt-2 space-y-1">
              {notasCanceladas.map(t => {
                const cl = clientes.find(c => c.id === t.clienteId);
                return (
                  <div key={t.id} className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-4 py-2 opacity-60">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm text-slate-500 line-through">{cl?.nombre ?? '—'}</span>
                      <span className="text-xs text-slate-400">{formatearFecha(t.fecha)} · {t.descripcion}</span>
                      <span className="text-xs bg-rose-100 text-rose-600 font-semibold px-2 py-0.5 rounded-full">Cancelada</span>
                    </div>
                    <button type="button" onClick={() => onReactivarNota(t.id)} className="text-xs text-indigo-600 hover:text-indigo-800 font-medium ml-4 flex-shrink-0">↩ Reactivar</button>
                  </div>
                );
              })}
            </div>
          </details>
        </div>
      )}

      {facturasFiltradas.length === 0 && legacyFiltrados.length === 0 && (
        <div className="text-center py-14 text-slate-400">
          <div className="text-5xl mb-3">💰</div>
          <p className="font-medium text-slate-500">
            {filtroMes !== 'todos'
              ? `Sin registros para ${mesLabel(filtroMes)}`
              : clienteSeleccionado
                ? `${clienteSeleccionado.nombre} no tiene registros${filtro !== 'todos' ? ` con estado "${BADGE_ESTADO[filtro as 'pendiente'|'parcial'|'pagado'].label}"` : ''}`
                : filtro === 'todos' ? 'Sin registros' : `Sin registros con estado "${BADGE_ESTADO[filtro as 'pendiente'|'parcial'|'pagado'].label}"`
            }
          </p>
          {filtroMes !== 'todos' && (
            <button type="button" onClick={() => setFiltroMes('todos')} className="mt-3 px-4 py-3 text-indigo-600 font-semibold hover:underline text-sm">Ver todos los meses →</button>
          )}
          {clienteSeleccionado && filtroMes === 'todos' && <button type="button" onClick={limpiarFiltroCliente} className="mt-2 text-indigo-600 font-semibold hover:underline text-sm">Ver todos los clientes →</button>}
        </div>
      )}

    {errorComprobante && (
    <div role="alert" aria-live="assertive"
      className="fixed bottom-4 left-4 right-4 z-50 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-4 py-3 shadow-lg text-sm font-medium">
      {errorComprobante}
    </div>
  )}
  </div>
  );
}

// ─── VistaCuentasPorPagar ─────────────────────────────────────────────────────

export function VistaCuentasPorPagar({
  ordenes,
  proveedores,
  trabajos,
  clientes,
  vehiculos,
  onRegistrarPago,
  onIrAOrdenes,
  onPagarServicioExterno,
  onAnularOrden,
}: {
  ordenes: OrdenCompra[];
  proveedores: Proveedor[];
  trabajos: Trabajo[];
  clientes: Cliente[];
  vehiculos: Vehiculo[];
  onRegistrarPago: (ordenId: string, pago: Omit<PagoCompra, 'id'>) => void;
  onIrAOrdenes: () => void;
  onPagarServicioExterno: (trabajoId: string, itemId: string, pago: Omit<PagoServicioExterno, 'id'>) => void;
  onAnularOrden?: (ordenId: string) => Promise<void> | void;
}) {
  const hoy = getHoy();
  const [tabPago, setTabPago] = useState<'refacciones' | 'servicios'>('refacciones');
  const [expandido, setExpandido] = useState<string | null>(null);
  const [pagoForm, setPagoForm] = useState({ monto: 0, fecha: hoy, metodoPago: 'Efectivo', nota: '' });
  const [filtro, setFiltro] = useState<'todos'|'pendiente'|'parcial'|'pagado'>('todos');
  const [filtroProveedorId, setFiltroProveedorId] = useState('');
  const [confirmAnularId, setConfirmAnularId] = useState<string | null>(null);
  const [isAnulando, setIsAnulando] = useState(false);
  const [errorAnular, setErrorAnular] = useState<string | null>(null);
  const [filtroMesPagar, setFiltroMesPagar] = useState<string>('todos');
  const [showMesPagarDropdown, setShowMesPagarDropdown] = useState(false);
  const mesPagarDropdownRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showMesPagarDropdown) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (mesPagarDropdownRef.current && !mesPagarDropdownRef.current.contains(e.target as Node)) {
        setShowMesPagarDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [showMesPagarDropdown]);

  // ── Cancelar saldo — confirmación ─────────────────────────────────────────
  const [confirmCancelarOrden, setConfirmCancelarOrden]     = useState<{ id: string; saldo: number; prov: string } | null>(null);
  const [confirmCancelarServicio, setConfirmCancelarServicio] = useState<{ trabajoId: string; itemId: string; saldo: number; concepto: string } | null>(null);

  // ── Servicios externos — collect from trabajos ─────────────────────────────
  const [expandidoProv, setExpandidoProv]   = useState<string | null>(null);
  const [expandidoItem, setExpandidoItem]   = useState<string | null>(null);
  const [pagoServForm, setPagoServForm]     = useState({ monto: 0, fecha: hoy, metodoPago: 'Efectivo', nota: '' });

  // Aggregate all external ManoDeObraItems across all trabajos.
  // Dual filter: explicit tipo='externo' OR items with a costoTaller set (belt-and-suspenders
  // in case the tipo field wasn't returned from the DB JSONB round-trip).
  type ExtItem = { item: ManoDeObraItem; trabajoId: string; trabajoDesc: string; trabajoFecha: string; clienteNombre: string; vehiculoLabel: string };
  const extItems: ExtItem[] = trabajos.flatMap(t =>
    (t.manoDeObraItems ?? [])
      .filter(i =>
        i.tipo === 'externo' ||
        (i.costoTaller != null && i.costoTaller > 0 && i.tipo !== 'interno')
      )
      .map(i => {
        const cli = clientes.find(c => c.id === t.clienteId);
        const veh = vehiculos.find(v => v.id === t.vehiculoId);
        return {
          item: i,
          trabajoId: t.id,
          trabajoDesc: t.descripcion,
          trabajoFecha: t.fecha,
          clienteNombre: cli?.nombre ?? '—',
          vehiculoLabel: veh ? `${veh.anio} ${veh.marca} ${veh.modelo}`.trim() : '—',
        };
      })
  );

  // Auto-switch to the Servicios tab whenever external items are present.
  // This prevents UX confusion where Sofia is on the Refacciones (default) tab
  // and doesn't notice the new 🏭 Servicios Externos sub-tab.
  useEffect(() => {
    if (extItems.length > 0) setTabPago('servicios');
  }, [extItems.length]);

  // Group by proveedorId (or fall back to proveedorNombre) — filtered by month if set
  const extItemsFiltradosMes = filtroMesPagar === 'todos'
    ? extItems
    : extItems.filter(ei => ei.trabajoFecha.slice(0, 7) === filtroMesPagar);

  type ProvGroup = { key: string; nombre: string; items: ExtItem[]; saldoTotal: number; costoTotal: number };
  const provGroups = (() => {
    const map = new Map<string, ProvGroup>();
    for (const ei of extItemsFiltradosMes) {
      const key = ei.item.proveedorId ?? `sin-prov:${ei.item.proveedorNombre ?? 'Externo'}`;
      const nombre = ei.item.proveedorNombre ?? (proveedores.find(p => p.id === ei.item.proveedorId)?.nombre ?? 'Sin proveedor');
      if (!map.has(key)) map.set(key, { key, nombre, items: [], saldoTotal: 0, costoTotal: 0 });
      const g = map.get(key)!;
      g.items.push(ei);
      g.costoTotal += ei.item.costoTaller ?? 0;
      g.saldoTotal += getSaldoServicio(ei.item);
    }
    return [...map.values()].sort((a, b) => b.saldoTotal - a.saldoTotal);
  })();

  const totalServiciosPendiente = provGroups.reduce((s, g) => s + g.saldoTotal, 0);

  const handlePagoServicio = (trabajoId: string, itemId: string, saldo: number) => {
    if (pagoServForm.monto <= 0) return;
    onPagarServicioExterno(trabajoId, itemId, {
      monto: Math.min(pagoServForm.monto, saldo),
      fecha: pagoServForm.fecha,
      metodoPago: pagoServForm.metodoPago,
      nota: pagoServForm.nota || undefined,
    });
    setPagoServForm({ monto: 0, fecha: hoy, metodoPago: 'Efectivo', nota: '' });
    setExpandidoItem(null);
  };

  // ── Refacciones (PO-based) ─────────────────────────────────────────────────
  const ordenesPagables = ordenes.filter(o => o.estado === 'recibida');

  // Months available across ordenes + servicios externos (for the month picker)
  const mesesDisponiblesPagar = [...new Set([
    ...ordenesPagables.map(o => o.fecha.slice(0, 7)),
    ...extItems.map(ei => ei.trabajoFecha.slice(0, 7)),
  ])].filter(Boolean).sort((a, b) => b.localeCompare(a));

  const ordenesFiltradas = [...ordenesPagables]
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
    .filter(o => {
      if (filtro !== 'todos' && getEstadoPagoOrden(o) !== filtro) return false;
      if (filtroProveedorId && o.proveedorId !== filtroProveedorId) return false;
      if (filtroMesPagar !== 'todos' && o.fecha.slice(0, 7) !== filtroMesPagar) return false;
      return true;
    });

  // Counts scoped to month filter only (not status/proveedor) so badges match list
  const ordenesPorMes = filtroMesPagar === 'todos' ? ordenesPagables
    : ordenesPagables.filter(o => o.fecha.slice(0, 7) === filtroMesPagar);

  const counts = {
    todos:     ordenesPorMes.length,
    pendiente: ordenesPorMes.filter(o => getEstadoPagoOrden(o) === 'pendiente').length,
    parcial:   ordenesPorMes.filter(o => getEstadoPagoOrden(o) === 'parcial').length,
    pagado:    ordenesPorMes.filter(o => getEstadoPagoOrden(o) === 'pagado').length,
  };
  const totalPendiente = ordenesPagables.filter(o => getEstadoPagoOrden(o) !== 'pagado').reduce((s, o) => s + getSaldoOrden(o), 0);

  // Total por pagar al proveedor seleccionado (Feature: supplier-specific total)
  const totalPendienteProveedor = filtroProveedorId
    ? ordenesFiltradas.filter(o => getEstadoPagoOrden(o) !== 'pagado').reduce((s, o) => s + getSaldoOrden(o), 0)
    : null;
  const nombreProveedorSeleccionado = filtroProveedorId
    ? proveedores.find(p => p.id === filtroProveedorId)?.nombre ?? 'Proveedor'
    : null;

  const totalPagadoPorProveedor = (() => {
    const map: Record<string, number> = {};
    for (const o of ordenesFiltradas) {
      map[o.proveedorId] = (map[o.proveedorId] ?? 0) + getMontoPagadoOrden(o);
    }
    return map;
  })();

  const handlePago = (ordenId: string, saldo: number) => {
    if (pagoForm.monto <= 0) return;
    onRegistrarPago(ordenId, {
      monto: Math.min(pagoForm.monto, saldo),
      fecha: pagoForm.fecha,
      metodoPago: pagoForm.metodoPago,
      nota: pagoForm.nota || undefined,
    });
    setPagoForm({ monto: 0, fecha: hoy, metodoPago: 'Efectivo', nota: '' });
    setExpandido(null);
  };

  const handleCancelarSaldoOrden = (ordenId: string, saldo: number) => {
    onRegistrarPago(ordenId, { monto: saldo, fecha: hoy, metodoPago: 'Cancelado', nota: '__CANCELADO__' });
    setConfirmCancelarOrden(null);
    setExpandido(null);
  };

  const handleCancelarSaldoServicio = (trabajoId: string, itemId: string, saldo: number) => {
    onPagarServicioExterno(trabajoId, itemId, { monto: saldo, fecha: hoy, metodoPago: 'Cancelado', nota: '__CANCELADO__' });
    setConfirmCancelarServicio(null);
    setExpandidoItem(null);
  };

  const totalServiciosBadge = provGroups.filter(g => g.saldoTotal > 0).length;

  return (
    <div>
      <SectionTitle title="Cuentas por Pagar" subtitle="Pagos pendientes a proveedores de refacciones y servicios externos." />

      {/* ── Confirmación: cancelar saldo OC ── */}
      {confirmCancelarOrden && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true" aria-label="Confirmar cancelación de saldo">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6">
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">🚫</div>
              <h2 className="text-lg font-bold text-slate-800">¿Cancelar saldo pendiente?</h2>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4 text-sm text-amber-700">
              El saldo de <strong>${fmt(confirmCancelarOrden.saldo)}</strong> con <strong>{confirmCancelarOrden.prov}</strong> quedará en cero. El inventario <strong>no se modifica</strong>.
            </div>
            <p className="text-xs text-slate-500 text-center mb-5">Esto aplica si recibiste un descuento u otro ajuste del proveedor.</p>
            <div className="flex gap-3">
              <Btn variant="ghost" fullWidth onClick={() => setConfirmCancelarOrden(null)}>Volver</Btn>
              <Btn variant="danger" fullWidth onClick={() => handleCancelarSaldoOrden(confirmCancelarOrden.id, confirmCancelarOrden.saldo)}>Sí, cancelar saldo</Btn>
            </div>
          </div>
        </div>
      )}

      {/* ── Confirmación: cancelar saldo servicio ── */}
      {confirmCancelarServicio && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true" aria-label="Confirmar cancelación de servicio">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6">
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">🚫</div>
              <h2 className="text-lg font-bold text-slate-800">¿Cancelar saldo de servicio?</h2>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4 text-sm text-amber-700">
              El saldo de <strong>${fmt(confirmCancelarServicio.saldo)}</strong> por <strong>{confirmCancelarServicio.concepto}</strong> quedará en cero. El servicio queda registrado pero sin costo pendiente.
            </div>
            <div className="flex gap-3">
              <Btn variant="ghost" fullWidth onClick={() => setConfirmCancelarServicio(null)}>Volver</Btn>
              <Btn variant="danger" fullWidth onClick={() => handleCancelarSaldoServicio(confirmCancelarServicio.trabajoId, confirmCancelarServicio.itemId, confirmCancelarServicio.saldo)}>Sí, cancelar saldo</Btn>
            </div>
          </div>
        </div>
      )}

      {/* ── Sub-tabs ─────────────────────────────────────────── */}
      <div className="flex gap-1 mb-6 bg-slate-100 rounded-xl p-1 w-fit">
        <button
          onClick={() => setTabPago('refacciones')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            tabPago === 'refacciones' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          🏪 Refacciones
          {totalPendiente > 0 && (
            <span className="text-xs bg-rose-100 text-rose-600 font-bold px-1.5 py-0.5 rounded-full">
              {ordenesPagables.filter(o => getEstadoPagoOrden(o) !== 'pagado').length}
            </span>
          )}
        </button>
        <button
          onClick={() => setTabPago('servicios')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
            tabPago === 'servicios' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          🏭 Servicios Externos
          {totalServiciosBadge > 0 && (
            <span className="text-xs bg-orange-100 text-orange-700 font-bold px-1.5 py-0.5 rounded-full">
              {totalServiciosBadge}
            </span>
          )}
        </button>
      </div>

      {/* ════════════════════════════════════════════════════════
          TAB: SERVICIOS EXTERNOS
      ════════════════════════════════════════════════════════ */}
      {tabPago === 'servicios' && (
        <div>
          {extItems.length === 0 ? (
            <div className="text-center py-14 text-slate-400">
              <div className="text-5xl mb-3">🏭</div>
              <p className="font-medium text-slate-500">Sin servicios externos registrados</p>
              <p className="text-sm mt-1">
                Los servicios externos aparecen aquí cuando agregas un &quot;Servicio Externo&quot; en una orden de trabajo.
              </p>
            </div>
          ) : (
            <div>
              {totalServiciosPendiente > 0 && (
                <div className="bg-orange-50 border border-orange-200 rounded-xl px-5 py-4 mb-5 flex flex-wrap gap-6 items-center">
                  <div>
                    <div className="text-xs font-bold text-orange-600 uppercase tracking-widest mb-1">Total por Pagar — Servicios</div>
                    <div className="text-2xl font-extrabold text-orange-700">${fmt(totalServiciosPendiente)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-orange-500 mb-1">Proveedores con saldo</div>
                    <div className="text-lg font-bold text-orange-600">{provGroups.filter(g => g.saldoTotal > 0).length}</div>
                  </div>
                </div>
              )}

              <div className="space-y-3">
                {provGroups.map(grupo => {
                  const isExpProv = expandidoProv === grupo.key;
                  const itemsPendientes = grupo.items.filter(ei => getEstadoServicio(ei.item) !== 'pagado');

                  return (
                    <div key={grupo.key} className="border border-slate-200 rounded-xl overflow-hidden">
                      {/* Provider header */}
                      <button
                        type="button"
                        onClick={() => setExpandidoProv(isExpProv ? null : grupo.key)}
                        className={`w-full grid grid-cols-1 sm:grid-cols-5 gap-2 items-center px-4 py-3 text-left transition-colors ${
                          isExpProv ? 'bg-orange-50' : 'bg-white hover:bg-orange-50/50'
                        }`}
                      >
                        <div className="sm:col-span-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-lg">🏭</span>
                            <span className="font-semibold text-slate-800">{grupo.nombre}</span>
                            {itemsPendientes.length > 0 && (
                              <span className="text-xs bg-orange-100 text-orange-700 font-bold px-2 py-0.5 rounded-full">
                                {itemsPendientes.length} pendiente{itemsPendientes.length !== 1 ? 's' : ''}
                              </span>
                            )}
                            {itemsPendientes.length === 0 && (
                              <span className="text-xs bg-emerald-100 text-emerald-700 font-semibold px-2 py-0.5 rounded-full">
                                ✓ Al corriente
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {grupo.items.length} servicio{grupo.items.length !== 1 ? 's' : ''} registrado{grupo.items.length !== 1 ? 's' : ''}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-slate-400 uppercase tracking-wide">Costo total</div>
                          <div className="font-semibold text-slate-700">${fmt(grupo.costoTotal)}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-slate-400 uppercase tracking-wide">Saldo</div>
                          <div className={`font-bold text-lg ${grupo.saldoTotal > 0 ? 'text-rose-600' : 'text-emerald-500'}`}>
                            ${fmt(grupo.saldoTotal)}
                          </div>
                        </div>
                      </button>

                      {/* Provider drill-down */}
                      {isExpProv && (
                        <div className="border-t border-slate-200 bg-orange-50/30 p-4 space-y-3">
                          {grupo.items
                            .sort((a, b) => b.trabajoFecha.localeCompare(a.trabajoFecha))
                            .map(ei => {
                              const saldo   = getSaldoServicio(ei.item);
                              const estado  = getEstadoServicio(ei.item);
                              const pagado  = getMontoPagadoServicio(ei.item);
                              const badge   = BADGE_ESTADO[estado];
                              const itemKey = `${ei.trabajoId}::${ei.item.id}`;
                              const isExpItem = expandidoItem === itemKey;

                              return (
                                <div key={itemKey} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                                  <div className={`grid grid-cols-1 sm:grid-cols-6 gap-2 items-center px-4 py-3 ${isExpItem ? 'bg-slate-50' : ''}`}>
                                    <div className="sm:col-span-3">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="font-medium text-slate-800">{ei.item.concepto}</span>
                                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span>
                                      </div>
                                      <div className="text-xs text-slate-400 mt-0.5 flex gap-2 flex-wrap">
                                        <span>{new Date(ei.trabajoFecha + 'T00:00:00').toLocaleDateString('es-MX')}</span>
                                        <span>· {ei.clienteNombre}</span>
                                        <span>· {ei.vehiculoLabel}</span>
                                        <span className="italic truncate max-w-[180px]">· {ei.trabajoDesc}</span>
                                      </div>
                                    </div>
                                    <div className="text-right">
                                      <div className="text-xs text-slate-400">Costo</div>
                                      <div className="font-semibold text-rose-600">${fmt(ei.item.costoTaller ?? 0)}</div>
                                    </div>
                                    <div className="text-right">
                                      <div className="text-xs text-slate-400">Pagado</div>
                                      <div className="font-semibold text-emerald-600">${fmt(pagado)}</div>
                                    </div>
                                    <div className="flex items-center justify-end gap-2">
                                      <div className="text-right">
                                        <div className="text-xs text-slate-400">Saldo</div>
                                        <div className={`font-bold ${saldo > 0 ? 'text-rose-600' : 'text-slate-400'}`}>${fmt(saldo)}</div>
                                      </div>
                                      {estado !== 'pagado' && (
                                        <Btn
                                          size="sm"
                                          variant={isExpItem ? 'ghost' : 'success'}
                                          onClick={() => {
                                            setExpandidoItem(isExpItem ? null : itemKey);
                                            setPagoServForm({ monto: 0, fecha: hoy, metodoPago: 'Efectivo', nota: '' });
                                          }}
                                        >
                                          {isExpItem ? '✕' : '+ Pago'}
                                        </Btn>
                                      )}
                                      {saldo > 0 && (
                                        <Btn
                                          size="sm"
                                          variant="danger"
                                          onClick={() => setConfirmCancelarServicio({ trabajoId: ei.trabajoId, itemId: ei.item.id, saldo, concepto: ei.item.concepto })}
                                        >
                                          🚫 Cancelar
                                        </Btn>
                                      )}
                                    </div>
                                  </div>

                                  {/* Payment history */}
                                  {(ei.item.pagosServicio ?? []).length > 0 && (
                                    <div className="px-4 pb-3 pt-2 border-t border-slate-100 bg-slate-50">
                                      <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-1.5">Pagos registrados</p>
                                      <div className="space-y-1">
                                        {(ei.item.pagosServicio ?? []).map(p => (
                                          p.nota === '__CANCELADO__' ? (
                                            <div key={p.id} className="flex items-center justify-between text-xs bg-red-50 border border-red-200 rounded px-3 py-1.5">
                                              <div className="flex gap-2 items-center">
                                                <span>🚫</span>
                                                <span className="text-red-600 font-semibold">Saldo cancelado</span>
                                                <span className="text-red-400">{new Date(p.fecha + 'T00:00:00').toLocaleDateString('es-MX')}</span>
                                              </div>
                                              <span className="font-semibold text-red-600">−${fmt(p.monto)}</span>
                                            </div>
                                          ) : (
                                            <div key={p.id} className="flex items-center justify-between text-xs text-slate-600 bg-white border border-slate-200 rounded px-3 py-1.5">
                                              <div className="flex gap-3">
                                                <span>{new Date(p.fecha + 'T00:00:00').toLocaleDateString('es-MX')}</span>
                                                {p.metodoPago && <span className="font-medium">{p.metodoPago}</span>}
                                                {p.nota && <span className="italic text-slate-400">{p.nota}</span>}
                                              </div>
                                              <span className="font-semibold text-emerald-600">+ ${fmt(p.monto)}</span>
                                            </div>
                                          )
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {/* Register payment form */}
                                  {isExpItem && estado !== 'pagado' && (
                                    <div className="px-4 pb-4 pt-3 border-t border-slate-200 bg-slate-50">
                                      <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">
                                        Registrar Pago — saldo: ${fmt(saldo)}
                                      </p>
                                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                                        <div>
                                          <Label>Fecha</Label>
                                          <Input type="date" value={pagoServForm.fecha}
                                            onChange={e => setPagoServForm(f => ({ ...f, fecha: e.target.value }))} />
                                        </div>
                                        <div>
                                          <Label>Monto ($)</Label>
                                          <Input type="number" placeholder={fmt(saldo)} min="0.01" step="0.01"
                                            value={pagoServForm.monto || ''}
                                            onChange={e => setPagoServForm(f => ({ ...f, monto: Number(e.target.value) }))} />
                                        </div>
                                        <div>
                                          <Label>Método</Label>
                                          <Select value={pagoServForm.metodoPago}
                                            onChange={e => setPagoServForm(f => ({ ...f, metodoPago: e.target.value }))}>
                                            {['Efectivo','Transferencia','Tarjeta','Cheque','Otro'].map(m => <option key={m}>{m}</option>)}
                                          </Select>
                                        </div>
                                        <div>
                                          <Label>Nota (opcional)</Label>
                                          <Input type="text" placeholder="Referencia..." value={pagoServForm.nota}
                                            onChange={e => setPagoServForm(f => ({ ...f, nota: e.target.value }))} />
                                        </div>
                                        <div className="flex items-end">
                                          <Btn variant="success" fullWidth
                                            disabled={pagoServForm.monto <= 0}
                                            onClick={() => handlePagoServicio(ei.trabajoId, ei.item.id, saldo)}>
                                            ✓ Registrar
                                          </Btn>
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                  {estado === 'pagado' && (
                                    <div className="px-4 py-2 border-t border-slate-100 bg-emerald-50">
                                      <p className="text-xs text-emerald-600 font-semibold">✅ Servicio completamente pagado.</p>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          }
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ════════════════════════════════════════════════════════
          TAB: REFACCIONES (existing PO-based AP)
      ════════════════════════════════════════════════════════ */}
      {tabPago === 'refacciones' && (
        <div>
          {/* Callout: nudge to Servicios tab if there are pending external services */}
          {extItems.some(ei => getEstadoServicio(ei.item) !== 'pagado') && (
            <button
              type="button"
              onClick={() => setTabPago('servicios')}
              className="w-full mb-4 flex items-center gap-3 bg-orange-50 border border-orange-200 rounded-xl px-4 py-3 text-left hover:bg-orange-100 transition-colors"
            >
              <span className="text-xl">🏭</span>
              <div className="flex-1">
                <div className="text-sm font-bold text-orange-800">
                  {extItems.filter(ei => getEstadoServicio(ei.item) !== 'pagado').length} servicio{extItems.filter(ei => getEstadoServicio(ei.item) !== 'pagado').length !== 1 ? 's' : ''} externo{extItems.filter(ei => getEstadoServicio(ei.item) !== 'pagado').length !== 1 ? 's' : ''} pendiente{extItems.filter(ei => getEstadoServicio(ei.item) !== 'pagado').length !== 1 ? 's' : ''} de pago
                </div>
                <div className="text-xs text-orange-600">Ver en pestaña 🏭 Servicios Externos →</div>
              </div>
              <span className="text-orange-500 font-bold text-lg">→</span>
            </button>
          )}

          {/* ── Filtro por mes — Por Pagar — always rendered ── */}
            <div className="flex gap-2 mb-4 flex-wrap">
              <div className="relative" ref={mesPagarDropdownRef}>
                <button
                  type="button"
                  aria-haspopup="listbox"
                  data-testid="mes-dropdown-pagar"
                  aria-expanded={showMesPagarDropdown}
                  onClick={() => setShowMesPagarDropdown(v => !v)}
                  onKeyDown={e => e.key === 'Escape' && setShowMesPagarDropdown(false)}
                  className={`flex items-center gap-1.5 px-4 py-3 rounded-full text-sm font-semibold transition-all ${filtroMesPagar !== 'todos' ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600'}`}
                >
                  📅 {filtroMesPagar === 'todos' ? 'Todos los meses' : mesLabel(filtroMesPagar)} ▾
                </button>
                {showMesPagarDropdown && (
                  <div role="listbox" aria-label="Seleccionar mes" className="absolute z-30 top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg min-w-[190px] max-h-[60vh] overflow-y-auto">
                    <button
                      type="button"
                      role="option"
                      aria-selected={filtroMesPagar === 'todos'}
                      onClick={() => { setFiltroMesPagar('todos'); setShowMesPagarDropdown(false); }}
                      className={`w-full text-left px-4 py-3 text-sm transition-colors hover:bg-indigo-50 ${filtroMesPagar === 'todos' ? 'font-bold text-indigo-700 bg-indigo-50' : 'text-slate-700'}`}
                    >
                      Todos los meses
                    </button>
                    {mesesDisponiblesPagar.map(mes => (
                      <button
                        key={mes}
                        type="button"
                        role="option"
                        aria-selected={filtroMesPagar === mes}
                        onClick={() => { setFiltroMesPagar(mes); setShowMesPagarDropdown(false); }}
                        className={`w-full text-left px-4 py-3 text-sm border-t border-slate-100 transition-colors hover:bg-indigo-50 capitalize ${filtroMesPagar === mes ? 'font-bold text-indigo-700 bg-indigo-50' : 'text-slate-700'}`}
                      >
                        {mesLabel(mes)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

          {ordenesPagables.length === 0 && (
            <div className="text-center py-14 text-slate-400">
              <div className="text-5xl mb-3">🔴</div>
              <p className="font-medium text-slate-500">Sin cuentas por pagar</p>
              <p className="text-sm mt-1">Las cuentas por pagar se generan cuando marcas una OC como recibida.</p>
              <button type="button" onClick={onIrAOrdenes} className="mt-2 text-indigo-600 font-semibold hover:underline text-sm">Ver Órdenes de Compra →</button>
            </div>
          )}

          {ordenesPagables.length > 0 && <>
            {(totalPendiente > 0 || totalPendienteProveedor !== null) && (
              <div className="bg-rose-50 border border-rose-200 rounded-xl px-5 py-4 mb-5 flex flex-wrap gap-6 items-center">
                <div>
                  <div className="text-xs font-bold text-rose-500 uppercase tracking-widest mb-1">Total por Pagar (Global)</div>
                  <div className="text-2xl font-extrabold text-rose-700">${fmt(totalPendiente)}</div>
                </div>
                {totalPendienteProveedor !== null && (
                  <div>
                    <div className="text-xs font-bold text-indigo-500 uppercase tracking-widest mb-1">Saldo con {nombreProveedorSeleccionado}</div>
                    <div className="text-2xl font-extrabold text-indigo-700">${fmt(totalPendienteProveedor)}</div>
                  </div>
                )}
              </div>
            )}

            {proveedores.length > 0 && (
              <div className="mb-4">
                <Select value={filtroProveedorId} onChange={e => setFiltroProveedorId(e.target.value)}>
                  <option value="">Todos los proveedores</option>
                  {proveedores.filter(p => ordenesPagables.some(o => o.proveedorId === p.id))
                    .map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </Select>
              </div>
            )}

            <div className="flex gap-2 mb-4 flex-wrap">
              {(['todos','pendiente','parcial','pagado'] as const).map(f => (
                <button key={f} onClick={() => setFiltro(f)}
                  className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-all ${filtro === f ? 'bg-indigo-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-600'}`}>
                  {f === 'todos' ? 'Todas' : BADGE_ESTADO[f].label} ({counts[f]})
                </button>
              ))}
            </div>

            {ordenesFiltradas.length === 0 ? (
              <div className="text-center py-10 text-slate-400">
                <p className="font-medium">
                  {filtroMesPagar !== 'todos'
                    ? `Sin órdenes para ${mesLabel(filtroMesPagar)}`
                    : 'No se encontraron resultados.'
                  }
                </p>
                {filtroMesPagar !== 'todos' && (
                  <button type="button" onClick={() => setFiltroMesPagar('todos')} className="mt-3 px-4 py-3 text-indigo-600 font-semibold hover:underline text-sm">Ver todos los meses →</button>
                )}
              </div>
            ) : (
            <div className="space-y-2">
              {ordenesFiltradas.map(orden => {
                const prov    = proveedores.find(p => p.id === orden.proveedorId);
                const estado  = getEstadoPagoOrden(orden);
                const montoPag = getMontoPagadoOrden(orden);
                const saldo   = getSaldoOrden(orden);
                const badge   = BADGE_ESTADO[estado];
                const isExp   = expandido === orden.id;

                return (
                  <div key={orden.id} className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className={`grid grid-cols-1 sm:grid-cols-6 gap-2 items-center px-4 py-3 ${isExp ? 'bg-slate-50' : 'bg-white hover:bg-slate-50'} transition-colors`}>
                      <div className="sm:col-span-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          {orden.numeroOrden && <span className="font-mono text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">{orden.numeroOrden}</span>}
                          <span className="font-semibold text-slate-800 text-sm">🏪 {prov?.nombre ?? '—'}</span>
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>{badge.label}</span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5 flex gap-2 flex-wrap">
                          <span>{orden.fechaRecibida ? `Recibida: ${formatearFecha(orden.fechaRecibida)}` : formatearFecha(orden.fecha)}</span>
                          {orden.descripcion && <span>· {orden.descripcion}</span>}
                          <span>· {orden.partes.length} pieza{orden.partes.length !== 1 ? 's' : ''}</span>
                        </div>
                      </div>
                      <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Total</div><div className="font-semibold text-slate-800">${fmt(orden.total)}</div></div>
                      <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Pagado</div><div className="font-semibold text-emerald-600">${fmt(montoPag)}</div></div>
                      <div className="flex items-center justify-between sm:justify-end gap-2">
                        <div className="text-right"><div className="text-xs text-slate-400 uppercase tracking-wide">Saldo</div><div className={`font-bold ${saldo > 0 ? 'text-rose-600' : 'text-slate-400'}`}>${fmt(saldo)}</div></div>
                        <Btn size="sm" variant={isExp ? 'ghost' : estado !== 'pagado' ? 'success' : 'ghost'}
                          onClick={() => { setExpandido(isExp ? null : orden.id); setPagoForm({ monto: 0, fecha: hoy, metodoPago: 'Efectivo', nota: '' }); }}>
                          {isExp ? '✕' : estado !== 'pagado' ? '+ Pago' : 'Ver'}
                        </Btn>
                        {saldo > 0 && (
                          <Btn size="sm" variant="danger"
                            onClick={() => setConfirmCancelarOrden({ id: orden.id, saldo, prov: prov?.nombre ?? '—' })}>
                            🚫 Cancelar
                          </Btn>
                        )}
                      </div>
                      {/* Desglose IVA */}
                      <div className="mt-2 pt-2 border-t border-slate-200 space-y-1">
                        {orden.conIVA ? (
                          <>
                            <div className="flex justify-between text-sm">
                              <span className="text-slate-500">Subtotal piezas</span>
                              <span className="text-slate-700">${fmt(orden.subtotalSinIVA)}</span>
                            </div>
                            <div className="flex justify-between text-sm">
                              <span className="text-amber-700 font-medium">IVA (16%)</span>
                              <span className="text-amber-700 font-medium">+ ${fmt(orden.ivaAmount)}</span>
                            </div>
                            <div className="flex justify-between text-sm font-bold border-t border-slate-200 pt-1 mt-1">
                              <span className="text-slate-800">Total</span>
                              <span className="text-slate-900">${fmt(orden.total)}</span>
                            </div>
                          </>
                        ) : (
                          <div className="flex justify-between text-sm font-bold">
                            <span className="text-slate-800">Total</span>
                            <span className="text-slate-900">${fmt(orden.total)}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {isExp && (
                      <div className="px-4 pb-4 pt-3 bg-slate-50 border-t border-slate-200 space-y-4">
                        <div>
                          <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Piezas recibidas</p>
                          <div className="space-y-1">
                            {orden.partes.map(it => (
                              <div key={it.refaccionId} className="flex justify-between bg-white border border-slate-200 rounded px-3 py-1.5 text-sm">
                                <span className="text-slate-700">{it.nombre} × {it.cantidad}</span>
                                <span className="font-semibold text-slate-800">${fmt(it.subtotal)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        {orden.pagos?.length > 0 && (
                          <div>
                            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2">Historial de pagos</p>
                            <div className="space-y-1">
                              {orden.pagos.map(p => (
                                p.nota === '__CANCELADO__' ? (
                                  <div key={p.id} className="flex items-center justify-between bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm">
                                    <div className="flex gap-2 items-center">
                                      <span className="text-red-500">🚫</span>
                                      <span className="text-red-600 font-semibold">Saldo cancelado</span>
                                      <span className="text-red-400">{formatearFecha(p.fecha)}</span>
                                    </div>
                                    <span className="font-semibold text-red-600">−${fmt(p.monto)}</span>
                                  </div>
                                ) : (
                                  <div key={p.id} className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm">
                                    <div className="flex gap-3">
                                      <span className="text-slate-500">{formatearFecha(p.fecha)}</span>
                                      {p.metodoPago && <span className="text-slate-500 font-medium">{p.metodoPago}</span>}
                                      {p.nota && <span className="text-slate-500 italic">{p.nota}</span>}
                                    </div>
                                    <span className="font-semibold text-emerald-600">+ ${fmt(p.monto)}</span>
                                  </div>
                                )
                              ))}
                            </div>
                          </div>
                        )}
                        {estado !== 'pagado' && (
                          <div>
                            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Registrar Pago al Proveedor</p>
                            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                              <div><Label>Fecha</Label><Input type="date" value={pagoForm.fecha} onChange={e => setPagoForm(f => ({ ...f, fecha: e.target.value }))} /></div>
                              <div><Label>Monto ($) — saldo: ${fmt(saldo)}</Label><Input type="number" placeholder="0.00" min="0.01" step="0.01" value={pagoForm.monto || ''} onChange={e => setPagoForm(f => ({ ...f, monto: Number(e.target.value) }))} /></div>
                              <div><Label>Método de pago</Label><Select value={pagoForm.metodoPago} onChange={e => setPagoForm(f => ({ ...f, metodoPago: e.target.value }))}>{['Efectivo','Transferencia','Tarjeta','Cheque','Otro'].map(m => <option key={m}>{m}</option>)}</Select></div>
                              <div><Label>Nota (opcional)</Label><Input type="text" placeholder="Referencia o comentario" value={pagoForm.nota} onChange={e => setPagoForm(f => ({ ...f, nota: e.target.value }))} /></div>
                              <div className="flex items-end"><Btn variant="success" fullWidth disabled={pagoForm.monto <= 0} onClick={() => handlePago(orden.id, saldo)}>✓ Registrar</Btn></div>
                            </div>
                          </div>
                        )}
                        {estado === 'pagado' && <p className="text-xs text-emerald-600 font-semibold text-center">✅ Esta orden está completamente pagada.</p>}

                        {/* ── Anular desde Cuentas por Pagar ──────────────────────────────── */}
                        {onAnularOrden && (
                          <div className="pt-3 border-t border-slate-200">
                            {confirmAnularId === orden.id ? (
                              <div className="flex flex-wrap items-center gap-2 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2.5">
                                <span className="w-full text-sm font-semibold text-rose-700">⚠️ ¿Anular esta orden? El gasto de <strong>${fmt(orden.total)}</strong> será removido del estado financiero.</span>
                                <div className="flex gap-2 flex-wrap">
                                  <Btn
                                    size="sm"
                                    variant="danger"
                                    className="min-h-[44px] px-4"
                                    disabled={isAnulando}
                                    onClick={async () => {
                                      setIsAnulando(true);
                                      setErrorAnular(null);
                                      try {
                                        await onAnularOrden(orden.id);
                                        setConfirmAnularId(null);
                                        setExpandido(null);
                                      } catch (err) {
                                        console.error('[cuentas] onAnularOrden error:', err);
                                        setErrorAnular('No se pudo anular la orden. Intenta de nuevo.');
                                      } finally {
                                        setIsAnulando(false);
                                      }
                                    }}
                                  >
                                    {isAnulando ? 'Anulando...' : 'Sí, anular orden'}
                                  </Btn>
                                  <Btn size="sm" variant="ghost" className="min-h-[44px] px-4" disabled={isAnulando} onClick={() => setConfirmAnularId(null)}>No, cancelar</Btn>
                                  {errorAnular && (
                                    <div role="alert" className="w-full mt-2 px-3 py-2 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">
                                      {errorAnular}
                                    </div>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="flex justify-end">
                                <Btn size="sm" variant="danger" className="min-h-[44px]" onClick={() => { setConfirmAnularId(orden.id); setErrorAnular(null); }}>🚫 Anular orden</Btn>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            )}

            {ordenesFiltradas.length > 0 && Object.entries(totalPagadoPorProveedor).filter(([, v]) => v > 0).length > 0 && (
              <div className="mt-5 space-y-2">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Resumen de pagos — proveedores visibles</p>
                {Object.entries(totalPagadoPorProveedor).filter(([, v]) => v > 0).map(([provId, total]) => {
                  const prov = proveedores.find(p => p.id === provId);
                  return (
                    <div key={provId} className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2 text-sm">
                      <span className="font-semibold text-slate-700">🏪 {prov?.nombre ?? '—'}</span>
                      <span className="font-bold text-emerald-700">Total pagado: ${total.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </>}
        </div>
      )}
    </div>
  );
}
