# Módulo de pujas desde el launcher — primera implementación

Estado: **módulo, migración y API desplegados en producción con escrituras deshabilitadas; PoC económico superado en staging aislado**. La cola nace deshabilitada (`market_runtime_settings.write_enabled=0`) y todavía no existe interfaz de usuario para enviar órdenes. No se ha probado con clientes reales conectados ni se ha abierto a usuarios.

## Componentes

### Worldserver

- [mod_forja_market.cpp](../docker/modules/mod-forja-market/src/mod_forja_market.cpp) se copia al árbol de fuentes en [Dockerfile](../Dockerfile) y el sistema de módulos de AzerothCore lo compila estáticamente.
- `ForjaMarketWorldScript` corre en el hilo del mundo. Cada 500 ms, solo si la escritura está habilitada y no hay una transacción asíncrona pendiente, reclama como máximo una intención pendiente. El callback pendiente se atiende en cada `OnUpdate`.
- Implementa `bid` y `buyout`; crear/cancelar subastas no forma parte de esta primera entrega.
- Exige que el personaje esté desconectado, pertenezca a la cuenta, pueda usar la casa y tenga oro suficiente.
- Rechaza pujas propias, importes fuera del máximo de cobre, incrementos insuficientes, subastas vencidas y snapshots de puja/buyout obsoletos.
- Para ejecutar usa las primitivas nativas: `AuctionHouseMgr::SendAuctionOutbiddedMail`, `SendAuctionSalePendingMail`, `SendAuctionSuccessfulMail`, `SendAuctionWonMail`, `AuctionEntry::DeleteFromDB`, `AuctionHouseSearcher::UpdateBid` y `AuctionHouseObject::RemoveAuction`. La actualización de la puja en la tabla nativa es SQL directo, no el prepared statement asíncrono.
- El débito se hace mediante `CALL forja_market_debit(guid, account, cost)`. Si el saldo no alcanza, el procedimiento emite `SIGNAL` y revierte junto con los correos y la subasta.
- La transacción se confirma con `AsyncCommitTransaction`, porque las funciones nativas de correo añaden prepared statements y `DirectCommitTransaction` abortaba el proceso en staging. El callback se atiende en el hilo del mundo. La entrada viva se actualiza de forma optimista, igual que el flujo nativo; si la confirmación falla, se restauran sus campos en memoria. En compra inmediata, la subasta y el objeto solo se retiran de memoria al confirmar.
- Una orden que quedó `processing` más de 60 segundos se recupera. Tras tres intentos se marca fallida por agotamiento. Una orden ya confirmada tiene `completed` dentro de la misma transacción y no se vuelve a ejecutar.
- Ante una excepción C++ inesperada, se registra el error y no se marca la orden como completada.

### Base de datos

[011_market_auction_commands.sql](../services/launcher-api/migrations/011_market_auction_commands.sql) crea:

- `market_runtime_settings`: interruptor de escrituras, desactivado por defecto.
- `market_auction_commands`: cola idempotente por cuenta + clave, con carga útil vinculada por hash, intentos, errores y resultado.
- `market_auction_events`: un asiento de auditoría por orden completada, con pujador anterior, importe, puja anterior y vendedor.
- `forja_market_debit`: débito condicional atómico para personajes desconectados.

### API Rust

- `POST /api/v1/market/auctions/{id}/bids` y `/buyout`: autentican, validan propiedad del personaje, formato y límites; comparan el precio esperado con la proyección SQL y encolan una orden. Devuelven `202` y el recibo, o `200` si es un reintento idempotente idéntico.
- `GET /api/v1/market/operations/{id}`: solo el propietario puede consultar su estado, error y resultado.
- Una misma clave con otra carga útil devuelve `409`.
- La API no mueve oro ni escribe tablas nativas de subastas o correo. El módulo vuelve a validar todo contra el estado vivo del mundo.
- La proyección SQL puede retrasarse respecto a la memoria del mundo; la autoridad final es el módulo.

## Verificación realizada

