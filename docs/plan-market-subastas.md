# Plan de implementación — Casa de Subastas desde el launcher y mercado de personajes

Estado: **Fase 0 iniciada; resultados en [fase0/informe.md](fase0/informe.md)**. No hay todavía funcionalidad nueva desplegada.

## 1. Punto de partida comprobado

- `GET /api/v1/auction-house` es de solo lectura. Devuelve un máximo de 500 filas de `auctionhouse` con nombre, calidad, nivel de objeto, precios y fecha; el launcher lo muestra como pestaña de solo lectura.
- Los iconos de inventario son opcionales en la interfaz y la API de inventario no entrega todavía una URL de imagen. Ya existe un proveedor local que extrae iconos reales del cliente (`viewer/icons.mjs`, commits `76393ee` y `51ce686`), pero falta conectarlo al catálogo y manejar sus ausencias. La vista 3D actual (`ModelPreview`) usa los MPQ locales del cliente para monturas y algunos objetos de la tienda; no sirve aún para cualquier objeto de una subasta.
- No existe mercado de personajes, custodia, transferencias entre cuentas ni UI relacionada.
- La API dispone de pools separados de autenticación, personajes y mundo, y ya tiene sesiones, administración con 2FA, ledger económico y migraciones versionadas.

## 2. Decisiones de arquitectura

### 2.1 La casa de subasta debe ejecutarse en el hilo del worldserver

No se deben modificar a mano desde Rust las filas de `auctionhouse`, `auction_bids` ni el correo de reembolso mientras el worldserver mantiene las subastas en memoria. Un UPDATE directo puede ser sobrescrito por el juego, duplicar reembolsos o entregar objetos dos veces.

Arquitectura recomendada:

1. La API valida sesión, personaje, precio esperado y saldo; registra una **intención idempotente** (puja, compra inmediata, publicación o cancelación).
2. Un puente ejecutado en el hilo del mundo (preferentemente un módulo pequeño de AzerothCore; ALE solo si expone operaciones nativas suficientes) reclama la intención, invoca las operaciones nativas de la Casa de Subastas y devuelve el resultado.
3. El launcher nunca escribe precios definitivos. Envía `expectedCurrentBid`, `expectedBuyout`, `characterGuid`, importe exacto en cobre y clave de idempotencia. El servidor responde `409` si cambió la subasta o el mínimo de puja.
4. La UI refleja el estado confirmado desde el servidor; el contador usa hora del servidor y se refresca periódicamente. No se considera una puja confirmada hasta recibir el resultado del worldserver.

Antes de implementar la escritura se hará un **spike obligatorio** para verificar si las APIs nativas permiten pujar/entregar en nombre de un personaje desconectado. Si solo funcionan con un `Player` conectado, el módulo del mundo deberá añadir la variante offline segura o la función quedará limitada a personajes conectados; no se simulará con SQL directo.

### 2.2 Mercado de personajes solo desde el launcher

No habrá NPC, comando del juego ni addon. La API expone exclusivamente endpoints autenticados para la sesión del launcher; la administración y resolución de disputas queda detrás del panel admin con 2FA.

Un vendedor no puede listar un personaje que siga disponible en su cuenta: podría entrar, vaciarlo o cambiarle el equipo después de la venta. Por ello el listado se basa en **custodia real**:

- validar que el personaje está desconectado y es propiedad de la cuenta;
- pasarlo a una cuenta de custodia bloqueada, sin credenciales utilizables, ajustando `characters.account` y `realmcharacters` en una transacción;
- guardar una instantánea/versión de lo ofrecido y bloquear la edición;
- devolverlo a la cuenta vendedora al cancelar o transferirlo a la compradora al completar la compra.

La transferencia de personaje es solo de ese personaje: oro y objetos que lleva encima se transfieren con él; los recursos de cuenta (FOC, correo pendiente, monturas/reliquias ligadas a cuenta, logros de cuenta, listas de amigos, pertenencia a hermandad, equipos de arena, subastas activas) no se transfieren. La elegibilidad debe impedir listar personajes con subastas/correos pendientes, liderazgo de hermandad, operaciones económicas en curso o cualquier estado que el módulo del juego no pueda transferir limpiamente.

La compra se hará con saldo FOC en la primera versión, usando las reservas atómicas ya existentes. El precio se guarda en centiFOC y se muestra con sus decimales reales. Si posteriormente se ofrece oro, la cobranza y el pago al vendedor deberán pasar por el puente del mundo y el correo del juego, con comisión explícita y un personaje de cobro designado; nunca se moverá oro por SQL desde la API.

