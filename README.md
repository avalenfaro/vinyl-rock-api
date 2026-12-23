# Vinyl Rock API

Servicio NestJS con repositorio, pruebas y despliegue independientes. El contrato de los datos se describe en `src/contracts.ts`.

## Versión 1.5.1 · Mi vinilo

El listado conserva los valores de `notes` por `instanceId`. El frontend pide las definiciones de la cuenta al consultar el detalle. La API identifica los nombres estándar Media Condition, Sleeve Condition y Notes, además de sus equivalentes habituales en español. Ignora definiciones ambiguas y tipos incompatibles. Las opciones de conservación y la visibilidad proceden de Discogs.

Para editar se necesita el mismo OAuth que en 1.5.0, con la cookie de sesión, un origen autorizado y `X-Vinyl-Session`. El cuerpo JSON acepta de uno a tres cambios, con un máximo de 128 KiB. Ejemplo para el campo de notas de una cuenta concreta con ID de campo 9.

```json
{"changes":[{"kind":"notes","id":9,"public":false,"previous":"Antes","value":"Comprado en Santiago"}]}
```

Antes de escribir, NestJS vuelve a consultar las definiciones y busca la copia en `/users/{username}/collection/releases/{release_id}`. Resuelve su carpeta actual sin aceptar usuario ni carpeta en el cuerpo. Valida todos los valores antes del primer POST. Si el dato o su visibilidad cambiaron, responde 409. Esta comprobación previa no bloquea las ediciones simultáneas en Discogs.

Se envía un POST firmado con JSON `{"value":"..."}` por campo pendiente. Se admite el 204 sin contenido. La respuesta de Vinyl Rock indica los identificadores confirmados en `saved`, también ante un error parcial. En un reintento omite las escrituras que ya tienen el valor deseado. No se registran cuerpos de notas ni se guardan copias en AWS. Evita capturar cuerpos de solicitud y respuesta en los registros de API Gateway.

Despliega la API antes del frontend 1.5.1. Sirven las variables y la ruta ANY de 1.5.0.

## Versión 1.5.0 · Colecciones privadas

Cada visitante debe autorizar la aplicación en Discogs mediante OAuth 1.0a. NestJS verifica el token temporal al regresar, lo intercambia por las credenciales del usuario y obtiene la cuenta de `/oauth/identity`. Solo esa identidad determina la carpeta consultada. El servicio firma las operaciones de Discogs con las credenciales de esa sesión. Al migrar, retira el acceso a la API pública anterior.

Las cookies HttpOnly y SameSite=Lax contienen datos cifrados y autenticados con JWE A256GCM. En Lambda y producción usan Secure y el prefijo `__Host-`. El intercambio OAuth vence a los 10 minutos. Cada sesión vence 30 días después de iniciarla, sin renovación automática por actividad. No hay base de datos ni almacenamiento de sesiones en AWS. Cerrar sesión elimina las cookies del navegador. Una copia de la cookie sigue siendo válida hasta su vencimiento. La autorización de Vinyl Rock se puede revocar en Discogs. Rotar `SESSION_SECRET` invalida todas las sesiones.

## Versión 1.4.4

El listado de colección incluye dos campos opcionales en cada ejemplar. `masterId` identifica la publicación agrupada en Discogs y `vinylCount` suma las cantidades de los formatos Vinyl, incluso cuando un paquete también contiene otros soportes. Se omiten los valores desconocidos. Los datos provienen de la misma página de colección, sin consultar fichas ni másteres adicionales.

## Desarrollo local

Utiliza Node.js 24 y npm. Si usas nvm, ejecuta `nvm use` desde la raíz. Para la primera instalación ejecuta

```sh
npm ci
cp .env.example .env.local
```

Configura las siguientes variables de entorno en `.env.local`, que se excluye de Git y del ZIP.