- `cargo test` del API: **11 superadas, 0 fallidas**, incluidas las dos nuevas pruebas de claves y hashes de idempotencia.
- Migración 011 aplicada con éxito en una base MySQL temporal vacía `acore_phase0_market`: se comprobaron las tres tablas nuevas y `forja_market_debit`. La base temporal y los archivos de prueba se eliminaron.
- **Producción:** migración 011 aplicada con éxito; se verificaron tres tablas, procedimiento y `write_enabled=0`, cola y eventos con cero filas. `EXECUTE` concedido a `acore` y `forja_api`. La API con rutas de mercado fue desplegada; health público 0.8.1 y ruta sin autenticar responde 401. Contenedor API anterior conservado como `forja-launcher-api-before-market`. No se modificó ninguna tabla nativa de subastas/oro/correo.
- **El módulo C++:** la imagen `8cbb836` compiló con éxito en GitHub Actions run `52016451066`; después se corrigió la primera puja y `cc2b4b6` volvió a compilar en el run `52026576620`. Se verificó que el binario corregido contiene el trabajador y sus códigos de rechazo.
- **Staging aislado:** volumen propio `/var/lib/forja-stage-market`, esquemas `acore_phase0_auth`, `acore_phase0_characters` y `acore_phase0_world`, sin datos reales de personajes/cuentas. Se instalaron en staging la fila de configuración y el procedimiento con sus permisos. El PoC propio con cuentas y subasta sintéticas terminó con `POC_EXIT=0` y `RESULT_STAGE_POC_OK` sobre la imagen del commit `ece2425` (`sha256:9c93440482a05583d67c2e8c7f29f16b1230f0d5b7fb309c5eeae659a3d97a16`):
  - puja nueva de 100000 cobrada al primer postor; la siguiente puja de 100000 se rechazó con `BID_TOO_LOW` sin mover oro;
  - segunda puja de 105000 cobrada al segundo postor y correo de reembolso de 100000 al primero;
  - compra inmediata por 200000 cobrada al comprador; correo de reembolso de 105000 al segundo postor; correo de venta de 170000 al vendedor (comisión nativa del 15 %); objeto 910001 en correo del comprador y propiedad en `item_instance` transferida a 90002; subasta eliminada;
  - auditoría con tres eventos completados y orden posterior a la venta rechazada con `AUCTION_NOT_FOUND` sin mover oro; resultado de contabilidad: 3 órdenes completadas y 2 fallidas.
- **Producción (versión anterior):** imagen `sha256:2756debb7c8f…`, cargada con `write_enabled=0`. Durante el despliegue de la versión asíncrona se detectó que Pelican ya no conservaba el volumen original en la ruta del montaje. Se copió en caliente el volumen de producción a `/var/lib/forja-market-prod-ece2425` conservando archivos, se ajustó el propietario `999:982` y se montó esa copia estable en el contenedor nuevo. El contenedor anterior quedó como `forja-world-before-async`. El primer intento con la ruta vacía se descartó y la versión anterior se reinició temporalmente; no se tocaron datos económicos.
- **Producción (versión validada):** el contenedor `178be747-d58c-4e2e-bcb8-a3e88ae4e629` arrancó con la imagen de `ece2425`, informó «WORLD: World Initialized In 0 Minutes 26 Seconds», cargó el trabajador, alcanzó `OnUpdate` y mantuvo latidos con `busy=0 enabled=0`. La API pública respondió `ok=true`, versión `0.8.1`. Permanece `write_enabled=0` con cero órdenes y cero eventos en producción. El montaje de `/etc/machine-id` usa el archivo regular `/tmp/forja-prod-machine-id`; si se recrea el contenedor debe conservarse o regenerarse ese archivo. El volumen estable es `/var/lib/forja-market-prod-ece2425`.
- **Limpieza de staging:** tras conservar la evidencia se eliminaron el contenedor `forja-stage-market-world`, el volumen `/var/lib/forja-stage-market`, los esquemas `acore_phase0_*` y los scripts temporales de staging. Los respaldos de producción `forja-world-before-async` y `forja-world-before-market` se conservaron detenidos.

## Próximos pasos obligatorios antes de habilitar

