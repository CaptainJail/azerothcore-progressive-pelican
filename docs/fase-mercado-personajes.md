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

### Artefactos publicados

- Backend y migración: commit `a3068ee`. Workflow API `52228121057` exitoso;
  imagen `ghcr.io/captainjail/forja-launcher-api@sha256:9152b3b6c0ad217fdc5e5014db71cb99436a12233919f9eb24b4163ea6b18d44`.
  Sustituye en producción al contenedor anterior, que quedó detenido como
  `forja-launcher-api-before-character-market`. Se conservaron entorno, bind
  de datos, usuario, red, labels de Traefik y reinicio.
- Launcher: release firmado **v0.8.23**, commit `aef9874`, workflow
  `52228463957`. Instalador de 67.204.094 bytes SHA-256
  `218b1e39e503f91f7ec16e5105f88dcee54bbd328aa137c8ebaec88f98d5a629`;
  `.sig` de 452 bytes y `latest.json` anunciando `0.8.23`. La UI solo aparece
  si la API autoriza la cuenta.
- Mundo: commit `e1ed314`, workflow `52240481349` exitoso con los módulos extra
  equivalentes a producción. Imagen
  `ghcr.io/captainjail/azerothcore-progressive-pelican@sha256:ab2ea0dfde80c0770d48d17c678384993c63eb25148df9dbaf4b24a088de679a`.
  El primer build completo `52229388272` y el build aislado sin extras
  `52228130915` también compilaron el nuevo `.cpp`. El primer build contiene
  toda la lógica; el segundo solo corrigió la categoría del logger a
  `module.forja.character.market` para que los latidos quedaran en el log.

El movimiento de la subasta a Tienda y la integración del mercado de personajes
como tercera pestaña se publicaron después en el commit `8aa8070`, release
**v0.8.24**. La barra lateral ya no tiene una entrada independiente Personajes:
la pestaña vive dentro de Tienda y se muestra siempre a cuentas autenticadas.
Si el mercado está cerrado para una cuenta, la pestaña sigue visible con el
aviso de cierre y las operaciones deshabilitadas.

### Producción: instalado, pero deliberadamente cerrado

- Respaldo íntegro previo de `acore_characters` en
  `/var/lib/forja-market-prod-ece2425/backups/acore_characters_before_character_market_20261228_0512.sql.gz`;
  `mysqldump --single-transaction --routines --triggers --events --hex-blob`,
  gzip íntegro comprobado, código de salida 0, RC 0.
- `014_character_market.sql` aplicada con código 0. Seis tablas nuevas y
  `forja_character_market_execute` creados. No se alteró ninguna tabla
  existente. Estado verificado: `enabled=0`, comisión 0, allowlist 0, órdenes
  0, publicaciones 0, ventas 0.
- Mundo final en ejecución como `178be747-d58c-4e2e-bcb8-a3e88ae4e629`,
  imagen `ab2ea0df…`, sin reinicios. Arrancó en **2 min 31 s**. Log:
  «Mercado de personajes cargado. Solo ejecuta ordenes encoladas; no se
  habilita por si solo» y latidos propios del nuevo trabajador.
- API nueva en ejecución, sin reinicios; `/api/v1/health` responde `ok=true`,
  `version=0.8.2`. La ruta nueva sin sesión responde 401 JSON (existe); puerto
  de juego 3724 abierto.
- El contenedor mundial anterior se conservó detenido como
  `forja-world-before-character-market`. La imagen intermedia del primer build
  quedó como `forja-world-character-market-prelog`.
- Se comprobó que el trabajador reclama y procesa de verdad una orden: se
  insertó un recibo sintético inválido de cancelación, pasó de `pending` a
  `failed/REJECTED`, intento 1, con el mensaje esperado de publicación
  inexistente. No tocó personajes ni FOC; el recibo diagnóstico se eliminó y
  se confirmaron de nuevo cero órdenes y cero publicaciones.

### Aceptación realista entre dos cuentas sintéticas

Ejecutada sobre la API, el trabajador mundial, MySQL y el bundle del launcher
reales de producción, sin usar cuentas ni personajes de jugadores:

1. Se registraron por la API dos cuentas temporales (`cmts073949`, cuenta 7054 y
   `cmtb073949`, cuenta 7055), se autenticaron y se crearon dos personajes
   sintéticos nivel 80 (`9900001 Cmtsell0739` y `9900002 Cmtbuy0739`). Al
   vendedor se le dio un objeto de prueba en inventario (`Thunderfury…`,
   `itemGuid=9910001`, entrada 19019). El comprador recibió 50 FOC de prueba y
   se activó únicamente su allowlist y la del vendedor, con comisión temporal
   del 5 %. El resto de cuentas siguió sin acceso.
2. La publicación real se encoló por API (`create`, comando 2) y el trabajador
   mundial la confirmó: recibo `completed/LISTED`, publicación 1. El vendedor
   dejó de ser dueño y su listado de personajes quedó vacío; su cartera siguió
   en 0 y el objeto continuó en custodia.
3. La compra real (`buy`, comando 3) terminó `completed/SOLD`, intento 1:
   precio 2500 centiFOC, comisión 125, neto 2375. Carteras finales:
   comprador 2500, vendedor 2375, reservados 0. Asientos del libro:
   comprador −2500 y vendedor +2375 referenciando la venta 1. Conservación:
   2500 + 2375 + 125 = 5000.
