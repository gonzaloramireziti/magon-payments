# Magon Payments

Pasarela de suscripciones de **Magon** construida con **Next.js + Supabase** y **GalioPay**.
Cada cliente tiene un monto mensual fijo, **vence el día 10** y se **bloquea desde el 11** hasta que pague.

Incluye un componente React (`<MagonPayGate>`) sin dependencias externas, integrable en cualquier proyecto.

## Cómo funciona

1. Magon define un cliente en el backend y obtiene una **KEY** (`client_key`).
2. El front integra esa KEY en `<MagonPayGate clientKey="...">`.
3. El componente consulta `GET /api/subscription/status?key=...`:
   - Si está al día → renderiza `children`.
   - Si debe o está vencido → muestra la pantalla de pago y **bloquea el contenido**.
4. El pago se genera con `POST /api/payments/create` (adapter GalioPay).
5. GalioPay notifica a `POST /api/webhooks/galiopay`, que marca la factura como pagada (idempotente).
6. Con la factura paga se puede descargar el **comprobante PDF** (`GET /api/receipts`).

Regla de facturación (`src/lib/subscription/period.ts`) — **siempre contra factura**:

- El servicio de un mes se paga al mes siguiente. Ej: el servicio de **agosto** (período `2026-08`)
  vence el **10 de septiembre** (`due_date = 2026-09-10`).
- Del día 1 al 10: se permite el acceso (la factura del mes anterior vence ese día).
- Desde el **11**: **bloqueado** si la factura vencida sigue impaga.
- Facturas de meses anteriores impagas mantienen el bloqueo hasta regularizar todo
  (el pago se asigna FIFO a las facturas más antiguas).