1. Probar concurrencia con un cliente real: una puja nativa y otra del launcher sobre la misma subasta; comprobar serialización y ausencia de doble cargo. La transacción asíncrona deja una breve ventana optimista en memoria que debe revisarse frente a expiraciones nativas simultáneas.
2. Probar reinicio durante `processing` y recuperación por reintento; el PoC cubrió la cola en ejecución normal, no una caída del mundo en medio de una transacción asíncrona.
3. Probar saldo insuficiente a nivel transaccional (`SIGNAL` del procedimiento), subasta vencida y personaje conectado con fixtures controlados; las validaciones existen en código, pero no todas se ejecutaron en el PoC.
4. Exponer la UI del launcher y activar primero para cuentas internas. El módulo no implementa estadísticas de tooltip ni render 3D.

## Riesgos técnicos pendientes

- El estado en memoria se modifica de forma optimista antes de que confirme la transacción asíncrona, siguiendo el patrón nativo. Si la confirmación falla se restaura, pero entre ambos momentos el hilo del mundo podría atender operaciones nativas sobre esa subasta. No habilitar producción hasta probar concurrencia y decidir si hace falta un bloqueo por subasta.
- La recuperación de una orden `processing` tras caída del mundo no se ha probado con una transacción asíncrona ya enviada. La idempotencia de API sí tiene pruebas unitarias.
- El despliegue cambió la ruta del volumen de producción a una copia estable; las herramientas de Pelican deben revisarse para que no apunten de nuevo a la ruta antigua.

## Endurecimiento previo a habilitación (2026-12-27)

El commit `71801b7` y su build mundial `52135473309` (imagen `sha256:8a00ad8595d1c41694356260df3dca033d4930a98b0c139e5efaedff1c18765e`) eliminan la ventana optimista y añaden activación gradual:

- El parche [forja-auction-reservations.patch](../docker/patches/forja-auction-reservations.patch) añade reservas al `AuctionHouseObject` fijado. Las pujas/compra nativas y la cancelación del vendedor se rechazan mientras la subasta esté reservada; la expiración nativa la omite. Se validó que el parche aplica sobre las fuentes del lock y que el núcleo compila con él.
- El módulo trabaja con una copia sombra en compra inmediata y no actualiza la entrada viva hasta el callback exitoso. Una reversión deja la subasta viva sin cambios. Un watchdog registra Error si la transacción pendiente supera 5 segundos sin liberar la reserva.
- La migración [012_market_write_allowlist.sql](../services/launcher-api/migrations/012_market_write_allowlist.sql) crea la lista blanca por cuenta. Tanto API como mundo la exigen además de `write_enabled`. Producción tiene la lista vacía.
- API 0.8.2 añade `GET /api/v1/market/status`; health público confirmado. Se conservan las claves idempotentes y recibos.
- El launcher incorpora [MarketTradePanel.tsx](../launcher/src/components/market/MarketTradePanel.tsx): puja/compra, oferta mínima nativa del 5 %, importe en oro, confirmación, bloqueo por cuenta/personaje conectado, recibo persistido, consulta recuperable, mensajes de rechazo y refresco. `npm run build` (TypeScript + Vite) terminó correctamente. No se publicó un instalador nuevo.
- Latido reducido a cada 30 segundos.

### Evidencia de staging endurecido

Staging aislado se recreó desde cero con la imagen nueva, lista blanca solo para cuentas sintéticas `1002/1003` y `write_enabled=0` hasta iniciar el PoC. El suite [run_staging_poc.py](../tools/market/run_staging_poc.py) terminó con `POC_EXIT=0`, **26 PASS** y `RESULT_STAGE_POC_OK`:

