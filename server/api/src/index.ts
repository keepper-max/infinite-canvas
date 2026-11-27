import { AutoCutService } from "./autocut/service.js";
import { createAutoCutQueue } from "./autocut/queue.js";
import { readAutoCutModelConfig } from "./autocut/model.js";
import {NativeAgentPolicyService} from './native-agent/policy.js';
import { PaidAgentModel } from "./native-agent/paid-model.js";
import { KnowledgeService } from './knowledge-service.js';
import { NativeAgentService } from './native-agent/service.js';
import { CompatibleAgentModel } from './native-agent/model.js';
import { createNativeAgentQueue } from './native-agent/queue.js';
import { KnowledgeImportService } from './knowledge-import-service.js';
import { createImportQueue } from './knowledge-import-queue.js';
import { serve } from "@hono/node-server";
import { Redis } from "ioredis";

import { createApp } from "./app.js";
import { PostgresAssetService } from "./asset-service.js";
import { readConfig } from "./config.js";
import { createDatabase } from "./db/client.js";
import { applyMigrations } from "./db/migrate.js";
import { PostgresPlatformRepository } from "./repository.js";
import { S3ObjectStorage } from "./object-storage.js";
import { JobService } from "./job-service.js";
import { ModelGateway } from "./model-gateway.js";
import { createQueue } from "./queue.js";
import { CompositionService } from "./composition-service.js";
import { ChannelAttributionService } from "./channel-attribution-service.js";
import { createCompositionQueue } from "./queue.js";
import { OperationsService } from "./operations-service.js";
import { TextWorkbenchService } from "./text-workbench-service.js";
import {
  Token360VirtualPortraitClient,
  VirtualPortraitService,
} from "./virtual-portrait-service.js";
import { BillingService } from "./billing-service.js";
import { CreditService } from "./credit-service.js";
import { PaymentService } from "./payment-service.js";
import { StorageQuotaService } from "./storage-quota-service.js";
import { EmailVerificationService } from "./email-verification-service.js";
import { SmsVerificationService } from "./sms-verification-service.js";
import { VerificationCodeStore } from "./verification-code-store.js";
import { AuthRateLimiter } from "./auth-rate-limit.js";
import { WebsiteInquiryService } from "./website-inquiry-service.js";

const config = readConfig();
const { db, pool } = createDatabase(config.databaseUrl);

await applyMigrations(pool);
const objectStorage = new S3ObjectStorage(config.objectStorage);
await objectStorage.ensureReady();
const modelGateway = new ModelGateway(pool, {
  runningHubGlobalAvailable: Boolean(config.runningHubGlobal.apiKey),
});
await modelGateway
  .refreshCatalog(config.provider.catalogUrl)
  .catch((error) =>
    console.warn(
      "[platform-api] model catalog refresh skipped:",
      error instanceof Error ? error.message : "unknown error",
    ),
  );
await modelGateway
  .refreshRunningHubCatalog(config.runningHub.catalogUrl)
  .catch((error) =>
    console.warn(
      "[platform-api] RunningHub catalog refresh skipped:",
      error instanceof Error ? error.message : "unknown error",
    ),
  );
await modelGateway.refreshRunningHubGlobalCatalog();
await modelGateway
  .refreshRunningHubGlobalTextCatalog(config.runningHubGlobal.catalogUrl)
  .catch((error) =>
    console.warn(
      "[platform-api] RunningHub global LLM catalog refresh skipped:",
      error instanceof Error ? error.message : "unknown error",
    ),
  );
