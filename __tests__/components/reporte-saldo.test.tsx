import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VistaCuentas } from '@/app/modules/cuentas';
import { mockCliente, mockFactura, mockTrabajo, mockVehiculo } from '../fixtures';

const { saved } = vi.hoisted(() => ({ saved: vi.fn() }));
vi.mock('jspdf', async importOriginal => {
  const actual = await importOriginal<typeof import('jspdf')>();
  return { ...actual, jsPDF: function (options: ConstructorParameters<typeof actual.jsPDF>[0]) {
    const doc = new actual.jsPDF(options);
    doc.save = () => saved(doc.output());
    return doc;
  } };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); saved.mockReset(); });

function openReport(paid = false) {
  render(<VistaCuentas
    clientes={[mockCliente]} vehiculos={[mockVehiculo]}
    facturas={[{ ...mockFactura, clienteId: mockCliente.id, numeroFactura: 'FAC-PARCIAL', total: 100,
      pagos: [{ id: 'p', fecha: '2026-11-30', monto: paid ? 100 : 30, metodoPago: 'Transferencia' }] }]}
    trabajos={[{ ...mockTrabajo, id: 'sin-factura', descripcion: 'SERVICIO-NO-FACTURADO', estado: 'completado', total: 50 }]}
    onRegistrarPagoFactura={vi.fn()} onRegistrarPagoTrabajo={vi.fn()}
    onEliminarPagoFactura={vi.fn()} onEliminarPagoTrabajo={vi.fn()}
    onCancelarFactura={vi.fn()} onReactivarFactura={vi.fn()} onCancelarNota={vi.fn()} onReactivarNota={vi.fn()}
  />);
  fireEvent.change(screen.getByPlaceholderText('Nombre del cliente...'), { target: { value: 'Juan' } });
  fireEvent.click(screen.getAllByRole('button', { name: /Juan García/ })[0]);
  fireEvent.click(screen.getByRole('button', { name: /Ver Reporte/ }));
  const modal = screen.getByRole('heading', { name: /Reporte de Saldo/ }).closest('.bg-white') as HTMLElement;
  return within(modal);
}

describe('reporte de saldo: alcance consistente en pantalla, impresión y PDF', () => {
  it('conserva general y permite solo facturas, con total filtrado y pagos parciales', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No synthetic logo')));
    const report = openReport();
    expect(report.getByText('SERVICIO-NO-FACTURADO')).toBeInTheDocument();
    expect(report.getByText('$120.00')).toBeInTheDocument();
    fireEvent.change(report.getByLabelText('Incluir en el reporte'), { target: { value: 'facturas' } });
    expect(report.queryByText('SERVICIO-NO-FACTURADO')).not.toBeInTheDocument();
    expect(report.getByText('FAC-PARCIAL')).toBeInTheDocument();
    expect(report.getByText('Parcial')).toBeInTheDocument();
    expect(report.queryByText('$120.00')).not.toBeInTheDocument();
    expect(report.getAllByText('$70.00')).toHaveLength(2);
    fireEvent.click(report.getByRole('button', { name: /Descargar PDF/ }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    const pdf = saved.mock.calls[0][0] as string;
    expect(pdf).toContain('FAC-PARCIAL');
    expect(pdf).toContain('Solo facturas con saldo pendiente');
    expect(pdf).not.toContain('SERVICIO-NO-FACTURADO');
    expect(pdf).not.toContain('Servicios sin factura');

    const write = vi.fn();
    vi.spyOn(window, 'open').mockReturnValue({ document: { write, close: vi.fn() } } as unknown as Window);
    fireEvent.click(report.getByRole('button', { name: /Imprimir/ }));
    expect(write.mock.calls[0][0]).toContain('FAC-PARCIAL');
    expect(write.mock.calls[0][0]).not.toContain('SERVICIO-NO-FACTURADO');
    fireEvent.change(report.getByLabelText('Incluir en el reporte'), { target: { value: 'todos' } });
    expect(report.getByText('SERVICIO-NO-FACTURADO')).toBeInTheDocument();
  });

  it('no muestra deuda de trabajos cuando las facturas ya están pagadas', () => {
    const report = openReport(true);
    fireEvent.change(report.getByLabelText('Incluir en el reporte'), { target: { value: 'facturas' } });
    expect(report.getByText('Este cliente no tiene facturas con saldo pendiente')).toBeInTheDocument();
    expect(report.queryByText('FAC-PARCIAL')).not.toBeInTheDocument();
    expect(report.queryByText('SERVICIO-NO-FACTURADO')).not.toBeInTheDocument();
  });
});
