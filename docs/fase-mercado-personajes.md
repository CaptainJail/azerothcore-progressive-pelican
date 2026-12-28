# Mercado de personajes: primera fase verificable

## Alcance

Compraventa de personajes entre cuentas, a **precio fijo y solo FOC**. No hay
ofertas, subastas de personajes, trueque por oro, venta de cuentas completas ni
retiro en dinero real. El mercado nace **desactivado** y con lista explícita de
cuentas; la navegación del launcher solo aparece cuando la API responde que la
cuenta puede operar.

## Autoridad y recorrido de una operación

1. El launcher exige una confirmación explícita y crea una clave idempotente.
2. La API Rust valida forma, sesión y precondiciones de lectura, y escribe
   únicamente una intención `pending` en `character_market_commands`.
3. `mod-forja-character-market`, en el hilo del mundo, reclama una orden y
   llama a `forja_character_market_execute`.
4. El PROCEDURE bloquea filas y completa toda la operación en una transacción
   InnoDB: custodia/propiedad, FOC, comisión, publicaciones, recibo, asientos y
   auditoría. Después actualiza la caché de cuenta del personaje.

La API no modifica `characters.account`, `economy_wallets` ni el libro mayor.
El módulo tampoco confía en los saldos enviados por el cliente.

### Custodia

Al publicar, el personaje pasa de la cuenta vendedora a la **cuenta técnica
0** en la misma transacción que crea la publicación. Esa cuenta no tiene
credenciales de acceso y el personaje no puede iniciar sesión: el listado de
selección del vendedor ya no lo contiene. La custodia evita que el vendedor
venda un personaje y siga jugando o vaciándolo, incluso si el mundo se reinicia.

`active_character_guid` es una columna generada con índice único: solo puede
existir una publicación activa por personaje. Cancelar devuelve el personaje
al vendedor. Comprar lo entrega a la cuenta compradora. No existe un estado
intermedio confirmado: o la transacción completa ocurrió o MySQL la revirtió.

## Reglas de elegibilidad aplicadas por el PROCEDURE

- Motor del reino encendido, economía FOC encendida, cuenta en allowlist y
  comisión entre 0 y 10000 puntos básicos.
- Precio entre mínimo/máximo configurados y límite duro de 1.000.000.000
  centiFOC (10.000.000 FOC).
- Personaje propiedad del vendedor, desconectado (`online=0` y ausencia en
  `ObjectAccessor`), con nivel mínimo configurado (10 por defecto).
- Sin correo en el buzón, subastas/pujas propias, gremio, equipo de arena,
  pedidos de tienda pendientes ni operaciones económicas pendientes que
  involucren al personaje.
- Comprador distinto del vendedor, con cupo de personajes en su cuenta.
- Saldo disponible = `foc_balance_centi - foc_reserved_centi`; los FOC
  reservados por otra operación no se pueden gastar.

Los bloqueos son deliberadamente estrictos para esta primera fase. En
particular, el personaje debe salir del gremio y de arena y vaciar su buzón
antes de publicarse. Los datos de cuenta como logros compartidos, monturas de
cuenta, credenciales, cartera FOC y otros personajes no se transfieren. El
personaje viaja con sus filas ligadas a su GUID y su inventario; la cartera FOC
permanece en cada cuenta. La interfaz lo muestra antes de confirmar.

## Dinero, comisión e idempotencia

El PROCEDURE calcula:

```text
comisión = floor(precio_centiFOC * commission_bps / 10000)
neto_vendedor = precio_centiFOC - comisión
```

En la misma transacción debita al comprador el precio bruto, acredita al
vendedor el neto y crea asientos `character_sale_buy` y
`character_sale_sell` en `economy_ledger`, referenciando la venta. La comisión
queda retenida y no se acredita a ninguna cartera de usuario. La suma de
carteras más comisiones no cambia.

La clave de idempotencia es única por cuenta y acción. Repetir la petición con
el mismo cuerpo devuelve el mismo recibo; usar la misma clave con otro cuerpo
es conflicto. Un fallo de red no elimina la intención guardada en el launcher:
el reintento reutiliza la misma clave. Un recibo `completed` no vuelve a
ejecutarse porque el PROCEDURE solo acepta órdenes `processing`.

## Recuperación

- `processing` es un recibo reclamado cuyo trabajo todavía no confirmó. Si el
  mundo cae, InnoDB revierte la transacción; el arranque devuelve la orden a
  `pending` hasta tres intentos.
- Un error de negocio revierte todo y deja el recibo `failed` con mensaje
  comprensible. Nunca cobra sin entregar el personaje.
- `completed` se escribe dentro de la transacción de negocio. Si el proceso cae
  después del COMMIT pero antes de responder, el recibo ya está completado y
  la recuperación no lo repite.
