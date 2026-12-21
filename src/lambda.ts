import serverlessExpress from "@codegenie/serverless-express";
import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
  APIGatewayProxyHandlerV2,
} from "aws-lambda";
import { createApi } from "./bootstrap";

async function initialize() {
  const app = await createApi();
  return serverlessExpress<APIGatewayProxyEventV2, APIGatewayProxyResultV2>({
    app: app.getHttpAdapter().getInstance(),
    respondWithErrors: false,
  });
}

// Concurrent invocations can share initialization, but a failed start must be retried.
let server: ReturnType<typeof initialize> | undefined;
export async function handler(...args: Parameters<APIGatewayProxyHandlerV2>) {
  server ??= initialize().catch((error) => {
    server = undefined;
    throw error;
  });
  const proxy = await server;
  return proxy(...args);
}