- Con interruptor global apagado una orden quedó `pending`, `attempts=0`, sin movimientos.
- La cuenta sintética `1004`, fuera de lista blanca, recibió `ACCOUNT_NOT_ALLOWED`; no se movió su oro.
- Carrera real de saldo: una sesión externa mantuvo bloqueada la fila del comprador y confirmó saldo de 100 cobre mientras el mundo había leído 5.000.000. La orden quedó `processing attempts=1`; el procedimiento emitió `FORJA_MARKET_DEBIT_FAILED` (MySQL 1644), revirtió débito y subasta y no se creó auditoría. Restaurado el saldo y vencido el lease, la misma orden se reintentó y completó en `attempts=2` cobrando 100.000.
- Durante la transacción pendiente el latido mostró `busy=1` y el log registró «La transaccion de la reserva 990001 sigue pendiente tras 5 segundos; no se libera la subasta».
- Segunda puja: un trigger temporal de staging forzó un fallo de auditoría después de validar el saldo. El callback reportó rollback, la subasta viva nunca se modificó, el oro de ambos postores y la subasta confirmada quedaron intactos; no persistieron correos ni evento. Retirado el trigger y forzado el lease, la misma orden completó en `attempts=2`.
- Flujo económico final: primera puja 100.000; segunda puja 105.000 con reembolso 100.000; compra inmediata 200.000; vendedor con correo neto 170.000 (comisión nativa 15 %); segundo postor con reembolso 105.000; objeto en correo del comprador y propiedad transferida; subasta eliminada; tres eventos de auditoría; orden posterior rechazada con `AUCTION_NOT_FOUND` sin mover oro.
- Contabilidad final: IDs 12 y 14 (`bid`) completados en 2 intentos; 15 (`buyout`) completado en 1; 11, 13 y 16 fallidos en 1. Saldos finales: comprador 90002 `4.700.000`, segundo postor 90003 `4.895.000`, cuenta no autorizada 90004 `5.000.000`. Staging terminó con `write_enabled=0`.
- Límite de la prueba: no hubo un cliente WoW real conectado. La exclusión mutua con el tráfico nativo está implementada en el núcleo y compilada, pero la prueba de lock ejercita la transacción asíncrona del módulo, no una puja nativa simultánea del cliente.

### Producción endurecida

- Worldserver `178be747-d58c-4e2e-bcb8-a3e88ae4e629`, imagen nueva `sha256:8a00ad8595d1c41694356260df3dca033d4930a98b0c139e5efaedff1c18765e`. Arrancó con la sobrecarga habitual de playerbots: «WORLD: World Initialized In 10 Minutes 32 Seconds». Después cargó `Forja Market worker`, alcanzó `OnUpdate` y mostró latidos `busy=0 enabled=0` y la cola deshabilitada.
- El arranque de producción con playerbots tardó más de lo esperado (unos 10 minutos) por la carga de 5850 personajes; se comprobó que el proceso consumía CPU y no se intervino. El puerto 3724 quedó accesible y la API respondió health 0.8.2.
- Base de producción: `write_enabled=0`, lista blanca 0 filas, 0 órdenes, 0 eventos.
- Respaldo anterior detenido: `forja-world-before-reservations` (mundo con `ece2425`). Respaldo API: `forja-launcher-api-before-allowlist`. El respaldo de mundo apunta al montaje antiguo; para rollback debe montarse explícitamente la copia estable `/var/lib/forja-market-prod-ece2425` con la imagen anterior, no asumir que la ruta antigua de Pelican conserva datos.
- Tras conservar la evidencia se eliminaron el contenedor `forja-stage-market-world`, `/var/lib/forja-stage-market`, los tres esquemas `acore_phase0_*` y los scripts temporales. No se abrieron escrituras generales ni se publicó interfaz a usuarios.

## Pruebas adicionales sin cliente WoW (2026-12-27, tarde)

Se recreó staging aislado desde cero y se ejecutaron pruebas adicionales sobre el mundo `71801b7`/imagen `8a00ad…`. No se conectó ningún cliente WoW ni se tocó producción durante estas pruebas.

### Aristas de negocio: 25 PASS

- **Auto-puja** (`run_staging_edge_cases.py auto`, 15 PASS): el mismo postor `90002` ofertó 100.000 y luego 105.000. Solo pagó el diferencial de 5.000 (`5.000.000 → 4.895.000`), no se envió correo a sí mismo y la auditoría registró actor y postor anterior `90002` en la segunda oferta.
- La oferta de 107.000 del segundo postor fue rechazada con `BID_INCREMENT`: el mínimo nativo era `105.000 + 5 % = 110.250`.
- Un snapshot con puja esperada obsoleta recibió `STALE_AUCTION`; el vendedor `90001` recibió `CANNOT_BID_OWN_AUCTION`. Ninguno movió oro.
- **Auto-compra** del postor actual por 200.000 cobró solo los 95.000 restantes (`4.895.000 → 4.800.000`), envió 170.000 netos al vendedor y el objeto al comprador, sin reembolso al mismo postor. Auditoría exacta: dos `bid` y un `buyout`; contabilidad 3 completadas y 3 rechazadas.
- **Agotamiento** (`exhausted`, 8 PASS): un trigger temporal de auditoría hizo fallar tres intentos consecutivos. Cada uno quedó `processing` con `attempts` 1, 2 y 3 respectivamente, sin débito, correo, evento ni cambio de subasta. El siguiente vencimiento de lease marcó `failed`, `RETRY_EXHAUSTED`, `attempts=3`, mensaje «No se pudo confirmar la operacion tras varios intentos.». El trigger se retiró.
- **Expiración nativa** (`expired`, 2 PASS): el mundo arrancó con la subasta vencida; el núcleo la eliminó y devolvió el objeto al vendedor. La orden encolada después recibió `AUCTION_NOT_FOUND` sin mover oro.