await modelGateway.refreshVolcengineArkCatalog();
await modelGateway.refreshWangsuCatalog();
await modelGateway.refreshTiangangCatalog();
if (config.pinhaozhan?.apiKey) await modelGateway.refreshPinhaozhanCatalog();
const jobQueue = createQueue(config.jobs);
const creditService = new CreditService(
  pool,
  config.operations.adminEmails,
  jobQueue.publish,
);
const storageQuota = new StorageQuotaService(
  pool,
  config.assetStorageQuotaBytes,
  config.operations.adminEmails,
);
const billingService = new BillingService(pool, config.provider, creditService, config.pinhaozhan);
const jobService = new JobService(
  pool,
  jobQueue.port,
  modelGateway,
  config.jobs,
  jobQueue.publish,
  creditService,
  billingService,
  storageQuota,
);
const compositionQueue = createCompositionQueue(config.jobs);
const compositionService = new CompositionService(
  pool,
  compositionQueue.port,
  config.jobs,
  compositionQueue.publish,
  storageQuota,
);
const paymentService = new PaymentService(pool, creditService, config.payments);
const operationsService = new OperationsService(
  pool,
  config.operations,
  billingService,
  creditService,
  {
    token360: Boolean(config.provider.apiKey),
    runninghub: Boolean(config.runningHub.apiKey),
    runninghub_global: Boolean(config.runningHubGlobal.apiKey),
    volcengine_ark: Boolean(config.volcengineArk.apiKey),
    wangsu: Boolean(config.wangsu?.apiKey),
    tiangang: Boolean(config.tiangang?.apiKey),
  },
  paymentService,
);
const textWorkbenchService = new TextWorkbenchService(pool, jobService);
const virtualPortraitService = new VirtualPortraitService(
  pool,
  objectStorage,
  new Token360VirtualPortraitClient(config.provider),
);
const verificationRedis = new Redis(config.jobs.redisUrl, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
const verificationStore = new VerificationCodeStore(verificationRedis);
const emailVerificationService = config.emailVerification?.enabled
  ? new EmailVerificationService(verificationStore, config.emailVerification)
  : undefined;
const smsVerificationService = config.smsVerification?.enabled
  ? new SmsVerificationService(verificationStore, config.smsVerification)
  : undefined;
const channelAttributionService = new ChannelAttributionService(
  pool,
  config.operations,
);
const knowledgeService = new KnowledgeService(db, config.operations.adminEmails);
const nativeAgentQueue = process.env.NATIVE_AGENT_ENABLED === 'true' ? createNativeAgentQueue(config.jobs.redisUrl) : undefined;
const nativeAgentPolicy=new NativeAgentPolicyService(knowledgeService,pool,modelGateway,{token360:config.provider,volcengine_ark:config.volcengineArk,pinhaozhan:config.pinhaozhan},config.operations.adminEmails);
const nativeAgent = nativeAgentQueue ? new NativeAgentService(knowledgeService,pool,new CompatibleAgentModel(modelGateway,new PaidAgentModel(pool,modelGateway,jobService,creditService,billingService,objectStorage,config.jobs,config.volcengineArk,config.provider,nativeAgentPolicy,config.pinhaozhan)),nativeAgentQueue.enqueue,jobService,config.operations.adminEmails,nativeAgentPolicy) : undefined;
const importQueue = process.env.KNOWLEDGE_IMPORT_ENABLED === 'true' ? createImportQueue(config.jobs.redisUrl) : undefined;
const autoCutModelConfig = readAutoCutModelConfig();
const autoCutQueue = autoCutModelConfig ? createAutoCutQueue(config.jobs.redisUrl) : undefined;
const autoCutService = new AutoCutService(pool, autoCutQueue?.port ?? { add: async () => { throw new Error("AUTOCUT_DISABLED"); }, remove: async () => false }, Boolean(autoCutModelConfig));
const app = createApp(
  new PostgresPlatformRepository(db),
  config,
  new PostgresAssetService(db, objectStorage, pool, storageQuota),
  jobService,
  modelGateway,
  compositionService,
  operationsService,
  textWorkbenchService,
  virtualPortraitService,
  emailVerificationService,
  channelAttributionService,
  smsVerificationService,
  new AuthRateLimiter(verificationRedis),
  new WebsiteInquiryService(pool, verificationRedis),
  knowledgeService,
  importQueue ? new KnowledgeImportService(knowledgeService,objectStorage,importQueue.enqueue,config.assetStorageQuotaBytes,importQueue.assertReady,config.operations.adminEmails) : undefined,
  nativeAgent,
  autoCutService,
);

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`[platform-api] listening on ${info.port}`);
});

async function shutdown() {
  server.close();
  await autoCutQueue?.close();
  await importQueue?.queue.close();
  await nativeAgentQueue?.close();
  await jobQueue.queue.close();
  await jobQueue.connection.quit();
  await compositionQueue.queue.close();
  await compositionQueue.connection.quit();
  await verificationRedis.quit();
  await pool.end();
}

process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
