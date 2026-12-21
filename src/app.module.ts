import { AuthController } from "./auth/auth.controller";
import { SessionGuard } from "./auth/session";
import { Module } from "@nestjs/common";
import { Catalog } from "./catalog";
import { CatalogController } from "./catalog.controller";
import { DiscogsCatalog } from "./discogs/discogs.catalog";
import { DiscogsClient } from "./discogs/discogs.client";

@Module({
  controllers: [AuthController, CatalogController],
  providers: [
    SessionGuard,
    DiscogsClient,
    { provide: Catalog, useClass: DiscogsCatalog },
  ],
})
export class AppModule {}