| Variable | Uso |
| --- | --- |
| `DISCOGS_CONSUMER_KEY` | Clave de aplicación de Discogs |
| `DISCOGS_CONSUMER_SECRET` | Secreto de aplicación de Discogs |
| `SESSION_SECRET` | 32 bytes aleatorios en base64url sin relleno, compartidos por las instancias de un mismo entorno |
| `FRONTEND_ORIGINS` | Orígenes de la web separados por comas, con protocolo y puerto cuando corresponda, sin rutas ni barra final |
| `HOST` y `PORT` | Solo para el servidor local, por defecto `127.0.0.1` y `3001` |

Genera un secreto distinto por entorno y guárdalo solo en la configuración privada del servicio.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Inicia el servidor con `npm run dev` o ejecuta `npm run build` y luego `npm start`. Configura `API_URL=http://127.0.0.1:3001` en Next.js. El navegador usa el dominio de la web tanto para iniciar sesión como para consultar datos. NestJS envía a Discogs el retorno `https://vinyl.example.com/api/v1/auth/discogs/callback` con el origen exacto autorizado que inició el flujo. Si la aplicación en Discogs especifica una URL de retorno, usa esa ruta en tu dominio web. Solo en desarrollo local se admite HTTP sobre localhost o 127.0.0.1.

## Contrato HTTP

Los POST exigen un encabezado `Origin` permitido. Para el catálogo y el cierre envía la cookie de sesión y el encabezado `X-Vinyl-Session` con el valor de `scope` obtenido de `/auth/me`. Esto evita mezclar pestañas con cuentas distintas. No registres cookies, verificadores ni parámetros del retorno OAuth.

| Solicitud bajo `/api/v1` | Resultado |
| --- | --- |
| POST `/auth/discogs` | Inicia el flujo y redirige a Discogs |
| GET `/auth/discogs/callback` | Comprueba el retorno y vuelve al dominio web |
| GET `/auth/me` | Identidad, identificador de sesión y vencimiento en milisegundos, o 401 |
| POST `/auth/logout` | Elimina ambas cookies y responde 204 |
| GET `/collections/me?page=1` | Vinilos de la carpeta 0 de la sesión, paginados |
| GET `/collections/me/fields` | Identificadores, tipos, visibilidad y opciones de los campos reconocidos |
| POST `/collections/me/releases/{release}/instances/{instance}/fields` | Cambios del ejemplar autenticado y lista de campos confirmados |
| GET `/editions/5566437` | Ficha de edición del catálogo de Discogs |
| GET `/masters/29457` | Año original, o `null` si se desconoce |

Ante un 429 se devuelve `Retry-After` y se pausa la sesión afectada en esa instancia. La pausa no se comparte entre instancias de Lambda.

## Pruebas y paquete para Lambda

```sh
npm run typecheck
npm test
npm run package:lambda
```

Las pruebas simulan Discogs. El último comando requiere `zip`, compila en una carpeta temporal e incluye solo el código compilado, el manifiesto y las dependencias de producción en `vinyl-rock-api.zip`. El paquete se genera localmente sin publicar recursos.

1. Crea o actualiza la función con el [ZIP de Node.js](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html), [runtime Node.js 24](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) y handler `lambda.handler`. Configura un tiempo de espera de 25 segundos para cubrir los 20 segundos de consulta a Discogs.
2. Define `SESSION_SECRET` y las dos variables de Discogs en el entorno de Lambda y configura `FRONTEND_ORIGINS` con el origen real de la web, por ejemplo `https://vinyl.example.com`.
3. Conecta [API Gateway HTTP API con payload 2.0](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html). Utiliza la etapa `$default` y la ruta `ANY /api/v1/{proxy+}`. NestJS gestiona CORS, incluidos los errores y la exposición de `Retry-After`. Deja desactivada la configuración CORS de API Gateway para conservar estas cabeceras.
4. Conserva `Origin`, `Cookie`, `Set-Cookie`, `Location` y `X-Vinyl-Session` en las solicitudes y respuestas que correspondan. Desactiva el caché de estas rutas. Configura `API_URL` con la URL base HTTPS en el alojamiento de la web, sin el sufijo `/api/v1`, y vuelve a compilar el frontend.

This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.
