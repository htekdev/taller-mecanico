import { describe, expect, it } from 'vitest';
import type { Factura, Trabajo } from '@/app/types';
import { seleccionarReporteAyuntamiento, seleccionarReporteSaldo } from '@/app/lib/reportes-cobranza';
import { mockTrabajo } from '../fixtures';

const trabajo = (id: string, extra: Partial<Trabajo> = {}): Trabajo => ({
  ...mockTrabajo, id, estado: 'completado', tipoCliente: 'ayuntamiento',
  tftEstado: 'con_tft', tftNumero: 'COMPARTIDA', total: 100, pagos: [], ...extra,
});
const factura = (id: string, trabajoId: string, pago = 0, extra: Partial<Factura> = {}): Factura => ({
  id, trabajoId, clienteId: 'c1', vehiculoId: 'v1', numeroFactura: id,
  fecha: '2026-11-30', conceptos: [], subtotal: 100, total: 100,
  pagos: pago ? [{ id: `p-${id}`, fecha: '2026-11-30', monto: pago, metodoPago: 'transferencia' }] : [],
  ...extra,
});

describe('reportes de cobranza — asignaciones reales, sin escrituras', () => {
  it('solo facturas excluye no facturados, liquidadas, canceladas y saldos cero', () => {
    const fs = [factura('pendiente', 't1'), factura('parcial', 't2', 30),
      factura('pagada', 't3', 100), factura('cancelada', 't4', 0, { notas: 'CANCELADA' }),
      factura('cero', 't5', 0, { total: 0 }), factura('sobrepagada', 't6', 120)];
    const resultado = seleccionarReporteSaldo([...fs, fs[0]], [trabajo('sin-factura')], 'facturas');
    expect(resultado.facturas.map(f => f.id)).toEqual(['pendiente', 'parcial']);
    expect(resultado.trabajos).toEqual([]);
    expect(resultado.totalPendiente).toBe(170);
  });

  it('general conserva trabajos completados sin factura sin duplicar ni revivir cancelados', () => {
    const fs = [factura('emitida', 't1'), factura('anulada', 't2', 0, { notas: 'CANCELADA' })];
    const sin = trabajo('sin', { pagos: [{ id: 'p', fecha: '2026-11-30', monto: 25 }] });
    const resultado = seleccionarReporteSaldo(fs, [
      trabajo('t1'), trabajo('t2'), sin, sin, trabajo('cancelado', { folioFiscal: '__CANCELADA__' }),
      trabajo('progreso', { estado: 'pendiente' }), trabajo('vinculado', { facturaId: 'emitida' }),
      trabajo('pagado', { pagos: [{ id: 'p2', fecha: '2026-11-30', monto: 100 }] }),
    ], 'todos');
    expect(resultado.trabajos.map(t => t.id)).toEqual(['sin']);
    expect(resultado.totalPendiente).toBe(175);
  });

  it('con TFT usa pagos de facturas, no pagos del trabajo ni otros TFT iguales', () => {
    const ts = [trabajo('t1'), trabajo('t2', { pagos: [{ id: 'p', fecha: '2026-11-30', monto: 100 }] }),
      trabajo('t3'), trabajo('t4', { tftNumero: 'OTRA' })];
    const fs = [factura('liquidada', 't1', 100), factura('parcial', 't2', 30), factura('pendiente', 't3'),
      factura('otra', 't4', 50)];
    const antes = JSON.stringify({ ts, fs });
    const filas = seleccionarReporteAyuntamiento(ts, fs, 'con_tft_sin_pago');
    expect(filas.map(f => [f.factura?.id, f.pagado, f.saldo, f.estado])).toEqual([
      ['parcial', 30, 70, 'parcial'], ['pendiente', 0, 100, 'pendiente'], ['otra', 50, 50, 'parcial'],
    ]);
    expect(JSON.stringify({ ts, fs })).toBe(antes);
  });

  it('varias facturas por trabajo: una fila por documento; sobrepago no liquida otra factura', () => {
    const t = trabajo('t');
    const f = factura('pendiente', 't', 40);
    const filas = seleccionarReporteAyuntamiento([t, t], [
      factura('anulada', 't', 0, { notas: 'CANCELADA' }), factura('pagada', 't', 150), f, f,
    ], 'con_tft_sin_pago');
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ factura: f, total: 100, pagado: 40, saldo: 60 });
  });

  it('sin factura conserva pagos propios; TFT por sí sola no prueba emisión de factura', () => {
    const filas = seleccionarReporteAyuntamiento([
      trabajo('sin', { pagos: [{ id: 'p', fecha: '2026-11-30', monto: 20 }] }),
      trabajo('pagado', { pagos: [{ id: 'p2', fecha: '2026-11-30', monto: 100 }] }),
      trabajo('anulado'), trabajo('general', { tipoCliente: 'general' }),
      trabajo('sin-tft', { tftEstado: 'sin_tft' }), trabajo('cancelado', { folioFiscal: '__CANCELADA__' }),
    ], [factura('cancelada', 'anulado', 0, { notas: 'CANCELADA' })], 'con_tft_sin_pago');
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ factura: undefined, total: 100, pagado: 20, saldo: 80, estado: 'parcial' });
  });

  it('respeta sin TFT, facturadas y todos; vínculo facturaId también se reconoce', () => {
    const ts = [trabajo('sin', { tftEstado: undefined }), trabajo('progreso', { tftEstado: 'sin_tft', estado: 'pendiente' }),
      trabajo('facturado', { estadoFacturacion: 'facturado', facturaId: 'f' })];
    const fs = [factura('f', '', 100)];
    expect(seleccionarReporteAyuntamiento(ts, fs, 'sin_tft').map(f => f.trabajo.id)).toEqual(['sin']);
    expect(seleccionarReporteAyuntamiento(ts, fs, 'facturadas').map(f => f.estado)).toEqual(['pagado']);
    expect(seleccionarReporteAyuntamiento(ts, fs, 'todos')).toHaveLength(3);
  });

  it('no inventa saldo si hay factura faltante o relaciones inconsistentes', () => {
    expect(() => seleccionarReporteAyuntamiento([trabajo('t', { facturaId: 'falta' })], [], 'todos')).toThrow('No se encontró');
    expect(() => seleccionarReporteAyuntamiento([trabajo('t')], [factura('f', 't', 0, { clienteId: 'otro' })], 'todos')).toThrow('inconsistentes');
    expect(() => seleccionarReporteAyuntamiento([trabajo('t', { facturaId: 'f' })], [factura('f', 'otro')], 'todos')).toThrow('inconsistentes');
  });

  it.each(['pendiente', 'pagada', 'cancelada'])('bloquea factura explícita faltante aunque exista historia %s', estado => {
    const historica = factura('anterior', 't', estado === 'pagada' ? 100 : 0,
      estado === 'cancelada' ? { notas: 'CANCELADA' } : {});
    expect(() => seleccionarReporteAyuntamiento(
      [trabajo('t', { facturaId: 'actual-ausente' })], [historica], 'con_tft_sin_pago',
    )).toThrow('No se encontró una factura vinculada');
  });

  it('redondea a centavos, sin deuda fantasma por coma flotante', () => {
    const f = factura('f', 't', 0.3, { total: 0.1 + 0.2 });
    expect(seleccionarReporteSaldo([f], [], 'facturas').totalPendiente).toBe(0);
    expect(seleccionarReporteAyuntamiento([trabajo('t')], [f], 'con_tft_sin_pago')).toEqual([]);
  });
});
