import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VistaTrabajo } from '@/app/modules/trabajos';
import { mockCliente, mockTrabajo, mockVehiculo } from '../fixtures';

const { saved, fallo } = vi.hoisted(() => ({ saved: vi.fn(), fallo: { siguiente: false } }));
vi.mock('jspdf', async importOriginal => {
  const actual = await importOriginal<typeof import('jspdf')>();
  return { ...actual, jsPDF: function (options: ConstructorParameters<typeof actual.jsPDF>[0]) {
    if (fallo.siguiente) {
      fallo.siguiente = false;
      throw new Error('Failed to fetch dynamically imported module');
    }
    const doc = new actual.jsPDF(options);
    doc.save = saved;
    return doc;
  } };
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); saved.mockReset();
  fallo.siguiente = false; window.localStorage.clear();
});

function openReport(missing = false) {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Synthetic logo unavailable')));
  render(<VistaTrabajo clientes={[mockCliente]} vehiculos={[mockVehiculo]} inventario={[]} proveedores={[]}
    trabajos={[{ ...mockTrabajo, tipoCliente: 'ayuntamiento', tftEstado: 'con_tft',
      facturaId: missing ? 'missing' : undefined }]} facturas={[]}
    onGuardar={vi.fn()} onEditar={vi.fn()} onFinalizar={vi.fn()} onIrAInventario={vi.fn()}
    onGenerarFactura={vi.fn()} onRefacturar={vi.fn()} onCancelarTrabajo={vi.fn()}
    onReactivarTrabajo={vi.fn()} onActualizarTft={vi.fn()} onIrAFacturas={vi.fn()}
  />);
  fireEvent.click(screen.getByRole('button', { name: /Ayuntamiento/ }));
  return screen.getByRole('button', { name: /Con TFT sin pago/ });
}

describe('Ayuntamiento: descarga recuperable y errores seguros en español', () => {
  it('oculta errores técnicos, recupera botón y permite reintentar sin recargar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const button = openReport();
    fallo.siguiente = true;
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(
      'No se pudo generar el reporte. Verifica tu conexión, actualiza la página e intenta de nuevo.',
    ));
    expect(screen.getByRole('alert')).not.toHaveTextContent('Failed to fetch');
    expect(button).toBeEnabled();
    expect(saved).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(button).toBeEnabled();
  });

  it('mantiene el aviso específico de factura faltante y no descarga', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const button = openReport(true);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se encontró una factura vinculada'));
    expect(saved).not.toHaveBeenCalled();
    expect(button).toBeEnabled();
  });
});