No se pudo probar la rama `CHARACTER_MUST_BE_OFFLINE` con sesión real porque requiere el cliente; la condición de agente conectado no se simuló.

### Caída real del proceso: 16 PASS

Se construyó `66ece26` con una pausa opt-in exclusiva de staging: `FORJA_MARKET_TEST_PAUSE_AFTER_COMMIT_MS`, leída solo si está presente en el entorno. La imagen se usó únicamente en staging; producción sigue con `8a00ad…`, sin variables de prueba.

- **SIGKILL antes del commit** (`run_staging_crash_tests.py before`, 6 PASS): un lock externo retuvo la fila del comprador, la orden quedó `processing attempts=1` y se mató el contenedor. Tras liberar el lock, la base de datos mostró saldo 5.000.000, subasta `lastbid=0`, cero correos y cero eventos. `docker start` recuperó el lease y la misma orden terminó `completed attempts=2`; saldo final 4.900.000, subasta actualizada y exactamente un evento y un débito, sin correos.
- **SIGKILL después del commit antes del callback** (`after`, 10 PASS): el mundo entró en `TEST_PAUSE_AFTER_COMMIT` con la transacción ya `completed attempts=1`; el contenedor seguía vivo y dormido dentro del callback. Se mató con SIGKILL. Permanecieron durables el estado completado, saldo 4.900.000, subasta actualizada y un único evento. Al reiniciar, la orden no se repitió (`completed attempts=1`, saldo y evento sin cambios). El mundo alcanzó `OnUpdate` y una segunda puja de `90003` por 105.000 completó contra el estado reconstruido: `90003` pagó 105.000 y `90002` recibió un reembolso de 100.000.

La primera ejecución de `before` falló porque el fixture conservaba correo de la prueba de expiración anterior; se limpiaron todos los fixtures y la ejecución limpia pasó. La primera de `after` se lanzó antes de que el mundo terminara de arrancar; se limpió la orden pendiente y, con el mundo ya listo, la ejecución limpia pasó. No fueron defectos del módulo.

### E2E real del bundle del launcher: 7 PASS

Se añadió `launcher/scripts/market-ui-e2e.mjs` y el comando `npm run test:market-ui`. Ejecuta el bundle Vite/TypeScript real en Brave/Chromium headless contra una API HTTP local con estado (sin credenciales reales):

1. El bundle renderiza la sección Inventario/Casa de Subastas y muestra el panel de mercado para la cuenta habilitada.
2. La puja mínima de 10 oro equivale a 100.000 cobre y envía el snapshot correcto con seguimiento pendiente→procesando→completada.
3. Un HTTP 502 simulado después de encolar deja la orden creada, pero el launcher muestra error y conserva la clave.
4. El reintento idéntico reutiliza la misma clave, recibe `200` con el mismo recibo y no duplica la orden (3 POST, solo 2 órdenes).
5. La compra inmediata envía 200.000 cobre exactos y persiste el recibo.
6. Tras recargar la página, recupera la operación desde `localStorage` y la ve completar sin reenviar la compra.
7. Con el interruptor simulado apagado muestra modo consulta y no ofrece botón de envío. No hubo `pageerror`; `MARKET_UI_E2E_OK`.

### Estado final tras las pruebas

Los esquemas `acore_phase0_*`, el contenedor/volumen de staging y los scripts remotos se eliminaron de nuevo. Producción conserva `178be747…` arriba con `8a00ad…`, API 0.8.2 sana, heartbeat `busy=0 enabled=0`, `write_enabled=0`, lista blanca 0 filas, cola 0 y eventos 0. El script E2E y los arneses de aristas/caída quedaron versionados en `tools/market` y `launcher/scripts`.