### 2.3 Visuales y estadísticas reales

No se debe construir el modelo a partir de `item_template` aislado. Un mismo objeto puede tener sufijo aleatorio, encantamiento, gemas, cargas, durabilidad o propiedades distintas en `item_instance`.

- **Estadísticas:** el worldserver será la autoridad de las líneas reales de tooltip. La API almacenará/entregará una instantánea estructurada: nombre, calidad, nivel de objeto y nivel requerido, tipo, daño/velocidad/armadura, atributos, resistencias, bonificaciones de equipo, encantamientos, gemas, conjunto, hechizos, durabilidad, cargas, vínculo, precio de venta y requisitos. La instantánea se cachea por `itemGuid` + versión de datos y se recalcula si cambia.
- **Icono transparente:** servir un PNG/WebP RGBA normalizado, con caché local/HTTP y URL versionada. Se obtiene del icono real de display del objeto o, cuando corresponda, de una miniatura transparente renderizada desde el modelo; nunca se inventa un icono por nombre.
- **Modelo 3D:** reutilizar el visor WotLK existente y los MPQ del cliente instalado. La API entrega `displayId`, `itemEntry` y metadatos del modelo; el render se hace bajo demanda en el launcher, con fallback a icono si no hay modelo, WebGL2 no está disponible o faltan datos del cliente. El servidor no distribuirá los MPQ ni assets propietarios del cliente.
- **Precio real:** todos los precios viajan como enteros de cobre (y FOC en centiFOC para el mercado de personajes). El formateo a oro/plata/cobre es solo visual.

## 3. Modelo de datos propuesto

Migraciones nuevas, con respaldo y prueba en una base aislada:

- `market_auction_commands`: `id`, `account_id`, `character_guid`, `auction_id`, `action` (`bid`, `buyout`, `create`, `cancel`), `currency`, `amount_copper`, `expected_version`, `expected_current_bid`, `expected_buyout`, `idempotency_key UNIQUE`, `status` (`pending`, `claimed`, `completed`, `failed`, `unknown`), `error`, timestamps.
- Proyección/materialización de lectura de subastas: `id`, `house_id`, `item_guid`, `item_entry`, `owner_guid`, `owner_account_hash` o visibilidad mínima, `count`, precios reales, `ends_at`, `revision`, `status`, `stats_version`, `cached_at`. Se refresca desde el mundo; nunca sustituye a las tablas del juego.
- `auction_bid_events`: historial auditable de pujas confirmadas, importes, postor y reembolsos.
- `character_market_listings`: `id`, `character_guid`, `realm_id`, `seller_account_id`, `escrow_account_id`, `price_foc_centi`, `currency`, `status` (`draft`, `active`, `reserved`, `sold`, `cancelled`, `rejected`), `version`, `snapshot_hash`, `snapshot_json`, `expires_at`, `buyer_account_id`, timestamps.
- `character_market_transactions`: compra, claves de idempotencia, reserva FOC, transferencia, liquidación al vendedor, comisión y estado; asientos enlazados al `economy_ledger`.
- `market_audit`: actor, acción, objetivo, detalle, resultado, IP saneada opcional.
- Las operaciones de movimiento de personaje/objetos se harán con transacciones cortas y bloqueos `FOR UPDATE`, verificando recuentos de filas; las escrituras de personaje irán en procedimientos o en el módulo del mundo según corresponda.

## 4. API propuesta

### Casa de subasta

- `GET /api/v1/auctions?cursor=&limit=&q=&category=&quality=&house=&sort=` — listado paginado, filtros, hora del servidor, precios exactos y próxima puja mínima.
- `GET /api/v1/auctions/{id}` — detalle autoritativo, objeto, estadísticas reales, visuales, vendedor público, estado de la subasta y versión.
- `POST /api/v1/auctions/{id}/bids` — `{ characterGuid, amountCopper, expectedVersion, expectedCurrentBid, idempotencyKey }`.
- `POST /api/v1/auctions/{id}/buyout` — compra inmediata con `expectedBuyout` y clave de idempotencia.
- `POST /api/v1/auctions` y `DELETE /api/v1/auctions/{id}` — publicar/cancelar objeto propio desde el inventario, según lo permita el puente del mundo.
- `GET /api/v1/auctions/mine` y detalle de operaciones propias.

Todas las mutaciones responden con una operación en estado `pending`/`unknown` si el mundo aún no confirmó; la UI debe consultar el historial y nunca reintentar con otra clave. Errores `409` significan estado obsoleto; `422` datos inválidos; `503` puente no disponible.

