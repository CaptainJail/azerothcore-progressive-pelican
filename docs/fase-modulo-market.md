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
