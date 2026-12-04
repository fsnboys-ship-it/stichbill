import { addPosContract } from "./pos/contract.js";
import { addStockContract } from "./stock/contract.js";
import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { addCatalogueContract } from './catalogue/contract.js';
import { addAuthContract } from './auth/contract.js';
import { registerAuthRoutes, type ResetDelivery } from './auth/routes.js';
import { deliverLocalReset } from './auth/reset-delivery.js';
import type { AppConfig } from './config.js';
import { createDatabase, createProductionDatabase, probeDatabase } from './database/connection.js';
import { DATABASE_PROBE, HealthController } from './health.js';
@Module({})
class AppModule {}
export async function createApp(config: AppConfig, options: { probe?: () => Promise<void>; logger?: false; deliverReset?: ResetDelivery; verifyDatabase?: boolean } = {}) {
  const database = config.APP_ENV === 'production' ? createProductionDatabase(config) : createDatabase(config.DATABASE_URL);
  if (options.verifyDatabase) {
    try { await probeDatabase(database); }
    catch (error) { await database.destroy(); throw error; }
  }
  const definition: DynamicModule = { module: AppModule, controllers: [HealthController], providers: [
    { provide: DATABASE_PROBE, useValue: options.probe ?? (() => probeDatabase(database)) },
    { provide: 'DATABASE_LIFECYCLE', useValue: { onApplicationShutdown: () => database.destroy() } },
  ] };
  const app = await NestFactory.create<NestFastifyApplication>(definition, new FastifyAdapter({ bodyLimit: 1048576 }), {
    abortOnError: false,
    logger: options.logger === false ? false : ['error', 'warn', 'log'],
  });
  registerAuthRoutes(app.getHttpAdapter().getInstance(), database, config.APP_ENV === 'production'
    ? { productionOrigin: config.APP_ORIGIN, ...(options.deliverReset ? { deliverReset: options.deliverReset } : {}) }
    : { deliverReset: options.deliverReset ?? deliverLocalReset });
  app.setGlobalPrefix('api/v1');
  const document = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('STICH BILL API').setVersion('0.0.0').setDescription('Local development health and owner authentication API.').build());
  addAuthContract(document);
  addCatalogueContract(document);
  addStockContract(document);
  addPosContract(document);
  if (config.APP_ENV !== 'production') SwaggerModule.setup('api/docs', app, document);
  return { app, document };
}