- `clients.start_period` (`YYYY-MM`) define el primer período facturable; si es `null` se usa el mes de alta.

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # completar valores
npm run dev                  # http://localhost:3000
```

### 1. Supabase

1. Crear proyecto en Supabase.
2. SQL Editor → ejecutar `supabase/schema.sql`.
3. Copiar `Project URL` y `service_role key` a `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`.

> Si ya tenías la base creada antes del cambio de ciclo de facturación, ejecutá también
> `supabase/migrations/001_billing_cycle.sql` (agrega `start_period` y hace el backfill).

> Para la ticketera (tablero del panel y `<MagonSupport>`), ejecutá
> `supabase/migrations/003_tickets.sql`: crea la tabla `tickets`, la columna
> `clients.support_policy` y el bucket privado `ticket-attachments`.

> Para la factura mensual, ejecutá `supabase/migrations/007_invoice_service.sql`: agrega a `clients`
> el tipo de servicio (`service_type`, por ahora solo `recurring` = Cobro recurrente) y la
> descripción que figura en la factura (`service_description`).

> Para cargar tickets a mano desde el tablero, ejecutá `supabase/migrations/008_manual_tickets.sql`:
> habilita en la actividad del ticket el registro de quién lo cargó. Sin esta migración la carga
> manual funciona igual, pero no queda esa línea en la actividad.

> Para los roles del panel y el registro de horas, ejecutá `supabase/migrations/012_roles_time.sql`:
> agrega `admin_users.role` (los usuarios que ya existían quedan como administradores) y la tabla
> `time_entries`. Sin esta migración todos siguen siendo admin y la sección Horas avisa que falta.

> Para que las horas se cuenten solas mientras se usa el panel, ejecutá `supabase/migrations/021_auto_timer.sql`:
> el tiempo va al ticket abierto (o a tarea interna) y se corta a los 10 minutos sin actividad. Sin esta
> migración el cronómetro sigue siendo manual.

> Para la conversación con el cliente en los tickets, ejecutá `supabase/migrations/013_client_conversation.sql`:
> agrega el estado «Esperando al cliente» y los mensajes que ve y responde el cliente desde «Mis reportes».

> Para la sección Marketing (videos cortos para Instagram), ejecutá `supabase/migrations/022_marketing.sql`:
> crea `marketing_ideas` y el bucket público `marketing-videos`. Las ideas se generan en el panel con la API key
> de Anthropic de cada usuario; los videos se arman en el servidor con «Crear video» (o con la skill
> `/crear-video` de Claude Code, que además comprueba los datos) y se aprueban en Marketing → Listos. En el servidor van las claves de tomas
> (`PIXABAY_API_KEY`), voz (`ELEVENLABS_*`) y publicación (`INSTAGRAM_*`); Marketing avisa cuáles faltan.

> Para la sección Infraestructura (vencimientos y monitoreo de caídas), ejecutá
> `supabase/migrations/014_infra.sql`. El monitoreo corre desde el workflow `.github/workflows/uptime.yml`
> cada 10 minutos: cargá en el repo los secretos de Actions `MAGON_URL` (URL del panel) y `CRON_SECRET`.

> Para Proyectos, Ventas y la Agenda, ejecutá `supabase/migrations/015_projects_sales_agenda.sql`.
> Los recordatorios de la agenda se mandan desde el mismo cron frecuente del monitoreo (cada 10 minutos).

> Para la sección Prospectos, ejecutá `supabase/migrations/016_prospects.sql` (después de la 015).
> Para las reuniones con prospectos, ejecutá después `supabase/migrations/017_prospect_meetings.sql`.

> Las demos que se mandan a los prospectos viven en `public/prospects/<tipo>/index.html` y se abren en `/prospects/<tipo>` (ej. `/prospects/whatsapp-checkout?n=Nombre&r=ropa`). Para que el link no muestre el dominio del backend, configurá `PROSPECT_DEMO_BASE_URL` con un dominio propio apuntado a este deploy.
> La migración `019_prospect_finder.sql` es del buscador de prospectos, ya eliminado del panel: no hace falta en instalaciones nuevas. Si se ejecutó, `019_prospect_finder_down.sql` borra sus tablas (y las cuentas encontradas).

> Para la sección Primer contacto, ejecutá `supabase/migrations/024_outreach.sql` (después de la 016). Cada día
> hábil propone hasta 15 negocios (10 por defecto) con el mensaje escrito, recuerda un único seguimiento a los
> 4 días y pasa a Prospectos a los que contestan. **El panel no le envía nada al negocio**: abre el chat y lo manda
> una persona. Los negocios se cargan con «Importar», eligiendo los archivos `data/prospects/*.json` de Prospector;
> este repo es público, así que esos archivos no se suben acá. El aviso de la mañana sale desde el cron frecuente.

> Para las alertas de Discord, ejecutá `supabase/migrations/018_discord_alerts.sql`. Desde el cron frecuente
> (cada 10 minutos) avisa **1 hora antes de cada reunión** a quien la agendó y cuando un **ticket lleva 2 horas
> sin resolverse** a su responsable (o a los administradores si no tiene), una sola vez por ticket; «Esperando
> al cliente» no cuenta. Llega al webhook de Discord que cada uno carga en *Mis avisos* y, si se define
> `DISCORD_ALERTS_WEBHOOK`, también a ese canal del equipo.

> Para los extras variables de la factura (por ejemplo, sorteos que se cobran por unidad), ejecutá
> `supabase/migrations/020_invoice_extras.sql`. En Clientes → ⋯ → **Extras del mes** se crean conceptos por
> cliente («Sorteo», US$ 300 c/u) y se carga la cantidad de cada mes. Se suman a la factura de ese mes: si
> la moneda es distinta a la del cliente se convierte con la cotización del dólar del día de la carga
> (la del resumen) y queda fija. Con la factura paga ya no se pueden modificar.

> **Presupuestos** (sección del panel, rol administrador): se arman para un prospecto (opcionalmente una de
> sus reuniones) o para un cliente existente, con los puntos a considerar, el precio mensual (obligatorio) y el de
> desarrollo (opcional, pago único), en ARS o USD. El PDF usa el formato de la factura de Magon Software LLC y se
> genera al vuelo: no se guarda. No requiere migraciones nuevas (usa las tablas de la 016/017 y `clients`).

> El backend usa la **service role key** (solo servidor). Las tablas tienen RLS activado sin políticas, así que `anon`/`authenticated` no acceden a nada.

### 2. Variables de entorno

Ver `.env.example`. Las claves relevantes:

| Variable | Descripción |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Credenciales de Supabase (servidor) |
| `NEXT_PUBLIC_API_BASE_URL` | URL pública del backend que consume el componente |
| `CORS_ORIGINS` | Orígenes permitidos (`*` o lista separada por coma) para la API |
| `GALIOPAY_MODE` | `mock` (dev) o `live` |
| `GALIOPAY_API_BASE_URL` | URL base de la API de GalioPay |
| `GALIOPAY_CREATE_PAYMENT_PATH` | Endpoint de creación de pagos |
| `GALIOPAY_CLIENT_ID`, `GALIOPAY_API_KEY` | Credenciales de GalioPay |
| `GALIOPAY_AUTH_MODE` | `bearer` \| `header` \| `basic` \| `body` |
| `GALIOPAY_WEBHOOK_SECRET` / `GALIOPAY_WEBHOOK_TOKEN` | Verificación del webhook |
| `SUBSCRIPTION_DUE_DAY` | Día de vencimiento (10) |
| `ADMIN_API_KEY` | Protege la API interna (`x-admin-key`) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Credenciales del panel `/admin` |
| `ADMIN_SESSION_SECRET` | Firma la sesión del panel (opcional) |
| `CRON_SECRET` | Protege el cron de facturas |
| `USD_RATE_API` | Cotización dólar oficial (default `dolarapi.com/v1/dolares/oficial`) |
| `USD_RATE_FALLBACK` | ARS por USD si la API falla |

Con `GALIOPAY_MODE=mock` no se llama a la API real: `/api/payments/create` devuelve un checkout simulado
(`/mock-checkout`) y podés aprobar el pago con el botón "Simular transferencia aprobada".

### 3. GalioPay

Integración ya implementada contra la API real ([docs](https://pay.galio.app/docs/api/introduccion)):

- Base: `https://pay.galio.app/api`, endpoint `POST /payment-links` (`GALIOPAY_CREATE_PAYMENT_PATH=/payment-links`).
- Auth: `Authorization: Bearer {API_KEY}` + `x-client-id: {CLIENT_ID}` (`GALIOPAY_AUTH_MODE=bearer`).
- Se crea un **payment link** con `items`, `referenceId`, `notificationUrl` y `backUrl`; la respuesta `url` es la pasarela.
- El `backUrl` de éxito/fallo apunta a la **app del cliente**: el componente envía `returnUrl` con su URL actual.
  Si no se envía, se usa `https://TU-DOMINIO/pago` (página neutral del backend).
- `GALIOPAY_SANDBOX=true` crea links de prueba (solo aplica con `GALIOPAY_MODE=live`).

El webhook entiende el payload de GalioPay (`approved` y `refunded`) y valida la firma opcional
`X-GalioPay-Signature: v1=HMAC_SHA256(timestamp + "." + rawBody)` con `GALIOPAY_WEBHOOK_SECRET`,
usando `X-GalioPay-Event-Id` para idempotencia:

```json
{
  "id": "699f004c01b956cd4250aa77",
  "paymentMethodId": "TRANSFER",
  "amount": 1000,
  "netAmount": 970,
  "moneyReleaseDate": "2026-02-25T14:10:00.000Z",
  "status": "approved",
  "currency": "ARS",
  "date": "2026-02-25T13:59:40.406Z",
  "referenceId": "test-ref-1234567890"
}
```

En GalioPay configurá la URL del webhook (o se envía como `notificationUrl` al crear el link):

```
https://TU-DOMINIO/api/webhooks/galiopay
```

> Monto mínimo de GalioPay: `$100`. Si un cliente tiene `monthlyAmount` menor, la creación del link falla.

```json
{
  "id": "699f004c01b956cd4250aa77",
  "paymentMethodId": "TRANSFER",
  "amount": 1000,
  "netAmount": 970,
  "moneyReleaseDate": "2026-02-25T14:10:00.000Z",
  "status": "approved",
  "currency": "ARS",
  "date": "2026-02-25T13:59:40.406Z",
  "referenceId": "test-ref-1234567890"
}
```

En GalioPay configurá la URL del webhook:

```
https://TU-DOMINIO/api/webhooks/galiopay
```

## API

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/subscription/status?key=KEY` | Estado de la suscripción (usado por el componente) |
| `POST` | `/api/payments/create` | Crea el pago. Body `{ "clientKey": "..." }` |
| `POST` | `/api/webhooks/galiopay` | Webhook de GalioPay (idempotente) |
| `GET/POST/PATCH/DELETE` | `/api/admin/clients` | Alta/edición/borrado de clientes (sesión del panel o `x-admin-key`) |
| `POST` | `/api/admin/tickets` | Carga manual de un ticket desde el panel (multipart con capturas en `attachments`, o JSON) |
| `POST` | `/api/admin/payments` | Confirma un pago manual (efectivo/transferencia externa) |
| `GET/POST/PATCH/DELETE` | `/api/admin/time` | Horas: listado por rango, carga a mano y cronómetro (`{ action: "start" \| "stop" }`) |
| `GET/POST/PATCH/DELETE` | `/api/admin/costs` | Costos fijos mensuales (ARS/USD) |
| `GET` | `/api/admin/dashboard?period=month\|all` | Ganancias, costos, deuda y cotización |
| `POST` | `/api/admin/login` \| `/logout` | Sesión del panel `/admin` |
| `GET/POST` | `/api/cron/daily` | Avisos de vencimientos (`x-cron-secret`) |
| `GET/POST` | `/api/cron/uptime` | Monitoreo de caídas (`x-cron-secret`; lo llama el workflow «Monitoreo») |
| `GET/POST/DELETE` | `/api/admin/infra` | Vencimientos y monitores (admins) |
| `GET/POST` | `/api/cron/invoices` | Genera facturas del período y marca vencidas (`x-cron-secret`) |
| `GET` | `/api/admin/billing/invoice?clientId=...&period=YYYY-MM` | Factura mensual en PDF (`all=1` = todos los clientes; `inline=1` la abre) |
| `POST` | `/api/admin/quotes` | Presupuesto en PDF con el formato de la factura (prospecto/reunión o cliente; ver abajo) |
| `GET` | `/api/receipts?key=KEY&invoiceId=...` | Comprobante de pago en PDF (factura paga) |
| `GET` | `/api/protected` | Ejemplo de recurso protegido por suscripción |
| `POST` | `/api/mock/pay` | Solo en modo mock: simula webhook aprobado |

## Panel de administración (`/admin`)

UI sencilla para cargar/editar clientes, ver la **deuda** de cada uno y **confirmar pagos manuales**
(para quien paga por fuera de GalioPay).

1. Configurá en el servidor: `ADMIN_USERNAME`, `ADMIN_PASSWORD` (y opcional `ADMIN_SESSION_SECRET`).
   Si no definís `ADMIN_PASSWORD`, se usa `ADMIN_API_KEY`.
2. Entrá a `https://TU-DOMINIO/admin` e iniciá sesión. La sesión va en una cookie HttpOnly firmada (12 h).
3. Podés: crear cliente (con `start_period`), editarlo, **borrarlo** (con confirmación; elimina en cascada
   sus facturas y pagos) y confirmar pago seleccionando facturas impagas + medio de pago + nota.
   Queda registrado como pago `provider = manual`.
4. **Resumen mensual (dashboard):** **ganancias fijas** (suma de las suscripciones de los clientes activos)
   en ARS, en USD y totales convertidas con la **cotización del dólar oficial en tiempo real**
   (toggle USD ⇄ ARS), costos fijos mensuales, **ganancia final mensual** y deuda actual.
   Muestra además lo cobrado en el mes.
5. **Costos fijos:** sección para cargar/editar/borrar costos en ARS o USD; se suman al total convertido.
6. **Cargar ticket a mano:** botón «Nuevo ticket» en el Tablero para pedidos que llegan por WhatsApp,
   correo, llamada o reunión. Se elige el cliente, el tipo, por dónde llegó, la columna inicial,
   responsable, etiquetas y hasta 3 capturas (se pueden pegar con Ctrl + V). La descripción admite
   hasta 20.000 caracteres y «Limpiar formato de WhatsApp» saca fecha, hora y nombre de cada mensaje
   de una conversación copiada o exportada. No aplica la política de tipos del cliente ni el límite
   por hora del widget. El borrador queda guardado en el navegador hasta que se carga o se vacía.
   **Ticket tomado:** la tarjeta muestra quién lo tiene y queda bloqueado: solo esa persona puede
   soltarlo o pasárselo a otro (si su usuario se da de baja, se libera). El estado, la urgencia y los
   comentarios los puede seguir cambiando cualquiera.
7. **Pedir información al cliente:** en el ticket, «Pedir información» (o *Actividad → Mensaje al cliente*).
   El cliente lo ve en «Mis reportes» (y le llega por correo si dejó email) y responde ahí mismo. Con
   «Es una pregunta» el ticket pasa a *Esperando al cliente*; cuando responde, vuelve a *En análisis*
   y le avisa al responsable. Si se descartó por falta de información, el cliente también puede
   responder y el ticket se reabre. Las notas internas siguen sin verse.
8. **Infraestructura** (admins): dominios, hosting, SSL y licencias de cada cliente con su vencimiento,
   proveedor y costo; avisa a los administradores 30, 7 y 1 día antes y el mismo día (cron
   `/api/cron/daily`). En *Monitoreo* se carga la URL de cada sistema: con 2 fallas seguidas se marca
   caído, se abre un ticket crítico y se avisa; cuando vuelve, avisa y lo comenta en el ticket.
9. **Proyectos:** desarrollos grandes de un cliente con alcance, responsable, fecha de entrega, horas
   estimadas, presupuesto (solo lo ven los admins) y etapas que se tildan. Cada ticket se puede asociar
   a un proyecto desde su detalle: el avance y las horas del proyecto salen de sus tickets.
10. **Prospectos** (admins): personas interesadas en un desarrollo, antes de entrar a Ventas. Nombre,
   teléfono u otro contacto (uno de los dos es obligatorio), título del proyecto, observaciones, nivel de
   interés (opcional) y fuente (recomendado por un cliente, Instagram, Web, Facebook o vendedor). Se
   filtra por fuente e interés, y «Pasar a Ventas» crea el prospecto de Ventas en etapa «Nuevo».
   Cada prospecto tiene sus **reuniones**: presenciales (dirección opcional, con link a Maps) o virtuales
   (Google Meet, Discord, WhatsApp o Zoom, con link opcional), con día y hora. Se guardan en la agenda de
   quien las carga: aparecen en Mi día y a la hora llega el aviso con la dirección o el link.
11. **Ventas** (admins): prospectos por etapa (nuevo → contactado → propuesta → negociando), con
   presupuesto, abono mensual esperado y próximo paso con fecha. «Ganado: pasar a cliente» crea el
   cliente con su KEY y el abono, facturando desde el mes siguiente. Los seguimientos vencidos
   aparecen en Mi día.
12. **Agenda:** reuniones, llamadas y recordatorios en Mi día; a la hora llega el aviso por WhatsApp,
   Discord o correo.
13. **Resumen mensual para el cliente:** en Clientes → menú → «Resumen mensual para el cliente»: qué se
   resolvió, qué está en curso, horas dedicadas, avance de proyectos y caídas. Se edita, se copia para
   WhatsApp o se manda por correo.
14. **Mi día:** pantalla de inicio de cada usuario: sus tickets ordenados (para probar, en desarrollo,
   listos), las preguntas del agente que esperan respuesta, los tickets sin responsable (con botón para
   tomarlos), las horas de hoy y de la semana y, para los administradores, el estado de los cobros.
15. **Horas:** cronómetro por ticket (▶ en Mi día o pestaña *Horas* del ticket; queda visible en la
   cabecera mientras corre) o carga a mano (`1:30`, `2h`, `45m`). La sección *Horas* suma por cliente,
   por ticket y por persona, con filtros de período y exportación a CSV para Excel. Cada uno ve y corrige
   las suyas; los administradores ven las de todo el equipo.
16. **Roles:** en *Usuarios* cada persona tiene un rol (se elige al invitarla y se cambia desde el menú):

   | Rol | Ve |
   | --- | --- |
   | Administrador | Todo: Resumen, Clientes, Cobros, Costos, Usuarios, bóveda, agente y horas del equipo |
   | Desarrollo | Mi día, Tablero, Terminados, Horas propias, Documentación, bóveda y agente de GitHub |
   | Soporte | Mi día, Tablero, Terminados, Horas propias y Documentación |

   Los permisos se controlan en la API (`src/lib/admin/access.ts`), no solo en la pantalla: sin acceso a
   la plata, `/api/admin/clients` devuelve solo nombre, notas y repos. El rol se lee de la base en cada
   pedido, así que un cambio de rol o una baja rige al instante. Siempre queda al menos un administrador.
   El acceso de emergencia y la `ADMIN_API_KEY` son administradores.
17. **WhatsApp:** botón por cliente que abre un mensaje simpático indicando el monto a pagar y la fecha límite (día 10).

### Definir un cliente (API)

```bash
curl -X POST http://localhost:3000/api/admin/clients \
  -H "content-type: application/json" \
  -H "x-admin-key: TU_ADMIN_API_KEY" \
  -d '{ "name": "Cliente SRL", "email": "pagos@cliente.com", "monthlyAmount": 15000, "currency": "ARS" }'
```

La respuesta incluye `client_key`. Para rotarla: `PATCH` con `{ "id": "...", "rotateKey": true }`.

## Cómo integrar en otro proyecto

El gate es el paquete **`magon-pay-react`** (código en `packages/react/`). Solo depende de React
(`fetch` + inline styles), así que sirve en Next, Vite, CRA, Remix, etc.

### A) Desde npm (si lo publicás)

```bash
npm i magon-pay-react
```

Para publicarlo: `npm login && npm --workspace magon-pay-react publish --access public`.

### B) Desde el tarball (sin publicar, recomendado)

```bash
npm run pack:react          # genera magon-pay-react-1.0.0.tgz en la raíz
```

En el proyecto del cliente:

```bash
npm i /ruta/a/magon-pay-react-1.0.0.tgz
```

### C) Desde GitHub

Subí el `.tgz` como asset de un **Release** e instalalo por URL:

```bash
npm i https://github.com/TU-USUARIO/magon-payments/releases/download/v1.0.0/magon-pay-react-1.0.0.tgz
```

O publicá `packages/react` como repo propio e instalá `npm i github:TU-USUARIO/magon-pay-react`.

Guía completa de publicación (tarball, git subtree, npm registry): [`PUBLICAR.md`](./PUBLICAR.md).

### Uso

```tsx
import { MagonPayGate } from "magon-pay-react";

export default function App() {
  return (
    <MagonPayGate
      clientKey="magon_xxxxxxxx"          // KEY del cliente definida por Magon
      apiBaseUrl="https://pay.magon.com"  // backend de Magon
      pollIntervalMs={15000}              // re-chequeo mientras está bloqueado
      theme={{ primary: "#6d28d9" }}
      labels={{ title: "Suscripción pendiente" }}
    >
      <TuApp />
    </MagonPayGate>
  );
}
```

### Instrucción lista para pegarle a una IA

```
Integrá el gate de suscripciones de Magon en este proyecto React:
1. Instalá el paquete: `npm i magon-pay-react`
   (o desde el archivo: `npm i ./magon-pay-react-1.0.0.tgz`).
2. Envolvé el componente raíz de la app:
   import { MagonPayGate } from "magon-pay-react";
   <MagonPayGate clientKey="AQUI_LA_KEY" apiBaseUrl="https://pay.magon.com">
     <App />
   </MagonPayGate>
3. No agregues estilos ni dependencias extra: el gate trae su propia UI y se bloquea solo.
4. Si el backend de Magon está en el mismo dominio, omití apiBaseUrl.
5. Para personalizar, usá las props `theme` y `labels`.
```

Props principales:

| Prop | Tipo | Descripción |
| --- | --- | --- |
| `clientKey` | `string` | KEY del cliente (obligatoria) |
| `apiBaseUrl` | `string` | URL del backend; vacío = mismo origen |
| `pollIntervalMs` | `number` | Frecuencia de re-chequeo (default 15000) |
| `returnUrl` | `string` | A dónde vuelve GalioPay tras pagar. Por defecto, la página actual del cliente |
| `showLoadingScreen` | `boolean` | Verifica de fondo; el gate solo aparece si está vencida (default `false`) |
| `blockOnError` | `boolean` | Bloquear si falla la consulta (default `false`) |
| `theme` | `MagonPayTheme` | Colores, radio y tipografía (tema **oscuro** por defecto) |
| `labels` | `Partial<MagonPayLabels>` | Textos (i18n) |
| `logoSrc` | `string` | URL del logo; por defecto `https://magon.tech/assets/logos/logo.png` |
| `logo` | `ReactNode` | Logo propio (prioridad sobre `logoSrc`) |
| `logoAlt` | `string` | Alt del logo (default `"Magon"`) |
| `enforce` | `boolean` | `false` renderiza siempre `children` (default `true`) |
| `renderBlocked` | `(ctx) => ReactNode` | UI de bloqueo personalizada |
| `renderLoading` | `() => ReactNode` | UI de carga personalizada |
| `onStatusChange` | `(status) => void` | Callback con el estado actualizado |

También se exporta el hook `useMagonSubscription()`, la pantalla `PaymentBlockedScreen`, el logo
`MagonLogo` y el componente de comprobantes `MagonReceipts`.

### Comprobantes de pago (PDF)

`MagonReceipts` lista las facturas pagas y ofrece el comprobante descargable:

```tsx
import { MagonReceipts } from "magon-pay-react";

<MagonReceipts
  clientKey="magon_xxxx"
  apiBaseUrl="https://api-magonpayments.magonservices.cloud"
/>
```

El PDF lo genera el backend en `GET /api/receipts?key=...&invoiceId=...` (o `&period=YYYY-MM`): es la
misma factura mensual del panel (ver abajo), que al estar paga muestra la fecha de pago y el importe
adeudado en cero. Solo se entrega si la factura está paga (si no, 409 `INVOICE_NOT_PAID`).

### Factura mensual (PDF)

Cada mes, el día 1, el cron (`/api/cron/invoices`) genera la fila de `invoices` del mes anterior y desde
ese momento su factura está disponible. El PDF se arma **al vuelo** (no se guarda ningún documento) con
el formato de Magon Software LLC: número, fechas de emisión (día 1) y vencimiento (día 10), emisor,
"Facturar a", el servicio del cliente y los totales. Si la factura ya está paga muestra "pagado el …"
e importe adeudado en 0.

- **Número:** `PREFIJO-0001`. El prefijo (8 caracteres) sale del id del cliente y el correlativo es la
  posición de la factura entre las del cliente, ordenadas por período.
- **Servicio:** en el panel, al editar el cliente, se elige el tipo (por ahora solo *Cobro recurrente*)
  y la descripción que figura como concepto. Sin descripción se usa una genérica.
- **Descarga:** menú del cliente → *Factura del mes (PDF)*, o
  `GET /api/admin/billing/invoice?clientId=...&period=YYYY-MM` (sin `period` usa el último mes facturado).
- Los datos del emisor se editan en `INVOICE_ISSUER` (`src/lib/billing/config.ts`). La tipografía (Inter)
  va incrustada en `src/lib/billing/interFonts.ts`.

## Seguridad (importante)

- El bloqueo del componente es **UX**: vive en el navegador y puede evadirse editando el JS.
- La protección real va en el **backend**. Usá `requireActiveSubscription(clientKey)` en tus rutas:

```ts
import { requireActiveSubscription } from "@/lib/guards/requireSubscription";

export async function GET(request: Request) {
  const key = request.headers.get("x-magon-client-key");
  await requireActiveSubscription(key!); // lanza 402/404 si no está al día
  return Response.json({ data: "contenido protegido" });
}
```

- La `client_key` viaja en el front, así que tratala como token de integración: no es un secreto fuerte.
  Recomendado: restringir CORS/dominios, rate limiting y rotar la KEY si se filtra.
- Nunca expongas `SUPABASE_SERVICE_ROLE_KEY` ni `GALIOPAY_API_KEY` en el cliente.

## Deploy

Guía completa en [`DEPLOY.md`](./DEPLOY.md). Resumen:

- El backend se despliega en **Vercel** y `pay.magon.com` apunta ahí.
- **Supabase** es solo la base de datos (no recibe el webhook).
- GalioPay notifica a `https://pay.magon.com/api/webhooks/galiopay`.
- `vercel.json` incluye el build del paquete React y el cron diario de `/api/cron/invoices`.

## Scripts

```bash
npm run dev         # desarrollo (compila el paquete React y levanta Next)
npm run build       # build de producción
npm start           # servir build
npm run typecheck   # tsc --noEmit
npm test            # tests (vitest): facturación, webhook, pagos, roles, horas, vencimientos, monitoreo
npm run build:react # compila solo el paquete magon-pay-react
npm run pack:react  # genera el .tgz instalable del paquete
```
