# Módulo de pujas desde el launcher — primera implementación

Estado: **módulo, migración y API desplegados en producción con escrituras deshabilitadas; PoC de staging pendiente**. La cola nace deshabilitada (`market_runtime_settings.write_enabled=0`) y todavía no existe interfaz de usuario para enviar órdenes.

## Componentes

### Worldserver

- [mod_forja_market.cpp](../docker/modules/mod-forja-market/src/mod_forja_market.cpp) se copia al árbol de fuentes en [Dockerfile](../Dockerfile) y el sistema de módulos de AzerothCore lo compila estáticamente.
- `ForjaMarketWorldScript` corre en el hilo del mundo. Cada 500 ms, solo si la escritura está habilitada, reclama como máximo una intención pendiente.
- Implementa `bid` y `buyout`; crear/cancelar subastas no forma parte de esta primera entrega.
- Exige que el personaje esté desconectado, pertenezca a la cuenta, pueda usar la casa y tenga oro suficiente.
- Rechaza pujas propias, importes fuera del máximo de cobre, incrementos insuficientes, subastas vencidas y snapshots de puja/buyout obsoletos.
- Para ejecutar usa las primitivas nativas: `AuctionHouseMgr::SendAuctionOutbiddedMail`, `SendAuctionSalePendingMail`, `SendAuctionSuccessfulMail`, `SendAuctionWonMail`, `AuctionEntry::DeleteFromDB`, `CHAR_UPD_AUCTION_BID`, `AuctionHouseSearcher::UpdateBid` y `AuctionHouseObject::RemoveAuction`.
- El débito se hace mediante `CALL forja_market_debit(guid, account, cost)`. Si el saldo no alcanza, el procedimiento emite `SIGNAL` y revierte junto con los correos y la subasta.
- La transacción se confirma con `DirectCommitTransaction`; después se consulta el estado de la orden. Solo si figura `completed` se modifica la subasta en memoria. Si compra inmediata no se confirma, se restauran los campos temporales de la entrada.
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
- **Worldserver:** nueva imagen `sha256:2756debb7c8f…`, contenedor recreado conservando red, puertos, entorno, etiquetas y los cuatro montajes originales. Arrancó, cargó los puentes económicos y registró «Forja Market worker cargado»; `write_enabled` sigue en cero. Contenedor anterior detenido y conservado como `forja-world-before-market` para rollback. Rollback: detener el nuevo, renombrarlo, restaurar el antiguo contenedor y arrancarlo.

## Próximos pasos obligatorios antes de habilitar

1. Compilar la imagen del worldserver y corregir cualquier error de API del fork; el workflow de imagen es manual.
2. Aplicar la migración 011 primero en staging y verificar `SHOW CREATE PROCEDURE` y permisos `EXECUTE` del usuario del mundo.
3. Ejecutar PoC con cuentas desechables y subastas propias: puja nueva, superación con reembolso, auto-superación, compra inmediata, subasta cambiada, personaje conectado, saldo insuficiente, reinicio durante `processing` y reintento de red.
4. Probar concurrencia con el cliente jugando: una puja nativa y una del launcher sobre la misma subasta deben serializarse en el hilo del mundo y nunca duplicar cargos.
5. Solo después activar el interruptor para cuentas internas y exponer la UI del launcher. El módulo no implementa todavía estadísticas de tooltip ni render 3D.

## Riesgo técnico pendiente

La verificación de saldo se hace antes de la transacción y el débito usa una condición de saldo; si otro proceso externo modificase el oro entre ambos pasos, `SIGNAL` revierte toda la transacción y la orden queda para reintento/fallo. No se ha validado aún el comportamiento real de `DirectCommitTransaction` bajo un `SIGNAL` ni la interacción exacta con el guardado asíncrono nativo del worldserver. El PoC es obligatorio antes de abrir escrituras.
