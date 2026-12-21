import { Module } from "@nestjs/common";
import { Catalog } from "./catalog";
import { CatalogController } from "./catalog.controller";
import { DiscogsCatalog } from "./discogs/discogs.catalog";
import { DiscogsClient } from "./discogs/discogs.client";

@Module({
  controllers: [CatalogController],
  providers: [DiscogsClient, { provide: Catalog, useClass: DiscogsCatalog }],
})
export class AppModule {}