### Mercado de personajes

- `GET /api/v1/character-market/listings` — catálogo, filtros y paginación.
- `GET /api/v1/character-market/listings/{id}` — ficha de solo lectura con instantánea, estadísticas, equipo y advertencias de lo no transferible.
- `GET /api/v1/character-market/me/listings` y `GET /api/v1/character-market/me/purchases`.
- `POST /api/v1/character-market/listings` — elegir personaje, precio FOC, duración/confirmación; crea custodia y listado activo.
- `POST /api/v1/character-market/listings/{id}/cancel` — solo si sigue activo y sin compra reservada.
- `POST /api/v1/character-market/listings/{id}/purchase` — `{ expectedVersion, idempotencyKey }`; reserva/transfiere FOC, verifica cupo y transfiere el personaje.
- `GET /api/v1/character-market/operations/{id}` — estado autoritativo y conciliación.
- Rutas administrativas: retirar listado, resolver incidencia, reintentar una transferencia fallida y consultar auditoría.

## 5. Fases de entrega

> Resultado de Fase 0: ALE solo ofrece hooks de lectura de subastas y el cálculo real de estadísticas offline también requiere código del núcleo. La vía propuesta es un módulo C++ `mod-forja-market` que comparta la política transaccional con el handler nativo. La custodia básica de un personaje pasó una prueba aislada con datos temporales; los iconos reales se validaron con el cliente local y tienen fallback obligatorio. Detalle y límites en [fase0/informe.md](fase0/informe.md).

### Fase 0 — Puertas de decisión y prototipos

1. Confirmar en el código real de AzerothCore/ALE las operaciones nativas disponibles para puja, compra inmediata y publicación offline.
2. Crear una cuenta de custodia bloqueada y documentar el traslado de `characters.account` + `realmcharacters`.
3. Exportar/validar la resolución local `itemEntry → displayId → iconName/modelo` desde DBC/MPQ.
4. Aprobar política de moneda del mercado de personajes, comisión, duración, cancelación, cuentas vinculadas y tratamiento de disputas.

**Salida:** prototipo aislado que puje una subasta de prueba y transfiera un personaje de prueba entre dos cuentas desechables, con rollback verificado. Sin base de datos real.

### Fase 1 — Servicio de objetos y visuales

1. Migración de proyección/caché de objetos y endpoint de estadísticas reales.
2. Endpoint de iconos RGBA y fallback; integrar `Item` del visor existente para cualquier objeto.
3. DTOs de tooltip y pruebas de equivalencia contra el juego para objetos normales, aleatorios, encantados y con gemas.

**Salida:** cualquier `itemInstance` de staging se muestra con icono transparente y/o modelo 3D y estadísticas reales, aunque todavía no se pueda pujar.

### Fase 2 — Casa de subasta de lectura enriquecida

1. Sustituir el endpoint de 500 filas por catálogo paginado con filtros, hora del servidor, distinguiendo mis subastas y detectando caducadas.
2. Ficha de detalle con estadísticas/visuales y precio real en cobre, sin conversiones flotantes.
3. Paginación/caché/índices y pruebas de carga; no usar todavía escrituras.

**Salida:** el launcher permite explorar la Casa de Subastas real con visuales, stats y precios reales, manteniendo modo solo lectura.

### Fase 3 — Pujas y compra inmediata

1. Tabla de intenciones idempotentes y puente en el hilo del mundo.
2. Validación de saldo del personaje, puja mínima nativa y bloqueo de pujas propias; reserva de oro y reembolso por el mecanismo nativo comprobado.
3. Endpoints de pujar/comprar y estados `pending/unknown/completed/failed`; reconciliación por tick y tras reinicio.
4. UI: confirmación con precio exacto e idempotencia, contador con hora servidor, refresco en vivo, estados de error inequívocos, sin doble envío.

**Salida:** pujar y comprar desde el launcher con una única puja válida bajo concurrencia, reembolso exacto al postor superado y trazabilidad completa.

### Fase 4 — Mercado de personajes: custodia y publicación

1. Migraciones de listados/transacciones/auditoría y cuenta de custodia.
2. Elegibilidad, desconexión obligatoria, traslado a custodia y snapshot de ficha.
3. Catálogo y detalle solo launcher; cancelación con devolución verificada.
4. Admin: retirar, auditar y resolver incidencias sin exponer datos privados.

**Salida:** publicar y cancelar personajes de prueba con conservación exacta de oro, objetos, progreso y pertenencia a cuenta.

### Fase 5 — Compraventa de personajes