## Activación del acceso general (2026-12-27 noche / 2026-12-28 UTC)

El usuario pidió expresamente abrir la Casa de Subastas desde el launcher a los usuarios.

### Launcher publicado

La release pública **v0.8.19** ya fue construida y publicada por el workflow automático `launcher-release.yml` (run `52151366593`, éxito) desde `dc1cabc`, que incluye el panel de puja/compra. El manifiesto público del updater `https://github.com/CaptainJail/azerothcore-progressive-pelican/releases/latest/download/latest.json` anuncia `version=0.8.19`, URL del instalador Windows y firma de 452 caracteres. No fue necesario publicar otra versión del launcher para abrir el acceso; los clientes existentes pueden actualizar desde el updater.

### Acceso general en servidor

Se añadió y aplicó [013_market_general_access.sql](../services/launcher-api/migrations/013_market_general_access.sql):

- `INSERT IGNORE` desde `acore_auth.account` hacia `market_write_allowlist`: 781 cuentas existentes quedaron incluidas, 0 ausentes.
- Trigger `acore_auth.forja_market_allow_new_account` AFTER INSERT: toda cuenta nueva recibe automáticamente una fila habilitada. Se probó con una cuenta sintética dentro de una transacción: el trigger insertó la fila con `enabled=1`; el ROLLBACK dejó cero cuentas y cero filas de allowlist del probe.
- La lista sigue permitiendo revocar una cuenta poniendo `enabled=0`. `write_enabled=0` continúa siendo el interruptor maestro.

### Incidente detectado al activar y corrección

El primer intento de poner `write_enabled=1` sobre la imagen `8a00ad…` hizo que el mundo procesara correctamente el estado, pero mostró que las líneas informativas «Escrituras observadas habilitadas» y «No habia orden pendiente» se emitían dos veces por sondeo (cada 500 ms). Se volvió inmediatamente a `write_enabled=0` (aprox. un minuto); cola y eventos seguían en cero.

El commit `799efe4` limita esos avisos informativos a una sola transición apagado→encendido y elimina el aviso de «sin orden»; los reclamos, confirmaciones, rollbacks y errores siguen registrándose. El workflow `52165025317` terminó con éxito. La imagen resultante se desplegó en producción:

- Digest GHCR: `sha256:b6930ff9ae6123251cd09eef2a47192d7707aebc133c3ceee51764cd89fd8acc`.
- Contenedor de respaldo detenido: `forja-world-before-log-throttle`.

### Estado productivo final verificado

- `write_enabled=1`; `enabled_accounts=7021` (incluye las cuentas humanas existentes y las cuentas de bots creadas por Playerbots; todas las cuentas actuales tienen fila habilitada).
- El trigger mantiene el alta automática de nuevas cuentas.
- `market_auction_commands`: 0 filas; `market_auction_events`: 0 filas en la primera comprobación tras la activación. No se registró aún una operación real de un usuario, por lo que la disponibilidad está habilitada pero queda pendiente la observación de uso real.
- Worker: `Latido worker ... busy=0 enabled=1` de forma sostenida; una única línea `Escrituras observadas habilitadas`; 0 errores `Unhandled/Unexpected worker` o rollbacks.
- `Server.log`: 52 KiB tras varias horas activo, sin crecimiento por sondeos informativos.
- API pública: `ok=true`, versión `0.8.2`. Puerto de juego 3724 accesible.
- El arranque de esta imagen tardó **74 minutos 12 segundos** porque Playerbots generó/cargó 6240 cuentas y 62400 personajes en esta iteración. Es una sobrecarga severa del fork ajena al mercado; no debe reiniciarse el mundo con frecuencia hasta investigar la configuración de Playerbots.

### Reversión inmediata

Ante cualquier anomalía: ejecutar `UPDATE acore_characters.market_runtime_settings SET write_enabled=0 WHERE id=1;`. El trabajador deja de reclamar nuevas órdenes; las ya confirmadas permanecen atómicas. Para revocar solo una cuenta: `UPDATE market_write_allowlist SET enabled=0 WHERE account_id=<id>`. Si se revierte la imagen al respaldo anterior, mantener `write_enabled=0` porque esa versión contiene el logging ruidoso.
