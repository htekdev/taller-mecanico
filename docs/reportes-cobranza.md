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
- `BASE_URL=<preview> npx playwright test --config=e2e/reportes.playwright.config.ts`: siete pruebas estructuradas (reporte y dos buscadores) con auth/REST interceptados y datos sintéticos, bloqueo de escrituras REST. Sin cuentas reales, aprovisionamiento ni limpieza de producción.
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

## Reparación acoplada del prerrequisito E2E

- CI `46488335433`, HEAD `48eef7d4`: 252 pruebas pasaron, una falló y 16 se omitieron. La prueba específica de este reporte pasó en 9.6 s. El fallo de `trabajo-lifecycle.spec.ts:100` ocurrió antes de finalizar el trabajo: la captura seguía en **Selecciona tu Taller**, con varias tarjetas, mientras el test esperaba **Trabajos**.
- `LoginPage` y `DashboardPage` ignoraban errores de espera/clic y continuaban como si el taller estuviera listo. El mensaje genérico que atribuía el problema a Supabase no constituía evidencia de una caída de base de datos.
- El helper ahora identifica el encabezado real de selección, espera la tarjeta o formulario real, selecciona un taller existente y exige `app-content-loaded` antes de navegar. Los fallos de selección, carga o clic se propagan; no hay recarga ciega ni diagnóstico de base de datos inventado. No se modifican auth/setup de producción, reintentos, límites globales ni reglas del reporte.
- Dos regresiones unitarias reprodujeron el defecto anterior: ambas promesas resolvían sin error cuando debían fallar. Ahora pasan. La prueba sintética existente incluye dos talleres, verifica que se muestra y abandona la selección, comprueba el identificador elegido y sigue validando ambos PDF y el reintento de descarga. Todas las peticiones están interceptadas y se bloquean escrituras REST.
- Validación local: **502/502** pruebas, typecheck y lint explícito de los helpers pasan; E2E sintético **1/1**, 13 s, contra el preview anterior (el producto no cambió). La validación del nuevo HEAD y CI completo son gates independientes.
- Fuentes primarias: https://playwright.dev/docs/locators#matching-one-of-the-two-alternative-locators y https://playwright.dev/docs/api/class-locator#locator-is-visible — espera explícita de alternativas; `isVisible` no espera aunque reciba `timeout`.

### Segunda ejecución completa: causa concreta y reparación mínima

- CI `46500143094`, HEAD `59dafe39`: 232 aprobadas (incluye un reintento exitoso), 19 fallidas, 18 omitidas. Los logs y capturas distinguen dos prerrequisitos defectuosos, no una caída demostrada de Supabase.
- Catorce fallos encontraron el formulario **Crear Taller** transitorio antes de que terminara la carga asíncrona de membresías. El helper intentaba crear y el botón desaparecía al llegar los talleres existentes. Ahora espera exclusivamente tarjeta existente o dashboard ya autoseleccionado; nunca aprovisiona talleres.
- Otras cinco pruebas de buscadores suponían inventario/proveedores preexistentes. Las capturas mostraban un taller vacío y **Registra un proveedor primero**. Ambas especificaciones ahora usan una fixture aislada con dos refacciones, dos categorías y un proveedor; conservan los flujos reales de búsqueda/agregar/cerrar. Aserciones obligatorias de existencias/expansión impiden que esas ramas se omitan silenciosamente.
- Nueva regresión unitaria reproduce la autoselección completada durante setup (falló antes de la reparación). La prueba del reporte retiene explícitamente la respuesta de membresías hasta observar el formulario transitorio y después verifica selección, ambos PDF y cero escrituras.
- Validación: **503/503** pruebas, cobertura global 76.13% líneas/statements, 78.75% ramas y 89.62% funciones; helper del reporte 100/98.46/100/100. Typecheck y lint explícito sin errores. Las siete pruebas sintéticas pasan sin skips (44.1 s) contra el preview `59dafe39`; deben repetirse contra el nuevo HEAD y no sustituyen CI completo.
- Sin cambios a auth de producción, endpoints de aprovisionamiento/limpieza, esquema, pagos ni reglas funcionales aprobadas por Sofia. Sin aumentar tiempos/reintentos ni cancelar verificaciones.
- Fuentes primarias verificadas: https://playwright.dev/docs/mock y https://playwright.dev/docs/test-fixtures — interceptar antes de navegar y fixture aislada por prueba.
