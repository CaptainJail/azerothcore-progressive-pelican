# TiendaMonturas

Addon de tienda de monturas para WoW 3.3.5a (build 12340).

## Instalación

1. Descomprime la carpeta `TiendaMonturas` dentro de:
   `World of Warcraft/Interface/AddOns/`
2. Entra al juego y ejecuta `/reload`.
3. Abre el menú Escape y pulsa **Tienda**. También puedes usar `/tienda` o `/shop`.

El addon no necesita parche de cliente. El servidor debe tener el script ALE
`tienda_monturas.lua` y su tabla de datos; vienen incluidos en la imagen del
servidor. En WoW-Imito Android, coloca la carpeta del addon en la ruta de
addons que use el cliente.

## Qué muestra

- Lista de todas las monturas del catálogo WotLK, con buscador y filtro.
- Vista previa 3D de la montura seleccionada.
- Rareza, nivel, jinete, tipo (terrestre/volador), profesión si aplica y precio.
- Candado en las monturas bloqueadas y texto con el requisito para desbloquearlas.
- Estado: disponible, ya aprendida, bloqueada por requisito, bloqueada por
  requisitos base o sincronizando.

El botón **Comprar** solo se activa cuando el servidor confirma que la montura
está disponible. El servidor valida de nuevo el precio, el oro y los requisitos;
el addon nunca puede alterar el precio ni conceder una montura.

## Requisitos de la versión 1.0.0

- **Por personaje:** los logros y Hardcore se comprueban en el personaje actual.
- **Monturas básicas:** solo oro, respetando raza, clase, nivel, jinete y
  profesión cuando corresponda.
- **Monturas especiales:** 21 monturas de bandas/mazmorras requieren un logro
  nativo concreto. El addon explica cuál.
- **Exclusivas de Hardcore:** `Invencible` y `Tigre Espectral Veloz` solo se
  desbloquean al completar el desafío Hardcore (estado finalizado en
  `mod-challenges`). No se pueden comprar sin ese requisito.
- Los precios se muestran en oro del juego y se leen del servidor; el archivo de
  configuración del servidor permite cambiarlos sin recompilar el addon.

## Créditos

El catálogo de monturas y los datos de vista previa derivan de
[Hisha/mod-native-mounts](https://github.com/Hisha/mod-native-mounts), publicado
bajo licencia MIT. Consulta `THIRD_PARTY_NOTICES.txt`.
