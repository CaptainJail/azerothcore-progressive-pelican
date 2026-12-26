# Fase 0 — Resultados de viabilidad

Fecha: 2026-12-26. Estado: **evidencia recogida y prototipos aislados ejecutados**.
No se instalaron migraciones nuevas, no se habilitaron pujas ni se creó un mercado de personajes en producción.

## 1. Fuentes exactas inspeccionadas

Se usaron las revisiones fijadas por `docker/sources.lock`, no ramas flotantes:

| Fuente | Repositorio | Commit |
|---|---|---|
| Núcleo / worldserver | `mod-playerbots/azerothcore-wotlk` | `020e207d73eb66a1b69abce654df262aba905259` |
| Puente Lua | `azerothcore/mod-ale` | `d7ebd2365554fb6190bffb50b9ce847b094d1eef` |

Las fuentes se consultaron en copias temporales de solo lectura. No se modificó el núcleo ni el contenedor en producción durante esta fase.

## 2. Casa de Subastas: qué permite realmente la arquitectura actual

### 2.1 Hallazgo principal

**ALE no permite pujar, comprar inmediatamente, publicar ni cancelar subastas.** Solo aporta hooks de observación de la Casa de Subastas. La lógica económica nativa está acoplada a una sesión de jugador conectado y a un subastador del mundo.

Evidencia en el código fijado:

- `src/server/game/AuctionHouse/AuctionHouseMgr.h`: `AuctionHouseMgr` y `AuctionHouseObject` mantienen las subastas cargadas en memoria (`_auctionsMap`, `_mAitems`). Expone consulta/gestión interna, no una operación de puja offline.
- `src/server/game/Handlers/AuctionHouseHandler.cpp`:
  - `HandleAuctionPlaceBid` empieza en línea 456. Obtiene el subastador con `GetPlayer()->GetNPCIfCanInteractWith(...)`, trabaja con `Player* player`, comprueba oro con `player->HasEnoughMoney(cost)` y lo descuenta con `player->ModifyMoney(...)`.
  - La puja normal reembolsa al postor anterior mediante `SendAuctionOutbiddedMail(..., trans)` y actualiza la entrada en memoria y la base de datos (`CHAR_UPD_AUCTION_BID`).
  - La compra inmediata envía los correos de liquidación, elimina la subasta de memoria y persiste con `player->SaveInventoryAndGoldToDB(trans)`; cierra con `CharacterDatabase.CommitTransaction(trans)`.
  - `HandleAuctionSellItem` (línea 134) y `HandleAuctionRemoveItem` (línea 635) siguen el mismo patrón ligado a `WorldSession`/ítems en memoria del jugador.
- `.git` de ALE fijado: no hay llamadas a `AuctionHouseObject::GetAuction`, `PlaceBid`, venta o cancelación. Las referencias de subastas están en hooks de eventos (`AUCTION_EVENT_ON_ADD/REMOVE/SUCCESSFUL/EXPIRE`) y en sus estructuras de notificación. No existe un binding Lua para ejecutar la operación nativa.

Consecuencias:

- Escribir `auctionhouse` o correo desde Rust directamente es **NO-GO**: el mapa en memoria del worldserver y los jugadores conectados pueden sobrescribir el cambio, duplicar reembolsos o perder objetos.
- Un script ALE nuevo tampoco puede resolver la puja por sí solo: no tiene acceso a la operación de puja y la lógica nativa está dentro de handlers de sesión.
- ALE sí sirve para invalidar/avisar a la proyección de lectura cuando cambia una subasta y para integrar otras tareas existentes del puente.

### 2.2 Decisión de arquitectura propuesta

**GO condicional a un módulo C++ `mod-forja-market` compilado con el worldserver**, preferentemente acompañado de un parche pequeño al núcleo que extraiga la política de puja/compra a un servicio reutilizable:

