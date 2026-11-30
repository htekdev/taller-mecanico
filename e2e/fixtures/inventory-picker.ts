import type { Page } from '@playwright/test';
import { test as base, expect } from './index';

/**
 * Deterministic UI-only picker data. Auth and every REST request are intercepted;
 * adding to a draft must never persist an invoice, job, order or payment.
 */
export async function installInventoryPickerFixture(page: Page): Promise<string[]> {
  const shop = { id: '00000000-0000-4000-8000-000000000011', nombre: 'Taller de prueba de buscadores' };
  const user = { id: '00000000-0000-4000-8000-000000000012', email: 'picker@example.invalid', aud: 'authenticated', role: 'authenticated' };
  const jwt = [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' })).toString('base64url'),
    'synthetic-picker-signature',
  ].join('.');
  const rows: Record<string, unknown[]> = {
    taller_members: [{ role: 'owner', talleres: shop }],
    clientes: [{ id: 'cliente-picker', nombre: 'Cliente de prueba', telefono: '' }],
    vehiculos: [{ id: 'vehiculo-picker', cliente_id: 'cliente-picker', marca: 'Demo', modelo: 'Camión', anio: '2026', placa: 'DEMO' }],
    proveedores: [{ id: 'proveedor-picker', nombre: 'Proveedor de prueba', telefono: '', contacto: '', notas: '' }],
    refacciones: [
      { id: 'pieza-filtro', nombre: 'Filtro de aceite', codigo: 'FILTRO-01', categoria: 'Filtros', unidad: 'pieza', precio_compra: 50, stock: 20, stock_minimo: 2, proveedor_id: 'proveedor-picker' },
      { id: 'pieza-balata', nombre: 'Balata delantera', codigo: 'BALATA-02', categoria: 'Frenos', unidad: 'pieza', precio_compra: 100, stock: 10, stock_minimo: 2, proveedor_id: 'proveedor-picker' },
    ],
  };
  const writes: string[] = [];
  await page.route('**/auth/v1/**', route => route.fulfill({ json: route.request().url().includes('/user') ? user : {
    access_token: jwt, refresh_token: 'synthetic-picker-refresh', token_type: 'bearer', expires_in: 3600, user,
  } }));
  await page.route('**/rest/v1/**', async route => {
    const request = route.request();
    const table = new URL(request.url()).pathname.split('/').at(-1) ?? '';
    // Acknowledge member preference/email updates locally, never remotely.
    if (table === 'taller_members' && request.method() === 'PATCH') return route.fulfill({ json: [] });
    if (request.method() !== 'GET') {
      writes.push(`${request.method()} ${table}`);
      return route.abort();
    }
    return route.fulfill({ json: rows[table] ?? [] });
  });
  return writes;
}

export const test = base.extend<{ pickerIsolation: void }>({
  pickerIsolation: [async ({ page }, use) => {
    const writes = await installInventoryPickerFixture(page);
    await use();
    expect(writes, 'UI picker scenarios must not persist business data').toEqual([]);
  }, { auto: true }],
});

export { expect };