4. El dueño de los dos personajes pasó a ser la cuenta compradora. La API de
   inventario del comprador mostró el mismo objeto y la del vendedor respondió
   403. La publicación salió del catálogo activo.
5. Desde el bundle real del launcher, autenticado con la sesión sintética del
   comprador, se vio la sección Personajes con 25 FOC disponibles y comisión
   del 5 %. Se vendió el personaje adquirido a 30 FOC mediante el diálogo real
   (aceptación explícita incluida), el trabajador lo confirmó (`create`,
   comando 8) y apareció como publicación propia. Se canceló desde el diálogo
   real: trabajador `completed/CANCELLED` (comando 9), sin mover FOC; el
   personaje volvió al comprador con su inventario. Se guardó captura de la
   publicación real en `cm_live_market.png` del workspace de trabajo.
6. Reintentar la compra ya completada con la misma clave y el mismo cuerpo
   devolvió HTTP 200 con el mismo recibo 3; usar la misma clave con otro precio
   esperado devolvió HTTP 409 y no movió saldo. En total: 1 venta, 4
   publicaciones (1 vendida y 3 canceladas por pruebas repetidas de la UI), 8
   recibos de negocio, todos completados; el
   diagnóstico inválido falló como estaba previsto.

La prueba real descubrió y permitió corregir antes de cerrar:

- privilegios insuficientes del usuario MySQL de la API para las tablas nuevas
  y las lecturas de elegibilidad; se añadieron solo los GRANT descritos al pie
  de la migración;
- `characters.name` es VARBINARY en el esquema fijado: la API ahora lo convierte
  a texto con `CAST(... AS CHAR) AS name`;
- la consulta de idempotencia debía seleccionar y decodificar `request_hash`
  como texto, y la compra debía incluir en el hash el precio esperado del
  cliente (corregido en `e4a6356`, `e916c58`, `7f6ad8f` y `fe80dcf`);
- los mensajes con tildes del PROCEDURE se guardaron como mojibake al aplicar
  originalmente la migración sin charset de conexión. Se reaplicó la definición
  con `--default-character-set=utf8mb4`, se añadió `SET NAMES utf8mb4` a la
  fuente y una cancelación nueva devolvió correctamente
  «Publicación cancelada; el personaje volvió a tu cuenta.».

El API final quedó en una imagen construida desde `fe80dcf` y sondeado en
caliente con la prueba de idempotencia. Al terminar se cerraron las sesiones
de prueba, se desactivó el mercado, se vació la allowlist y se eliminaron de
producción ambos personajes, el objeto, las carteras, ventas, asientos,
publicaciones, recibos y las dos cuentas temporales. La comprobación final
devolvió `enabled=0`, comisión 0 y cero filas en allowlist, comandos, listings,
ventas, eventos, carteras de prueba, personajes de prueba, objetos de prueba y
cuentas de prueba. El mercado vuelve a estar cerrado para todos.

### Apertura general autorizada

El 28 de diciembre, después de la aceptación y a petición expresa del
propietario, se aplicó en producción
`015_character_market_general_access.sql`:

- `enabled=1`, comisión `0` (no se aprobó ninguna tarifa), precio mínimo 1 FOC,
  máximo 10.000.000 FOC, nivel mínimo 10 y máximo 10 personajes por cuenta.
- Todas las cuentas existentes quedaron incluidas en la allowlist. Comprobación
  real: **7023 cuentas activas, 7023 autorizaciones habilitadas, 0 cuentas sin
  autorización, 0 autorizaciones deshabilitadas y 0 huérfanas**.
- Trigger `acore_auth.forja_character_market_allow_new_account`, `AFTER INSERT`
  sobre `acore_auth.account`, comprobado en `information_schema.triggers`:
  toda cuenta nueva recibe autorización automáticamente.
- La activación no creó ni vendió personajes, no movió FOC y no creó recibos.
- La comprobación de salud de la API siguió siendo correcta.

La allowlist permite revocar una cuenta con `enabled=0`; el interruptor maestro
sigue siendo `character_market_runtime_settings.enabled`. Las cancelaciones
deben seguir procesándose con el mercado deshabilitado.

### Limitaciones conocidas tras la apertura

- Ya se recorrió la compraventa, custodia, inventario y cancelación reales con
  dos cuentas sintéticas, API, mundo, MySQL y launcher reales.
- El mercado está abierto a todas las cuentas por decisión expresa del
  propietario, aunque sigue pendiente probar en staging aislado con cliente WoW
  real: inicio de sesión del personaje ya transferido, progreso adicional,
  intento de conexión mientras está en custodia y `SIGKILL` antes/después del
  COMMIT. La prueba SQL y la aceptación realista validan la lógica y la
  integración, pero no sustituyen esas comprobaciones destructivas.
- El personaje sintético de esta prueba se creó como fixture mínimo de base de
  datos, no mediante la creación completa del cliente. Que pueda entrar al
  mundo con todas sus habilidades/estado es precisamente lo que debe validarse
  con el cliente real.
- La comisión está en 0; cambiarla es una decisión económica posterior.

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
