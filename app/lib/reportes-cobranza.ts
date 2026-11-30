import type { Factura, Trabajo } from '@/app/types';
import { getMontoPagado, getMontoPagadoFactura, getSaldo, getSaldoFactura } from './utils';

export type FiltroAyuntamiento = 'sin_tft' | 'con_tft_sin_pago' | 'facturadas' | 'todos';
export type AlcanceReporteSaldo = 'todos' | 'facturas';

/** Safe Spanish validation messages that may be displayed in the report UI. */
export class ErrorReporteCobranza extends Error {}

const centavos = (monto: number) => Math.round(monto * 100) / 100;
const unicos = <T extends { id: string }>(registros: T[]): T[] =>
  [...new Map(registros.map(registro => [registro.id, registro])).values()];

/** One selection shared by screen, print and PDF; never includes cancelled or settled invoices. */
export function seleccionarReporteSaldo(
  facturas: Factura[],
  trabajos: Trabajo[],
  alcance: AlcanceReporteSaldo,
) {
  const pendientes = unicos(facturas).filter(f => f.notas !== 'CANCELADA' && centavos(getSaldoFactura(f)) > 0);
  const sinFactura = alcance === 'facturas' ? [] : unicos(trabajos).filter(t =>
    t.estado === 'completado' && t.folioFiscal !== '__CANCELADA__' &&
    !t.facturaId && !facturas.some(f => f.trabajoId === t.id) && centavos(getSaldo(t)) > 0,
  );
  return {
    facturas: pendientes,
    trabajos: sinFactura,
    totalPendiente: centavos(
      pendientes.reduce((s, f) => s + centavos(getSaldoFactura(f)), 0) +
      sinFactura.reduce((s, t) => s + centavos(getSaldo(t)), 0),
    ),
  };
}

export interface FilaCobranzaAyuntamiento {
  trabajo: Trabajo;
  factura?: Factura;
  total: number;
  pagado: number;
  saldo: number;
  estado: 'pendiente' | 'parcial' | 'pagado';
}

/**
 * TFT is metadata on a job, not a payment allocation key. Payments belong to
 * either an invoice or an unbilled job. Never combine both payment arrays or
 * distribute a payment to other jobs sharing a TFT number.
 */
export function seleccionarReporteAyuntamiento(
  trabajos: Trabajo[],
  facturas: Factura[],
  filtro: FiltroAyuntamiento,
): FilaCobranzaAyuntamiento[] {
  const filas: FilaCobranzaAyuntamiento[] = [];
  const vistas = new Set<string>();
  const documentos = unicos(facturas);
  for (const trabajo of unicos(trabajos)) {
    if (trabajo.tipoCliente !== 'ayuntamiento' || trabajo.folioFiscal === '__CANCELADA__') continue;
    if (filtro === 'sin_tft' && ((trabajo.tftEstado ?? 'sin_tft') !== 'sin_tft' || trabajo.estado !== 'completado')) continue;
    if (filtro === 'con_tft_sin_pago' && trabajo.tftEstado !== 'con_tft') continue;
    if (filtro === 'facturadas' && trabajo.estadoFacturacion !== 'facturado') continue;

    if (trabajo.facturaId && !documentos.some(f => f.id === trabajo.facturaId)) {
      throw new ErrorReporteCobranza('No se encontró una factura vinculada. Actualiza los datos antes de generar el reporte.');
    }
    const vinculadas = documentos.filter(f => f.trabajoId === trabajo.id || f.id === trabajo.facturaId);
    if (vinculadas.some(f => f.clienteId !== trabajo.clienteId || (f.trabajoId && f.trabajoId !== trabajo.id))) {
      throw new ErrorReporteCobranza('Hay una factura con vínculos inconsistentes. No se generó el reporte para evitar un saldo incorrecto.');
    }
    // Historical cancelled invoices must not turn into unbilled debt again.
    const activas = vinculadas.filter(f => f.notas !== 'CANCELADA');
    const fuentes: (Factura | undefined)[] = vinculadas.length ? activas : [undefined];
    for (const factura of fuentes) {
      if (factura && vistas.has(factura.id)) continue;
      if (factura) vistas.add(factura.id);
      const total = centavos(factura ? factura.total : trabajo.total);
      const pagado = centavos(factura ? getMontoPagadoFactura(factura) : getMontoPagado(trabajo));
      const saldo = centavos(factura ? getSaldoFactura(factura) : getSaldo(trabajo));
      if (filtro === 'con_tft_sin_pago' && saldo <= 0) continue;
      filas.push({ trabajo, factura, total, pagado, saldo, estado: saldo <= 0 ? 'pagado' : pagado > 0 ? 'parcial' : 'pendiente' });
    }
  }
  return filas;
}
