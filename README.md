# Vinyl Rock API

Servicio NestJS para el catálogo público de vinilos. Tiene su propio repositorio, instalación, pruebas y paquete de despliegue. El contrato HTTP se describe en `src/contracts.ts`. El controlador delega en `Catalog`, implementado por `DiscogsCatalog`. La autenticación de aplicación y el acceso a Discogs se concentran en `DiscogsClient`.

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
| `FRONTEND_ORIGINS` | Orígenes de la web separados por comas, con protocolo y puerto cuando corresponda, sin rutas ni barra final |
| `HOST` y `PORT` | Solo para el servidor local, por defecto `127.0.0.1` y `3001` |

Inicia el servidor con `npm run dev` o ejecuta `npm run build` y luego `npm start`. El frontend puede utilizar `NEXT_PUBLIC_API_URL=http://127.0.0.1:3001`.

## Contrato HTTP

| GET | Resultado |
| --- | --- |
| `/api/v1/collections/elganidiscog00?page=1` | Vinilos de la carpeta pública 0, con paginación. Los totales de Discogs pueden incluir otros formatos. |
| `/api/v1/editions/5566437` | Edición con pistas, duración si está completa, imágenes, créditos, matrices y otros identificadores |
| `/api/v1/masters/29457` | Año original, o `null` si se desconoce |

Ante un 429 se devuelve `Retry-After` y se pausa el acceso a Discogs en esa instancia. La pausa no se comparte entre instancias de Lambda. Una configuración incompleta produce un 503 con código `configuration`. CORS controla qué orígenes pueden leer las respuestas desde el navegador. El catálogo es público y conviene configurar límites de solicitudes en API Gateway.

## Pruebas y paquete para Lambda

```sh
npm run typecheck
npm test
npm run package:lambda
```

Las pruebas simulan Discogs. El último comando requiere `zip`, compila en una carpeta temporal e incluye solo el código compilado, el manifiesto y las dependencias de producción en `vinyl-rock-api.zip`. El paquete se genera localmente sin publicar recursos.

1. Crea o actualiza la función con el [ZIP de Node.js](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-package.html), [runtime Node.js 24](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html) y handler `lambda.handler`. Configura un tiempo de espera de 25 segundos para cubrir los 20 segundos de consulta a Discogs.
2. Define las dos variables de Discogs en el entorno de Lambda y configura `FRONTEND_ORIGINS` con el origen real de la web, por ejemplo `https://vinyl.example.com`.
3. Conecta [API Gateway HTTP API con payload 2.0](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html). Utiliza la etapa `$default` y la ruta `ANY /api/v1/{proxy+}`. NestJS gestiona CORS, incluidos los errores y la exposición de `Retry-After`. Deja desactivada la configuración CORS de API Gateway para conservar estas cabeceras.
4. Verifica los tres recursos. Configura la URL base HTTPS en el alojamiento de la web, sin el sufijo `/api/v1`, y vuelve a compilar el frontend.

This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.
