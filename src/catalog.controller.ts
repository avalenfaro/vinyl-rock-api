import { origins, SessionGuard, type AuthRequest } from "./auth/session";
import {
  BadRequestException,
  Catch,
  Controller,
  Get,
  Post,
  ForbiddenException,
  HttpCode,
  Inject,
  Param,
  Req,
  UseFilters,
  UseGuards,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { ServerResponse } from "node:http";
import { parseChanges } from "./collection-fields";
import { Catalog, CatalogError } from "./catalog";

@Catch(CatalogError)
class CatalogErrorFilter implements ExceptionFilter {
  catch(error: CatalogError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<ServerResponse>();
    if (response.destroyed) return;
    response.statusCode = error.status;
    response.setHeader("Content-Type", "application/json");
    if (error.retryAfter) response.setHeader("Retry-After", error.retryAfter);
    response.end(JSON.stringify({ code: error.code, saved: error.saved }));
  }
}

function idOf(id: string, request: AuthRequest) {
  if (!/^[1-9]\d{0,14}$/.test(id) || request.url?.includes("?"))
    throw new BadRequestException();
  return Number(id);
}

@Controller()
@UseFilters(CatalogErrorFilter)
@UseGuards(SessionGuard)
export class CatalogController {
  constructor(@Inject(Catalog) private readonly catalog: Catalog) {}

  @Get("collections/me")
  collection(@Req() request: AuthRequest) {
    const { searchParams } = new URL(request.url ?? "/", "http://localhost");
    const page = searchParams.get("page") ?? "1";
    if (
      searchParams.size > 1 ||
      (searchParams.size === 1 && !searchParams.has("page")) ||
      !/^[1-9]\d{0,8}$/.test(page)
    )
      throw new BadRequestException();
    return this.catalog.collection(
      request.account,
      Number(page),
      request.catalogSignal,
    );
  }

  @Get("collections/me/fields")
  fields(@Req() request: AuthRequest) {
    if (request.url.includes("?")) throw new BadRequestException();
    return this.catalog.fields(request.account, request.catalogSignal);
  }

  @Post("collections/me/releases/:release/instances/:instance/fields")
  @HttpCode(200)
  edit(
    @Param("release") release: string,
    @Param("instance") instance: string,
    @Req() req: AuthRequest,
  ) {
    if (!req.headers.origin || !origins().includes(req.headers.origin))
      throw new ForbiddenException();
    return this.catalog.edit(
      req.account,
      idOf(release, req),
      idOf(instance, req),
      parseChanges(req.body),
      AbortSignal.any([req.catalogSignal, AbortSignal.timeout(22000)]),
    );
  }

  @Get("editions/:id")
  edition(@Param("id") id: string, @Req() request: AuthRequest) {
    return this.catalog.edition(
      request.account,
      idOf(id, request),
      request.catalogSignal,
    );
  }

  @Get("masters/:id")
  master(@Param("id") id: string, @Req() request: AuthRequest) {
    return this.catalog.master(
      request.account,
      idOf(id, request),
      request.catalogSignal,
    );
  }
}