1. El handler de red nativo y el trabajador de órdenes del módulo llaman a la misma lógica de dominio.
2. El adaptador online conserva el comportamiento actual del juego.
3. El adaptador del launcher exige que el personaje postor esté **desconectado** y aplica el cargo de oro directamente en la transacción de base de datos, sin un objeto `Player` en memoria.
4. La orden se reclama y se confirma/falla en el hilo del mundo; la API Rust solo encola intenciones idempotentes.

Un módulo independiente que copie las reglas del handler sin compartirlas queda rechazado como opción principal por riesgo de divergencia con el núcleo. Antes de habilitar escrituras debe existir un PoC compilado y probado con cuentas desechables.

### 2.3 Restricción de sesión para la primera versión

La vía offline recomendada exige que el personaje que puja o compra no esté conectado. Los handlers nativos modifican dinero/ítems en la memoria del `Player` y los guardan al final; ejecutar otra vía en paralelo podría perder el cargo o duplicar oro. El launcher debe indicar «cierra el juego para pujar» y el módulo debe comprobar la desconexión en el mismo hilo que atiende el inicio de sesión.

Esto no impide que el vendedor u otros personajes estén conectados. Si el producto exige pujar con el mismo personaje que está dentro del juego, habría que integrar la orden con su sesión viva; no se propone para la primera entrega.

### 2.4 Estadísticas reales de objetos

ALE expone lecturas de un `Item*` cuando ya está en manos de un jugador (entre ellas `GetEnchantmentId`, `GetRandomProperty`, `GetRandomSuffix`, `GetItemLevel`, `GetInventoryType` y el enlace generado). No ofrece una carga genérica de un `item_instance` de la subasta que pertenece a otro personaje desconectado, ni resuelve por sí solo todas las líneas efectivas del tooltip.

El núcleo combina `item_template` con la instancia (`enchantments`, semilla aleatoria, cargas, durabilidad) y, para objetos escalables, con el contexto del personaje. Por tanto:

- el cálculo autoritativo debe vivir también en C++ en el mundo, reutilizando `Item`, `ItemTemplate`, DBC de sufijos/encantamientos y el generador de tooltip del fork;
- la API Rust debe guardar/entregar un DTO versionado de esa instantánea, no reconstruir estadísticas con SQL;
- hay que distinguir estadísticas intrínsecas de las efectivas para un personaje concreto cuando el escalado dependa de nivel/clase;
- esto refuerza la necesidad del módulo C++, incluso para la parte de solo lectura enriquecida.

**Estado:** arquitectura identificada; no se ha compilado todavía el módulo ni medido su esfuerzo de integración con el fork de Playerbot.

## 3. Custodia de personajes: prototipo aislado

La prueba válida se ejecutó en un **staging aislado**, no sobre las tablas reales:

- Se clonaron únicamente las estructuras (`mysqldump --no-data`) de autenticación y personajes en dos esquemas temporales `acore_phase0_*`, con **cero filas importadas**.
- Se inició una instancia privada de la misma imagen API 0.8.1 en `127.0.0.1:18081`, con un archivo de entorno temporal `0600` que solo sustituía los nombres de base de datos. No tenía etiquetas de Traefik ni ruta pública.
- Se comprobó mediante consultas que las cuentas, personajes, operaciones y sesiones iniciales eran cero antes de crear nada.

La prueba usó tres cuentas sintéticas (vendedor, custodia y comprador) y un personaje sintético creado desde cero, sin copiar filas reales. La cuenta de custodia se bloqueó (`locked=1`), perdió sus sesiones y no se usó ninguna cuenta real. Al terminar se eliminaron el contenedor de staging, los esquemas temporales, los permisos concedidos y todos los archivos temporales; el staging no permanece activo.

Pasos probados:

1. El vendedor ve el personaje mediante `GET /api/v1/characters`.
2. Se actualiza `characters.account` con condición por propietario y se ajustan `realmcharacters.numchars` de ambas cuentas dentro de una transacción SQL con bloqueos `FOR UPDATE`.
3. La API deja de mostrar el personaje al vendedor y rechaza consultar su inventario.
4. La cuenta de custodia bloqueada no puede iniciar sesión en la API.
5. Un intento de retirar el personaje usando la condición del vendedor original afecta a cero filas y no altera dueño ni contadores.
6. La devolución al vendedor restaura la visibilidad, el propietario, los contadores y la huella de los campos comprobados (GUID, nombre, oro, nivel, experiencia, clase, raza, género y número de hechizos).

