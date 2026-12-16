# Mitsubishi Comfort (Kumo)

Controle desde Gladys sus bombas de calor y aires acondicionados **Mitsubishi
Electric** equipados con un **adaptador wifi Kumo** (PAC-USWHS002-WF y
similares, configurados en la aplicación **Mitsubishi Comfort**, antes **Kumo
Cloud**, vendidos sobre todo en Norteamérica), en su red local: encendido y
apagado, modo, temperatura objetivo, velocidad del ventilador, dirección de la
lama, temperatura ambiente y humedad. Incluye un widget para el panel, dos
disparadores y dos acciones de escena.

Gladys habla directamente con cada unidad interior, a través de la API local
de su adaptador. Cada unidad tiene su propia clave: la integración puede
obtener las claves una vez de la nube Kumo con su cuenta Mitsubishi Comfort, o
usted puede introducirlas. Después, todo se queda en su red.

> **Desarrollada sin el hardware: se agradecen sus comentarios.** Esta
> integración se ha construido a partir del protocolo tal como lo implementa la
> biblioteca libre pykumo, y se ha probado con adaptadores y una nube Kumo
> simulados, no con una bomba de calor real. Si algo no funciona como se
> describe, indíquelo en el [foro de Gladys](https://community.gladysassistant.com)
> o en las [issues](https://github.com/guim31/gladys-mitsubishi-comfort/issues).
> Esta integración no está afiliada a Mitsubishi Electric.

¿No es la integración adecuada? Las unidades de Mitsubishi **Heavy
Industries** con módulo WF-RAC usan otro protocolo (integración
`gladys-mitsubishi-wfrac`), y las unidades europeas con adaptador **MELCloud**
pasan por la nube MELCloud.

## Qué necesita

- Gladys Assistant 5.1.0 o posterior.
- Unidades interiores con un adaptador wifi Kumo, ya conectadas a su wifi con
  la aplicación Mitsubishi Comfort, en la misma red que Gladys.
- La dirección IP de cada adaptador (en la lista de dispositivos conectados de
  su router). Asigne a cada uno una dirección fija (reserva DHCP): la nube no
  conoce las direcciones locales, y la integración solo busca donde usted le
  indica.
- Su **cuenta Mitsubishi Comfort** (correo y contraseña), que solo sirve para
  obtener las claves de las unidades, o las propias claves.

## Instalación

1. Instale la integración desde el catálogo de Gladys.
2. En su pestaña **Configuración**, introduzca las **Direcciones IP de los
   adaptadores Kumo**, separadas por comas.
3. Introduzca su **cuenta Mitsubishi Comfort** (correo y contraseña). En el
   primer arranque, la integración se conecta a la nube Kumo, obtiene la clave
   de cada unidad de la cuenta, las guarda en `/data` y prueba cada dirección
   con ellas. Solo vuelve a consultar la nube si usted inicia **Buscar
   unidades interiores**, o si una unidad rechaza su clave (como máximo cada
   6 horas).
4. Sin cuenta, rellene **Claves de las unidades (en lugar de la cuenta)** con
   una entrada por unidad: `IP,contraseña,cryptoSerial`, la contraseña en
   base64 y el número crypto en hexadecimal del archivo `kumo_cfg.json` de
   pykumo o hass-kumo. Separe las entradas con punto y coma.
5. Elija el **Intervalo de actualización** (30 segundos por defecto) y el
   **Idioma de los nombres de dispositivos**, y guarde.
6. Abra la pestaña **Descubrimiento** y añada las unidades interiores que
   desee.

**Buscar unidades interiores** obtiene de nuevo las claves (si hay una
cuenta), prueba cada dirección e indica, en verde, las unidades que responden
o, en rojo, por qué ninguna responde: una dirección que no contesta, un
adaptador que rechaza todas las claves, una cuenta rechazada por la nube.

Si la nube Kumo vuelve a cambiar y las claves ya no se pueden obtener, la
integración lo indica; las unidades ya encontradas siguen funcionando, y las
claves introducidas a mano funcionan siempre.

## Los dispositivos en Gladys

Un dispositivo por unidad interior, con el nombre de la unidad (su nombre en
la aplicación), por ejemplo «Mitsubishi Living Room»:

| Función                  | Qué hace                                                                  |
| ------------------------ | ------------------------------------------------------------------------- |
| Aire acondicionado       | Encendido y apagado                                                       |
| Modo                     | Auto, Frío, Calor, Deshumidificación, Ventilación — los de la unidad      |
| Temperatura objetivo     | La del modo actual, dentro de los límites de la unidad (°C)               |
| Temperatura ambiente     | La temperatura medida por la unidad                                       |
| Humedad                  | Solo con un sensor inalámbrico Kumo o un termostato MHK2                  |
| Velocidad del ventilador | De Baja a Alta, y Auto si la unidad lo tiene                              |
| Dirección de la lama     | Auto, Oscilación (si está disponible) y cinco posiciones, de arriba abajo |

Cómo se corresponde con la unidad:

- Una unidad Kumo no tiene un interruptor aparte: «apagado» es uno de sus
  modos. Encender el dispositivo recupera el último modo. Un **modo elegido
  con la unidad apagada se recuerda** para el siguiente encendido: no la
  arranca.
- La unidad guarda una temperatura para calor y otra para frío. La
  **Temperatura objetivo** es la del modo actual (frío y deshumidificación usan
  la de frío). En **Auto**, muestra el punto medio de las dos, y cambiarla
  desplaza ambas manteniendo su diferencia.
- Las temperaturas se redondean a 0,5 °C y se mantienen dentro de los límites
  de la unidad.

Las unidades se leen cada 30 segundos (configurable): los cambios hechos con el
mando, un termostato o la aplicación Comfort aparecen en Gladys en ese plazo.
Una unidad que deja de responder aparece como inaccesible, y vuelve por sí
sola.

## Widget del panel

**Bombas de calor Mitsubishi** muestra todas las unidades interiores añadidas a
Gladys en una tarjeta, con lo que hace cada una (modo, temperatura objetivo,
temperatura ambiente, un filtro por limpiar o «No responde»), y un botón
**Apagar todos**. El botón se puede ocultar en los ajustes del widget.

## Escenas

### Disparadores

**Unidad interior cambiada fuera de Gladys** se activa cuando alguien enciende
o apaga una unidad, o cambia su modo o su temperatura, con el mando, un
termostato o la aplicación Comfort. Las órdenes de Gladys nunca lo activan.
Filtros: la unidad interior y el **Cambio** (**Encendida**, **Apagada**, **Modo
o temperatura cambiados**). Variables: `change`, `power` (`on`, `off`), `mode`
(`auto`, `cool`, `heat`, `dry`, `fan`), `target_temperature`,
`indoor_temperature`.

**Filtro por limpiar** se activa una vez cuando una unidad empieza a indicar
que su filtro debe limpiarse (no al arrancar la integración si el aviso ya
estaba).

### Acciones

**Arrancar con ajustes** arranca una unidad en un modo y, si lo desea, con una
temperatura (10 a 31 °C) y una velocidad del ventilador, en una sola petición.
Salida: la temperatura ambiente.

**Apagar todas las unidades interiores** apaga todas las unidades añadidas a
Gladys que estén encendidas, incluidas las añadidas después de crear la
escena. Salida: cuántas se han apagado. Una unidad inaccesible se omite. Falla (en rojo) mientras no haya
ninguna unidad en Gladys.

### Ideas de escenas

- Al salir de casa: **Apagar todas las unidades interiores**.
- Al volver un día caluroso: **Arrancar con ajustes**, Frío a 24 °C.
- **Filtro por limpiar**: enviarse un mensaje.
- **Unidad interior cambiada fuera de Gladys** con **Encendida** mientras una
  ventana está abierta: enviar un recordatorio.

## Solución de problemas

- **«Sin respuesta de …»**: compruebe la dirección, que la unidad está
  alimentada y que el adaptador está en el wifi (su piloto, la aplicación
  Comfort).
- **«Ninguna clave válida para …»**: el adaptador responde pero rechaza todas
  las claves. Introduzca su cuenta (o compruébela) e inicie **Buscar unidades
  interiores**; con claves introducidas a mano, revise la entrada de esa
  dirección.
- **El adaptador se ha quedado sin memoria** (`serializer_error`,
  `__no_memory`): los adaptadores Kumo son modestos y algunos se bloquean.
  Desconecte y vuelva a conectar la unidad interior (en el disyuntor). Evite un
  intervalo de actualización inferior a 30 segundos y otras herramientas que
  consulten los mismos adaptadores.
- **La cuenta es rechazada**: compruebe el correo y la contraseña en la
  aplicación Mitsubishi Comfort.
- Para más detalles, ponga `LOG_LEVEL=debug` en el contenedor; las claves y
  contraseñas nunca se escriben en los registros.

## Limitaciones

- Desarrollada sin el hardware: el comportamiento de los adaptadores reales
  (respuestas, retrasos, errores) puede diferir del de los simulados.
- La obtención de las claves sigue la API de la nube Kumo que usa pykumo;
  Mitsubishi puede cambiarla en cualquier momento. El control en sí es local y
  no depende de ella.
- Sin descubrimiento automático: los adaptadores se indican por su dirección
  IP.
- No compatible: Kumo Station, programaciones, fuente de temperatura externa,
  retención MHK2, lama en un segundo eje.
- Solo lectura periódica: un cambio hecho en otro lugar aparece en la
  siguiente lectura.
- Fahrenheit: el adaptador trabaja en Celsius; Gladys convierte para mostrar.

Créditos: protocolo según [pykumo](https://github.com/dlarrick/pykumo) y
[hass-kumo](https://github.com/dlarrick/hass-kumo) de Doug Larrick y sus
colaboradores (MIT). Mitsubishi Electric, Kumo y Mitsubishi Comfort son marcas
de sus propietarios.