1. Reserva FOC atómica, compra con `expectedVersion` e idempotencia, transferencia a la cuenta compradora, liquidación al vendedor y comisión.
2. Procedimiento de compensación ante fallo a mitad: estado `reserved/unknown`, reintento seguro y ninguna doble transferencia ni doble cobro.
3. Confirmaciones reforzadas, historial, notificaciones y recibos.
4. Pruebas concurrentes de dos compradores, cancelación simultánea, cupo lleno y cuenta bloqueada.

**Salida:** una compra real transferida y liquidada exactamente una vez, con recibo y auditoría.

### Fase 6 — Endurecimiento, observabilidad y despliegue

1. Rate limits por cuenta, antifraude básico (pujas cruzadas, cuentas relacionadas si se permite detectarlas), límites de importe, bloqueo por mantenimiento.
2. Métricas: puente atrasado, órdenes `unknown`, subastas sin reconciliar, transferencias retenidas; alertas.
3. Respaldos, feature flags por etapa, migraciones compatibles hacia atrás y rollback documentado.
4. Auditoría de seguridad: IDOR/BOLA, importes de cobre/FOC, inyección, manipulación de precio tras confirmar, carreras API↔mundo y fugas de datos privados.

## 6. Criterios de aceptación

### Subastas

- Dos pujas simultáneas: solo la superior gana y el importe final coincide con el mínimo nativo.
- Un postor superado recibe exactamente un reembolso; retransmitir la misma petición no crea segunda puja ni segundo cargo.
- Una subasta caducada o comprada entre confirmación y envío devuelve conflicto; nunca cobra fuera de tiempo.
- La compra inmediata paga el `buyout` exacto y entrega el objeto una sola vez, incluso si el mundo se reinicia entre intención y confirmación.
- Los precios se muestran en oro/plata/cobre idénticos al entero de cobre del servidor; sin `Math.round` de oro.
- Todo objeto muestra icono RGBA real o fallback declarado; si tiene modelo, se renderiza desde el cliente; las estadísticas coinciden con el tooltip real del objeto físico.

### Mercado de personajes

- Un personaje listado desaparece para el vendedor y no puede seleccionarse/iniciar sesión hasta cancelar o comprar.
- Cancelar devuelve el mismo personaje a la cuenta original sin cambios en oro, inventario, experiencia o equipo.
- Dos compradores concurrentes: solo uno paga y recibe; el otro recibe conflicto. Nunca hay doble cargo FOC ni doble transferencia.
- Un fallo en cualquier paso deja una operación recuperable y auditoría; nunca un personaje sin dueño, duplicado o un pago sin transferencia.
- Un listado no puede comprarse por la cuenta vendedora ni superar el cupo de personajes de la cuenta compradora.
- Todo listado muestra claramente qué no se transfiere y exige confirmación final con el precio FOC exacto.

## 7. Riesgos principales y mitigación

| Riesgo | Mitigación |
|---|---|
| API y worldserver compiten por la subasta | El puente del mundo es el único ejecutor; intenciones idempotentes y bloqueo de versión. |
| Puja offline no soportada por APIs nativas | Spike previo; ampliar módulo del mundo o restringir claramente estado online, nunca SQL directo. |
| Estadísticas distintas al juego | Calculadas por el núcleo del mundo, no por heurísticas del frontend; fixtures de comparación. |
| Modelos no disponibles o WebGL ausente | Fallback a icono/placeholder; carga local bajo demanda y caché acotada. |
| Vendedor altera personaje tras publicarlo | Custodia real al publicar, snapshot/versionado y bloqueo de sesión. |
| Disputa o fallo entre transferir y pagar | Saga con estados y compensación, auditoría, reconciliación y toggle de mantenimiento. |
| Exposición de datos privados | La ficha pública solo contiene información del personaje; nunca correo, cuenta, IP ni tokens. |
| Carga de assets en la API | Iconos con caché/CDN; modelos renderizados localmente; no descargar MPQ desde el servidor. |

## 8. Orden recomendado

1. **Primero** congelar el contrato de la Casa de Subastas y hacer el spike de pujas en el mundo.
2. Después, objetos/visuales y catálogo de solo lectura; permiten validar el visor con datos reales antes de tocar dinero.
3. Luego pujas/compra inmediata con idempotencia y pruebas de concurrencia.
4. Abordar el mercado de personajes cuando la custodia y la transferencia entre cuentas estén validadas en staging.
5. No publicar ambas funciones en producción a la vez: primero subastas en modo solo lectura, después escritura, y por último mercado de personajes con cupo limitado y supervisión administrativa.