Resultado: **15 comprobaciones superadas**. Al final del recorrido el staging contenía exactamente tres cuentas, un personaje y tres contadores de reino, todos creados por la prueba. El GUID del personaje se conserva. La API y el worldserver reales no se reiniciaron ni se alteraron; el health público siguió respondiendo 0.8.1.

Transparencia sobre el proceso: antes de montar este staging se hizo un primer ensayo exploratorio con cuentas y filas sintéticas sobre los esquemas de producción; se comprobó que no quedaron filas residuales. Ese ensayo no era un aislamiento de staging suficiente, por lo que se sustituyó por la ejecución aislada descrita arriba como evidencia de cierre.

Limitaciones del prototipo, que deberán resolverse antes de producción:

- El staging compartió el servidor MySQL físico de producción, pero usó esquemas separados y vacíos; no fue un servidor independiente. Se verificó que solo las bases temporales contenían los datos sintéticos. No se aplicó ninguna migración ni quedó la cuenta de custodia.
- No se probó un inicio de sesión real del cliente WoW con el personaje dentro de la custodia, ni la caché del mundo tras un relevo de cuenta. Debe hacerse en staging con worldserver real.
- Es una simulación transaccional de las operaciones, no el procedimiento definitivo. La implementación debe incluir idempotencia, auditoría, asientos del mercado y recuperación de fallos.
- Antes de listar un personaje habrá que definir y validar correo/subastas pendientes, hermandad, equipos de arena, nombre, incapacidades y demás estados. La transferencia de identidad entre cuentas de AzerothCore tiene efectos que un simple `UPDATE` no cubre para todos esos casos.
- La cuenta de custodia debe ser un identificador de sistema dedicado, documentado y protegido. Bloquear el acceso a la API no equivale por sí solo a una política completa de seguridad de esa cuenta.

## 4. Iconos y modelos: prueba con cliente real

Ya existe en el repositorio un proveedor local de iconos (`launcher/src-tauri/resources/viewer/icons.mjs`): lee `ItemDisplayInfo.dbc` desde el cliente, toma el nombre de icono, extrae el BLP del MPQ, lo decodifica a RGBA y lo sirve como PNG en el servidor local del visor. Esto debe reutilizarse; no hace falta que el servidor transfiera assets de Blizzard.

Se validó la tabla real `ItemDisplayInfo.dbc` del servidor fijado (`WDBC`, 57.986 registros, 25 campos, registro de 100 bytes) contra muestras del `item_template` de producción y el proveedor local con el cliente instalado:

| Objeto de prueba | Entry | Display ID | Icono real resuelto | Resultado del PNG local | Modelo detectado |
|---|---:|---:|---|---|---|
| Hearthstone | 6948 | 6418 | `INV_Misc_Rune_01` | RGBA 64×64, alfa 0–255 | No |
| Thunderfury | 19019 | 30606 | `INV_Sword_39` | RGBA 64×64, alfa 0–255 | `Sword_2H_Ashbringer02.mdx`; textura `Sword_2H_Ashbringer_A_01Blue` presente en caché extraída |
| Frostweave Cloth | 33470 | 46711 | `INV_Fabric_Soulcloth` | RGBA 64×64, alfa 0–255 | No |
| Ogre Pinata | 46780 | 60006 | `inv_misc_ogrepinata` | RGBA 64×64, alfa 0–255 | No |
| Regalia of the Grand Conqueror | 47557 | 47557 | `INV_Robe_02` | **No encontrado en el cliente/MPQ** | No |
| Vile Fumigator's Mask | 50741 | 64043 | `spell_shadow_plaguecloud` | RGBA 64×64, alfa 0–255 | Base `helm_mask_plague`; variantes M2/skin extraídas en caché |
| Timeless Beads of Eternos | 36943 | 35359 | No registrado en la salida | RGBA 64×64, alfa 0–255 | No comprobado individualmente |
| Emblem of Frost | 49426 | 49426 | No registrado en la salida | RGBA 64×64, **totalmente opaco** | No comprobado individualmente |
| Corroded Skeleton Key | 50356 | 64264 | No registrado en la salida | RGBA 64×64, alfa 0–255 | No comprobado individualmente |
| Shadowmourne | 49623 | 65153 | No registrado en la salida | RGBA 64×64, alfa 0–255 | No comprobado individualmente |

