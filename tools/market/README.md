# Validación aislada de Forja Market

Estos scripts son exclusivamente para una fase `acore_phase0_*` desechable en el VPS de staging. No deben apuntarse al contenedor de producción.

Orden utilizado:

1. `provision_staging.py`: copia el volumen de producción a `/var/lib/forja-stage-market` y crea `acore_phase0_{auth,characters,world}`. El esquema de personajes es solo estructura; el mundo estático se copia para poder arrancar. Nunca conecta el mundo de staging a los esquemas de producción.
2. Antes de arrancar hay que instalar en `acore_phase0_characters` las rutinas de `acore_characters` (el volcado de estructura no incluye rutinas), conceder `EXECUTE` a `acore` y `forja_api`, insertar la fila `market_runtime_settings(id=1,write_enabled=0)`, aplicar la lista blanca de prueba solo a las cuentas sintéticas `1002` y `1003`, desactivar `Playerbots.Enabled` en la copia de staging y sembrar `active_arena_season` si el core lo exige.
3. `start_staging_world.py`: crea los cuatro personajes sintéticos, el objeto `910001`, la subasta `990001`, limpia la cola y recrea el contenedor de staging sin puertos publicados sobre `/var/lib/forja-stage-market`.
4. `run_staging_poc.py`: batería de integración. Comprueba interruptor apagado, lista blanca, carrera de saldo con `SIGNAL`, puja con la transacción bloqueada por un lock externo, primera puja, rechazo por importe, fallo de auditoría con reversión completa, recuperación y segundo intento, superación con reembolso, compra inmediata, comisión nativa, objeto, auditoría y rechazo posterior.

El primer lock externo cambia el saldo del comprador a 100 cobre mientras el mundo ya validó 5.000.000; al liberar, `forja_market_debit` no encuentra saldo suficiente, emite `SIGNAL` y revierte toda la transacción. Después se restaura el saldo y se fuerza el reintento de la misma orden. Más adelante, un trigger temporal exclusivamente de staging hace fallar la inserción de auditoría durante una segunda puja; el script lo retira antes de forzar la recuperación de esa misma orden. Mientras la transacción asíncrona está pendiente, la orden queda `processing`, el oro y la subasta confirmados no cambian y el latido del trabajador refleja `busy=1`.

La prueba emite `PASS ...` y termina con `RESULT_STAGE_POC_OK`. Su bloque `finally` devuelve siempre `write_enabled=0` en staging.

## Aristas de negocio

`run_staging_edge_cases.py` se ejecuta sobre un `start_staging_world.py` recién creado:

- `auto`: auto-puja y auto-compra del postor actual, costo diferencial, incremento nativo del 5 %, snapshot obsoleto, cuenta propietaria y ausencia de reembolso a sí mismo.
- `exhausted`: un trigger de auditoría temporal fuerza tres intentos fallidos; el tercero marca `RETRY_EXHAUSTED` y no deja efectos. Requiere limpiar mail/eventos/órdenes y reiniciar el mundo entre modos.
- `expired`: el mundo arranca con `FORJA_TEST_EXPIRY_SECONDS=-5`; el vencimiento nativo devuelve el objeto y la orden posterior recibe `AUCTION_NOT_FOUND`.

## Caída real del proceso

`run_staging_crash_tests.py before|after` usa `docker kill -s KILL` sobre el worldserver de staging:

- `before`: mantiene un lock externo sobre la fila del comprador hasta que la orden está `processing`; mata el mundo antes del commit. Tras `docker start`, la misma orden completa en el segundo intento con un solo débito, un solo evento y sin correos.
- `after`: exige arrancar el mundo con `FORJA_TEST_PAUSE_MS=15000`. La imagen de staging `66ece26` lee esa variable únicamente para dormir el callback después del commit y antes de actualizar memoria. Se mata durante esa pausa, se comprueba que el estado confirmado quedó exactamente una vez y, tras reiniciar, se envía otra puja para demostrar que el mundo reconstruyó su memoria desde la base de datos. Sin la variable el código de producción no pausa nada. La imagen desplegada en producción es anterior (`8a00ad…`) y no contiene este hook.

Las pruebas de UI se ejecutan con `npm run build && npm run test:market-ui` dentro de `launcher`. Usan Chromium/ Brave headless, el bundle real y una API HTTP simulada con estado; no acreditan la red staging ni el cliente WoW.