- Los errores SQL inesperados se registran como `DATABASE_ERROR` sin mostrar
  detalles internos al usuario.

## Verificación realizada

### Base de datos aislada

Se aplicó la migración real sobre una base temporal `forja_cm_stage_1425` en el
MySQL de staging, con tablas vacías clonadas por `CREATE TABLE ... LIKE` y
cuentas/personajes inventados. **No se tocaron tablas de producción.** El
fixture reproducible está en
[`tools/character-market/sql_transaction_test.sql`](../tools/character-market/sql_transaction_test.sql).

Resultados del PROCEDURE:

- `LISTED`: el personaje queda en cuenta 0, publicación activa, FOC intacto.
- `CANCELLED`: propietario restaurado y publicación cerrada, sin movimientos
  FOC.
- `SOLD`: comprador 10000→5000, vendedor 100→4600, precio 5000, comisión 500,
  neto 4500; asientos −5000 y +4500; propietario nuevo = comprador.
- Repetir el recibo completado no crea otra venta ni mueve saldos.
- Un segundo comprador recibe rechazo y conserva sus 1000 centiFOC.
- Saldo insuficiente revierte cartera y propiedad y deja la publicación activa.
- Buzón con correo, personaje conectado, nivel bajo y precio fuera de rango se
  rechazan antes de la custodia.
- La misma cuenta no puede comprar su publicación; no mueve FOC.
- Con el mercado desactivado, comprar falla y cancelar sigue funcionando.
- Cancelar una publicación rechazada recupera el personaje y no mueve dinero.
- Conservación: carteras iniciales 11100, cartera final 10600 + comisión 500 =
  11100. Cuatro publicaciones históricas, una venta, un evento y cero activas.

Al terminar se eliminó la base temporal y sus archivos de prueba.

### Launcher

`npm run build` correcto. `npm run test:character-market-ui` contra el bundle
real y API simulada: seis PASS.

- Cuenta no autorizada no ve la entrada «Personajes».
- Cuenta autorizada ve saldo disponible real, comisión y bloqueo de gremio.
- Publicar exige precio válido y aceptación explícita; el seguimiento llega a
  completado y guarda la clave `launcher-char-…`.
- Error de red al comprar conserva la intención; reintentar reutiliza exactamente
  la clave, recupera el mismo recibo y no duplica la orden.
- Recarga recupera el recibo terminal sin reenviar.
- Desactivar el mercado retira la sección de la navegación.

## Estado de publicación y límites

- Código backend y migración versionados en `a3068ee`. La imagen de API y la
  imagen mundial se compilan desde ese commit; el resultado debe consultarse
  en Actions antes de desplegar.
- La interfaz está en el árbol de trabajo y se publica como release de launcher
  separado. El movimiento de la subasta a Tienda que ya estaba sin versionar
  **no forma parte del commit del mercado**.
- La migración `014_character_market.sql` no se ha aplicado a producción.
- El mercado no se ha habilitado para ninguna cuenta real.
- Pendiente antes de abrir: instalar la imagen nueva solo en staging con el
  mundo real, recorrer publicar/cancelar/comprar desde el launcher contra ese
  mundo y probar `SIGKILL` antes/después del COMMIT. La prueba SQL valida la
  atomicidad de MySQL, no sustituye la prueba del trabajador C++.
- No se ha probado con el cliente WoW conectado una venta real. El núcleo y el
  PROCEDURE bloquean personajes en línea; esa condición debe confirmarse en la
  prueba de staging con el mundo compilado.

## Despliegue y recuperación operativa

1. Respaldo completo de `acore_characters` y del volumen/carpeta de mundo.
2. Aplicar la migración como root. Solo crea tablas y un PROCEDURE nuevos, con
   ajustes desactivados; no modifica personajes, FOC ni subastas existentes.
3. Desplegar API y mundo nuevos con el mercado desactivado.
4. Insertar únicamente cuentas de prueba en `character_market_allowlist`, poner
   `enabled=1` y ejecutar el recorrido completo en staging.
5. Solo con evidencia, activar en producción por allowlist y observar recibos,
   eventos, heartbeats, errores y saldos antes de ampliar.

Interruptor de emergencia:

```sql
UPDATE acore_characters.character_market_runtime_settings SET enabled=0 WHERE id=1;
```

Desactivar impide publicar y comprar. Las cancelaciones deben seguir
procesándose para devolver los personajes. **No restaurar una imagen antigua
sin ese trabajador mientras existan publicaciones activas o recibos pendientes:**
primero hay que cancelar y comprobar que no queda ningún personaje en custodia
0. Nunca editar `characters.account` o carteras FOC a mano para reparar una
venta; usar el PROCEDURE y la auditoría.