Resultados:

- 9 de 10 display IDs válidos produjeron PNG RGBA de 64×64; el caso `INV_Robe_02` devolvió «no encontrado» y un display inexistente también falló limpiamente. **El fallback visual es obligatorio**, no todos los iconos se pueden obtener del cliente.
- RGBA no garantiza fondo transparente: algunos traen alfa solo en las esquinas redondeadas y Emblem of Frost resultó completamente opaco. Para recortes transparentes reales habría que renderizar el modelo o generar una máscara, con más complejidad y validación visual.
- Los archivos de modelo extraídos existen para los casos con modelo; esto valida disponibilidad de assets, **no** que cualquier `ItemTemplate` se muestre ya correctamente en el componente React. Extender y probar el render por `itemEntry` arbitrario pertenece a la Fase 1.
- El render se hace localmente; la API solo debe devolver `displayId`, `itemEntry` y metadatos/valoraciones. No hay que empaquetar ni exponer MPQ.

## 5. Decisiones y preguntas de producto

Decisiones técnicas propuestas para aprobar:

| Tema | Propuesta |
|---|---|
| Ejecutor de pujas | Módulo C++ en el mundo compartiendo política con el núcleo; nunca SQL directo desde Rust. |
| Personaje que puja | Desconectado en la primera versión; rechazo explícito si está conectado. |
| Estadísticas | Instantánea autoritativa del mundo; intrínsecas y, si aplica, efectivas para un personaje indicado. |
| Visuales | Proveedor local de iconos existente + render local; fallback obligatorio y sin prometer transparencia total. |
| Custodia | Cuenta de sistema bloqueada, GUID intacto, contadores de reino ajustados y auditoría. |

Preguntas que condicionan las fases siguientes:

1. ¿Se aprueba mantener un fork/parche del núcleo y compilar `mod-forja-market`? Sin ello se puede hacer catálogo/visuales/stats de solo lectura, pero **no pujar desde el launcher**.
2. ¿Se acepta que el personaje deba estar cerrado en el juego para pujar/comprar desde el launcher en la primera versión?
3. ¿La casa de subasta tendrá solo pujar y compra inmediata, o también publicar/cancelar objetos propios desde el launcher?
4. Para personajes: ¿FOC únicamente al inicio? ¿Qué comisión, duración, retención de pago y política de cancelación/disputas se quieren?

Las dos primeras son bloqueantes para cualquier escritura de subastas; las demás pueden cerrarse durante las fases de lectura.

## 6. Veredicto de salida

- **Fase 1 (objetos, estadísticas, visuales, lectura): GO.** Puede avanzar en paralelo al diseño del módulo, pero las estadísticas «reales» dependen de que el mundo exponga el cálculo del núcleo.
- **Fase 2 (catálogo de subastas de solo lectura): GO.** Continúa sobre el endpoint actual; los visuales no necesitan escrituras.
- **Fase 3 (pujas): GO condicionado al PoC C++ del módulo/parche y a aprobación de la restricción de personaje desconectado.** Un desarrollo solo con Rust/ALE queda descartado.
- **Mercado de personajes:** la prueba demuestra que la custodia básica es viable a nivel DB/API; todavía no es una transferencia de personaje completa ni puede habilitarse. Debe validarse en staging con worldserver antes de Fase 4.
