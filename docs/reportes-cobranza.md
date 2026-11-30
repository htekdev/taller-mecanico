# Reportes de cobranza — solicitud de Sofia, 30 de noviembre de 2026

## Alcance y causa

- **Por Cobrar → cliente → Ver/Generar Reporte** antes incluía siempre facturas y servicios sin factura, aunque la lista estuviera filtrada. Ahora el modal permite elegir **Solo facturas con saldo pendiente** o conservar el reporte general. Pantalla, impresión y PDF usan la misma selección y total.
- **Trabajos → Ayuntamiento → Con TFT sin pago** antes consultaba exclusivamente `Trabajo.pagos`; registrar un abono a una factura modifica `Factura.pagos`, no el trabajo. Por eso una factura liquidada podía seguir apareciendo como trabajo sin pagar.

## Semántica verificada en código y migraciones

- `app/types/index.ts`, `app/lib/db.ts`, `app/page.tsx` (`generarFactura`, `registrarPagoFactura`) y `supabase/migrations/000_initial_schema.sql`: pagos independientes en JSONB por factura/trabajo; relación `Factura.trabajoId` y referencia `Trabajo.facturaId`. No hay una asignación de pago por número TFT.
- `supabase/migrations/005_ayuntamiento_fields.sql`: TFT es `tft_numero`/`tft_estado` del trabajo. No se inventa el significado de la sigla ni se equipara TFT con una factura.
- Se utiliza el saldo de cada factura activa vinculada; nunca se suman los pagos del trabajo a los de su factura. Documentos múltiples del mismo trabajo generan filas separadas, no multiplicación de importes por joins. Un pago de más no cancela deuda de otra factura.
- Sin factura formal se conservan los pagos propios del trabajo en el modo general/TFT. La opción **Solo facturas** los excluye aunque tengan TFT o `requiereFactura`. Compartir número TFT no comparte abonos.
- Facturas con `notas === 'CANCELADA'`, trabajos con `folioFiscal === '__CANCELADA__'`, documentos sin saldo y liquidados se excluyen del reporte pendiente. Un vínculo faltante/inconsistente impide el PDF Ayuntamiento con aviso, en vez de inventar saldo.
- Estados de reporte: saldo cero → pagado; saldo positivo con abono → parcial; sin abono → pendiente. Redondeo a centavos. Lectura exclusivamente; sin migraciones, pagos nuevos, cancelaciones ni cambios a datos reales.

## Validación reproducible

- `npm run test:coverage`: regresiones de selección + componente, impresión y PDF; umbral dedicado 80/75/80/80 para el nuevo helper, sin rebajar umbrales existentes. Reportes JSON/HTML/lcov.
- `npx tsc --noEmit`, `npm run lint`, `npm run build`.
- `BASE_URL=<preview> npx playwright test --config=e2e/reportes.playwright.config.ts`: una prueba estructurada con auth/REST interceptados y datos sintéticos, bloqueo de escrituras REST. Sin cuentas reales, aprovisionamiento ni limpieza de producción.
- Casos: factura pagada, parcial, pendiente, cancelada, cero; trabajo no facturado; varias facturas/TFT compartidas; pago en trabajo que no debe liquidar factura; sobrepago; totales pantalla/PDF; selector a 375/768/1280 px. Descarga y análisis de ambos PDF reales y render de todas sus páginas.
- Fixture: **Solo facturas $230**; reporte general/TFT **$310** (incluye $80 del trabajo no facturado). No son saldos de clientes reales.

## Reparaciones prescritas durante revisión

- La referencia explícita `Trabajo.facturaId` debe existir independientemente de las facturas históricas encontradas por `trabajoId`. Una historia pagada, cancelada o pendiente no oculta un documento explícito ausente: se bloquea el reporte con aviso español. Regresiones del selector y del PDF reproducen los tres casos.
- `ErrorReporteCobranza` identifica exclusivamente mensajes de validación seguros; excepciones técnicas de importación/descarga se registran para diagnóstico y muestran instrucciones españolas sin detalles internos. Pruebas de componente y E2E fuerzan el fallo y verifican reintento sin recargar.
- Suite completa tras estas reparaciones: 500 pruebas, helper 100% líneas/statements/funciones y 98.46% ramas; build/typecheck pasan y lint no presenta errores.

## Fuentes primarias de implementación

- React: https://react.dev/learn/choosing-the-state-structure — selección derivada, sin duplicar datos en estado.
- jsPDF: https://artskydj.github.io/jsPDF/docs/jsPDF.html — texto, páginas y exportación.
- Next.js instalado: `node_modules/next/dist/docs/01-app/03-api-reference/01-directives/use-client.md` — conservar el límite cliente existente.

No se cambia el flujo de registro/asignación de pagos ni el contrato de autorización/revisión/merge.
