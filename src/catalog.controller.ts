import {
  BadRequestException,
  Catch,
  Controller,
  Get,
  Inject,
  Param,
  Req,
  UseFilters,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Catalog, CatalogError } from "./catalog";

export type ApiRequest = IncomingMessage & { catalogSignal: AbortSignal };

@Catch(CatalogError)
class CatalogErrorFilter implements ExceptionFilter {
  catch(error: CatalogError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<ServerResponse>();
    if (response.destroyed) return;
    response.statusCode = error.status;
    response.setHeader("Content-Type", "application/json");
    if (error.retryAfter) response.setHeader("Retry-After", error.retryAfter);
    response.end(JSON.stringify({ code: error.code }));
  }
}

function idOf(id: string, request: ApiRequest) {
  if (!/^[1-9]\d{0,14}$/.test(id) || request.url?.includes("?"))
    throw new BadRequestException();
  return Number(id);
}

@Controller()
@UseFilters(CatalogErrorFilter)
export class CatalogController {
  constructor(@Inject(Catalog) private readonly catalog: Catalog) {}

  @Get("collections/:user")
  collection(@Param("user") user: string, @Req() request: ApiRequest) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(user) || /^\.+$/.test(user))
      throw new BadRequestException();
    const { searchParams } = new URL(request.url ?? "/", "http://localhost");
    const page = searchParams.get("page") ?? "1";
    if (
      searchParams.size > 1 ||
      (searchParams.size === 1 && !searchParams.has("page")) ||
      !/^[1-9]\d{0,8}$/.test(page)
    )
      throw new BadRequestException();
    return this.catalog.collection(user, Number(page), request.catalogSignal);
  }

  @Get("editions/:id")
  edition(@Param("id") id: string, @Req() request: ApiRequest) {
    return this.catalog.edition(idOf(id, request), request.catalogSignal);
  }

  @Get("masters/:id")
  master(@Param("id") id: string, @Req() request: ApiRequest) {
    return this.catalog.master(idOf(id, request), request.catalogSignal);
  }
}
