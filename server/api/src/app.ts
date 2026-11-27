import { registerAutoCutRoutes } from "./autocut/routes.js";
import type { AutoCutService } from "./autocut/service.js";
import { registerKnowledgeRoutes } from './knowledge-routes.js';
import { registerNativeAgentRoutes } from './native-agent/routes.js';
import type { NativeAgentService } from './native-agent/service.js';
import { registerKnowledgeImportRoutes } from './knowledge-import-routes.js';
import type { KnowledgeImportService } from './knowledge-import-service.js';
import type { KnowledgeService } from './knowledge-service.js';
import { randomUUID } from "node:crypto";
import { MEDIA_SANDBOX_CSP } from "./media-security.js";
import { authAttemptInput, forwardedClientIp, type AuthRateLimiterPort } from "./auth-rate-limit.js";
import { isIP } from "node:net";

import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { Hono, type Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import { streamSSE } from "hono/streaming";
import { z } from "zod";

import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  normalizeEmail,
  passwordPolicy,
  verifyPassword,
} from "./auth.js";
import {
  beginAssetUploadSchema,
  assetVersionDownloadsSchema,
  completeAssetUploadSchema,
  setCurrentVersionSchema,
  trashAssetSchema,
} from "./asset-contract.js";
import type { AssetServicePort } from "./asset-service.js";
import { parseCanvasWrite } from "./canvas-contract.js";
import { createCompositionJobSchema } from "./composition-contract.js";
import type { CompositionService } from "./composition-service.js";
import {
  attributionListQuery,
  attributionStatusInput,
  batchInput,
  campaignInput,
  channelInput,
  inviteBatchInput,
  inviteCodeInput,
  inviteModeInput,
  inviteValidateInput,
  userAttributionInput,
} from "./channel-attribution-contract.js";
import type { ChannelAttributionService } from "./channel-attribution-service.js";
import type { ApiConfig } from "./config.js";
import {
  DomainError,
  type PlatformRepository,
  type PlatformUser,
} from "./domain.js";
import { createJobSchema } from "./job-contract.js";
import type { JobService } from "./job-service.js";
import type { ModelGateway } from "./model-gateway.js";
import {
  paymentOrderSchema,
  paymentPlanInputSchema,
  manualBillingResolutionSchema,
  providerBillingRuleInputSchema,
  smsRequestSchema,
  smsVerifySchema,
  teamCreateSchema,
  teamMemberSchema,
  teamProjectSchema,
} from "./operations-contract.js";
import type { OperationsServicePort } from "./operations-service.js";
import {
  TEXT_WORKBENCH_INPUT_LIMIT_CHARS,
  type TextWorkbenchService,
} from "./text-workbench-service.js";
import {
  archiveVirtualPortraitSchema,
  createVirtualPortraitSchema,
} from "./virtual-portrait-contract.js";
import type { VirtualPortraitServicePort } from "./virtual-portrait-service.js";
import type {
  EmailVerificationServicePort,
  VerifiedEmailCode,
} from "./email-verification-service.js";
import type { SmsVerificationServicePort } from "./sms-verification-service.js";
import type { WebsiteInquiryService } from "./website-inquiry-service.js";

type Variables = { requestId: string };
type AppEnv = { Variables: Variables };
const trustedClientIps = new WeakMap<Request, string>();

export function createApp(
  repository: PlatformRepository,
  config: ApiConfig,
  assetService?: AssetServicePort,
  jobService?: JobService,
  modelGateway?: ModelGateway,
  compositionService?: CompositionService,
  operationsService?: OperationsServicePort,
  textWorkbenchService?: TextWorkbenchService,
  virtualPortraitService?: VirtualPortraitServicePort,
  emailVerificationService?: EmailVerificationServicePort,
  channelAttributionService?: ChannelAttributionService,
  smsVerificationService?: SmsVerificationServicePort,
  authRateLimiter?: AuthRateLimiterPort,
  websiteInquiryService?: WebsiteInquiryService,
  knowledgeService?: KnowledgeService,
  knowledgeImports?: KnowledgeImportService,
  nativeAgent?: NativeAgentService,
  autoCut?: AutoCutService,
) {
  const app = new Hono<AppEnv>();

  app.use("*", async (context, next) => {
    let peerAddress: string | undefined;
    try { peerAddress = getConnInfo(context).remote.address; } catch { /* In-memory request tests have no socket. */ }
    trustedClientIps.set(context.req.raw, forwardedClientIp(context.req.raw, peerAddress));
    const requestId =
      context.req.header("x-request-id")?.slice(0, 128) || randomUUID();
    context.set("requestId", requestId);
    context.header("x-request-id", requestId);
    context.header("x-content-type-options", "nosniff");
    context.header("x-frame-options", "DENY");
    context.header("referrer-policy", "same-origin");
    context.header(
      "permissions-policy",
      "camera=(), microphone=(), geolocation=()",
    );
    if (config.cookieSecure)
      context.header(
        "strict-transport-security",
        "max-age=31536000; includeSubDomains",
      );
    await next();
  });

  app.use("/api/*", async (context, next) => {
    context.header("cache-control", "no-store");
    const isAlipayNotify =
      context.req.method === "POST" &&
      context.req.path === "/api/payments/notify";
    if (
      isUnsafeMethod(context.req.method) &&
      !isAlipayNotify &&
      !isTrustedRequest(context.req.raw, config.trustedOrigins)
    ) {
      return apiError(
        context,
        new DomainError("UNTRUSTED_ORIGIN", "请求来源不受信任", 403),
      );
    }
    await next();
  });

  app.use("/api/auth/*", async (context, next) => {
    if (!authRateLimiter || context.req.method !== "POST") return next();
    const body: unknown = await context.req.raw.clone().json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return next();
    const input = authAttemptInput(context.req.path, body as Record<string, unknown>);
    if (!input) return next();
    const attempt = await authRateLimiter.reserve(input.kind, input.account, clientIp(context.req.raw));
    await next();
    const status = context.res.status;
    const credentialFailure = ["INVALID_CREDENTIALS", "INVALID_VERIFICATION_CODE"].includes(
      context.error instanceof DomainError ? context.error.code : "",
    );
    await authRateLimiter.finish(attempt, input.kind === "send" ? status < 400 : credentialFailure);
  });

  app.get("/api/health/live", (context) =>
    context.json({
      data: { ok: true },
      meta: { requestId: context.get("requestId") },
    }),
  );
  app.get("/api/health/ready", async (context) => {
    await repository.isReady();
    return context.json({
      data: { ok: true },
      meta: { requestId: context.get("requestId") },
    });
  });

  app.get("/api/auth/config", async (context) => {
    const attribution = channelAttributionService
      ? await channelAttributionService.registrationConfig()
      : { inviteMode: "optional" };
    return context.json(
      success(context, {
        emailVerificationRequired: Boolean(config.emailVerification?.enabled),
        emailCodeEnabled: Boolean(config.emailVerification?.enabled),
        smsCodeEnabled: Boolean(config.smsVerification?.enabled),
        ...attribution,
      }),
    );
  });

  app.post("/api/auth/invite-code/validate", async (context) => {
    if (!channelAttributionService)
      throw new DomainError(
        "ATTRIBUTION_UNAVAILABLE",
        "邀请码服务暂时不可用",
        503,
        true,
      );
    const input = inviteValidateInput.parse(await readJson(context.req.raw));
    const ip = clientIpOrNull(context.req.raw);
    return context.json(
      success(
        context,
        await channelAttributionService.validateInvite(
          input.code,
          ip,
          channelAttributionService.deviceHash(input.deviceId),
        ),
      ),
    );
  });

  const beginVerifiedRegistration = async (request: Request, inviteCode?: string, deviceId?: string) => {
    const registrationIp = clientIpOrNull(request);
    const deviceHash = channelAttributionService?.deviceHash(deviceId);
    if (channelAttributionService) {
      await channelAttributionService.beginRegistration(registrationIp, deviceHash || null);
      if (inviteCode) await channelAttributionService.validateInvite(inviteCode, registrationIp, deviceHash || null);
    }
    return { registrationIp, deviceHash };
  };
  const finishVerifiedRegistration = async (registrationIp: string | null, deviceHash?: string | null) => {
    if (channelAttributionService)
      await channelAttributionService.finishRegistration(registrationIp, deviceHash || null).catch((error) =>
        console.warn("[platform-api] registration risk success event failed:", error instanceof Error ? error.message : "unknown error"),
      );
  };

  app.post("/api/auth/email/send", async (context) => {
    const input = verificationSendInput.extend({ account: emailSchema }).parse(await readJson(context.req.raw));
    if (!config.emailVerification?.enabled || !emailVerificationService)
      throw new DomainError("EMAIL_VERIFICATION_UNAVAILABLE", "邮箱验证暂时不可用", 503, true);
    const email = normalizeEmail(input.account);
    const existing = await repository.findUserByEmail(email);
    if ((input.purpose === "register" && !existing) || (input.purpose === "login" && existing?.accountStatus !== "disabled"))
      await emailVerificationService.requestCode(email, clientIp(context.req.raw), input.purpose);
    return context.json(success(context, { accepted: true, retryAfterSeconds: config.emailVerification.resendCooldownSeconds }));
  });

  app.post("/api/auth/sms/send", async (context) => {
    const input = verificationSendInput.extend({ account: phoneSchema }).parse(await readJson(context.req.raw));
    if (!config.smsVerification?.enabled || !smsVerificationService)
      throw new DomainError("SMS_VERIFICATION_UNAVAILABLE", "短信验证暂时不可用", 503, true);
    const phone = normalizePhone(input.account);
    const existing = await repository.findUserByPhone?.(phone);
    if ((input.purpose === "register" && !existing) || (input.purpose === "login" && existing?.accountStatus !== "disabled"))
      await smsVerificationService.requestCode(phone, clientIp(context.req.raw), input.purpose);
    return context.json(success(context, { accepted: true, retryAfterSeconds: config.smsVerification.resendCooldownSeconds }));
  });

  app.post("/api/auth/register/email", async (context) => {
    const input = verifiedRegisterInput.extend({ account: emailSchema }).parse(await readJson(context.req.raw));
    if (!config.emailVerification?.enabled || !emailVerificationService || !repository.createIdentityUserWithWorkspace)
      throw new DomainError("EMAIL_VERIFICATION_UNAVAILABLE", "邮箱验证暂时不可用", 503, true);
    const email = normalizeEmail(input.account);
    const verification = await emailVerificationService.verifyCode(email, input.code, "register");
    const registration = await beginVerifiedRegistration(context.req.raw, input.inviteCode, input.deviceId);
    const result = await repository.createIdentityUserWithWorkspace({ email, passwordHash: await hashPassword(input.password) }, { inviteCode: input.inviteCode, registrationIp: registration.registrationIp });
    if (!(await emailVerificationService.consumeCode(verification))) throw invalidVerificationCode();
    await finishVerifiedRegistration(registration.registrationIp, registration.deviceHash);
    const expiresAt = await issueSession(context, repository, config, result.user.id);
    return context.json(success(context, { ...result, user: publicUser(result.user, config), sessionExpiresAt: expiresAt.toISOString() }), 201);
  });

  app.post("/api/auth/register/phone", async (context) => {
    const input = verifiedRegisterInput.extend({ account: phoneSchema }).parse(await readJson(context.req.raw));
    if (!config.smsVerification?.enabled || !smsVerificationService || !repository.createIdentityUserWithWorkspace)
      throw new DomainError("SMS_VERIFICATION_UNAVAILABLE", "短信验证暂时不可用", 503, true);
    const phone = normalizePhone(input.account);
    const verification = await smsVerificationService.verifyCode(phone, input.code, "register");
    const registration = await beginVerifiedRegistration(context.req.raw, input.inviteCode, input.deviceId);
    const result = await repository.createIdentityUserWithWorkspace({ phone, passwordHash: await hashPassword(input.password) }, { inviteCode: input.inviteCode, registrationIp: registration.registrationIp });
    if (!(await smsVerificationService.consumeCode(verification))) throw invalidVerificationCode();
    await finishVerifiedRegistration(registration.registrationIp, registration.deviceHash);
    const expiresAt = await issueSession(context, repository, config, result.user.id);
    return context.json(success(context, { ...result, user: publicUser(result.user, config), sessionExpiresAt: expiresAt.toISOString() }), 201);
  });

  app.post("/api/auth/login/email", async (context) => {
    const input = verifiedLoginInput.extend({ account: emailSchema }).parse(await readJson(context.req.raw));
    if (!config.emailVerification?.enabled || !emailVerificationService) throw new DomainError("EMAIL_VERIFICATION_UNAVAILABLE", "邮箱验证暂时不可用", 503, true);
    const email = normalizeEmail(input.account);
    const user = await repository.findUserByEmail(email);
    if (!user || user.accountStatus === "disabled") throw new DomainError("INVALID_CREDENTIALS", "验证码错误或已失效", 401);
    const verification = await emailVerificationService.verifyCode(email, input.code, "login");
    if (!(await emailVerificationService.consumeCode(verification))) throw invalidVerificationCode();
    const workspace = await repository.ensureDefaultWorkspace(user.id);
    const expiresAt = await issueSession(context, repository, config, user.id);
    return context.json(success(context, { user: publicUser(user, config), workspace, sessionExpiresAt: expiresAt.toISOString() }));
  });

  app.post("/api/auth/login/phone", async (context) => {
    const input = verifiedLoginInput.extend({ account: phoneSchema }).parse(await readJson(context.req.raw));
    if (!config.smsVerification?.enabled || !smsVerificationService || !repository.findUserByPhone) throw new DomainError("SMS_VERIFICATION_UNAVAILABLE", "短信验证暂时不可用", 503, true);
    const phone = normalizePhone(input.account);
    const user = await repository.findUserByPhone(phone);
    if (!user || user.accountStatus === "disabled") throw new DomainError("INVALID_CREDENTIALS", "验证码错误或已失效", 401);
    const verification = await smsVerificationService.verifyCode(phone, input.code, "login");
    if (!(await smsVerificationService.consumeCode(verification))) throw invalidVerificationCode();
    const workspace = await repository.ensureDefaultWorkspace(user.id);
    const expiresAt = await issueSession(context, repository, config, user.id);
    return context.json(success(context, { user: publicUser(user, config), workspace, sessionExpiresAt: expiresAt.toISOString() }));
  });

  app.post("/api/auth/login/password", async (context) => {
    const input = passwordLoginInput.parse(await readJson(context.req.raw));
    const user = input.channel === "phone"
      ? await repository.findUserByPhone?.(normalizePhone(input.account))
      : await repository.findUserByEmail(normalizeEmail(emailSchema.parse(input.account)));
    if (!user || !user.passwordHash || !(await verifyPassword(user.passwordHash, input.password)))
      throw new DomainError("INVALID_CREDENTIALS", "账号或密码错误", 401);
    if (user.accountStatus === "disabled")
      throw new DomainError("ACCOUNT_DISABLED", "账号已停用，请联系管理员", 403);
    const workspace = await repository.ensureDefaultWorkspace(user.id);
    const expiresAt = await issueSession(context, repository, config, user.id);
    return context.json(success(context, { user: publicUser(user, config), workspace, sessionExpiresAt: expiresAt.toISOString() }));
  });

  app.post("/api/auth/email-verification/request", async (context) => {
    const input = emailVerificationRequestInput.parse(
      await readJson(context.req.raw),
    );
    const email = normalizeEmail(input.email);
    if (!config.emailVerification?.enabled || !emailVerificationService)
      throw new DomainError(
        "EMAIL_VERIFICATION_UNAVAILABLE",
        "邮箱验证暂时不可用",
        503,
        true,
      );
    const existing = await repository.findUserByEmail(email);
    if (!existing)
      await emailVerificationService.requestCode(
        email,
        clientIp(context.req.raw),
        "register",
      );
    return context.json(
      success(context, {
        accepted: true,
        retryAfterSeconds: config.emailVerification.resendCooldownSeconds,
      }),
    );
  });

  app.post("/api/auth/register", async (context) => {
    const input = registerInput.parse(await readJson(context.req.raw));
    const email = normalizeEmail(input.email);
    const registrationIp = clientIpOrNull(context.req.raw);
    const deviceHash = channelAttributionService?.deviceHash(input.deviceId);
    if (channelAttributionService) {
      await channelAttributionService.beginRegistration(
        registrationIp,
        deviceHash || null,
      );
      if (input.inviteCode)
        await channelAttributionService.validateInvite(
          input.inviteCode,
          registrationIp,
          deviceHash || null,
        );
    }
    let verification: VerifiedEmailCode | undefined;
    if (config.emailVerification?.enabled) {
      if (!emailVerificationService)
        throw new DomainError(
          "EMAIL_VERIFICATION_UNAVAILABLE",
          "邮箱验证暂时不可用",
          503,
          true,
        );
      if (!input.verificationCode) throw invalidRegistrationCode();
      verification = await emailVerificationService.verifyCode(
        email,
        input.verificationCode,
        "register",
      );
    }
    const passwordHash = await hashPassword(input.password);
    const result = await repository.createUserWithWorkspace(
      email,
      passwordHash,
      {
        inviteCode: input.inviteCode,
        registrationIp,
        verificationCodeId: undefined,
      },
    );
    if (verification && !result.verificationConsumed)
      await emailVerificationService!
        .consumeCode(verification)
        .catch((error) =>
          console.warn(
            "[platform-api] verification code cleanup failed:",
            error instanceof Error ? error.message : "unknown error",
          ),
        );
    if (channelAttributionService)
      await channelAttributionService
        .finishRegistration(registrationIp, deviceHash || null)
        .catch((error) =>
          console.warn(
            "[platform-api] registration risk success event failed:",
            error instanceof Error ? error.message : "unknown error",
          ),
        );
    const expiresAt = await issueSession(
      context,
      repository,
      config,
      result.user.id,
    );
    return context.json(
      success(context, {
        ...result,
        user: publicUser(result.user, config),
        sessionExpiresAt: expiresAt.toISOString(),
      }),
      201,
    );
  });

  app.post("/api/auth/login", async (context) => {
    const input = loginInput.parse(await readJson(context.req.raw));
    const user = await repository.findUserByEmail(normalizeEmail(input.email));
    if (!user || !user.passwordHash || !(await verifyPassword(user.passwordHash, input.password)))
      throw new DomainError("INVALID_CREDENTIALS", "邮箱或密码错误", 401);
    if (user.accountStatus === "disabled")
      throw new DomainError(
        "ACCOUNT_DISABLED",
        "账号已停用，请联系管理员",
        403,
      );
    const workspace = await repository.ensureDefaultWorkspace(user.id);
    const expiresAt = await issueSession(context, repository, config, user.id);
    return context.json(
      success(context, {
        user: publicUser(user, config),
        workspace,
        sessionExpiresAt: expiresAt.toISOString(),
      }),
    );
  });

  app.post("/api/auth/password-reset/request", async (context) => {
    const input = emailVerificationRequestInput.parse(
      await readJson(context.req.raw),
    );
    const email = normalizeEmail(input.email);
    if (!config.emailVerification?.enabled || !emailVerificationService)
      throw new DomainError(
        "EMAIL_VERIFICATION_UNAVAILABLE",
        "邮箱验证暂时不可用",
        503,
        true,
      );
    const user = await repository.findUserByEmail(email);
    if (user && user.accountStatus !== "disabled")
      await emailVerificationService.requestCode(
        email,
        clientIp(context.req.raw),
        "password_reset",
      );
    return context.json(
      success(context, {
        accepted: true,
        retryAfterSeconds: config.emailVerification.resendCooldownSeconds,
      }),
    );
  });

  app.post("/api/auth/password-reset/confirm", async (context) => {
    const input = passwordResetInput.parse(await readJson(context.req.raw));
    const email = normalizeEmail(input.email);
    if (!config.emailVerification?.enabled || !emailVerificationService)
      throw new DomainError(
        "EMAIL_VERIFICATION_UNAVAILABLE",
        "邮箱验证暂时不可用",
        503,
        true,
      );
    const user = await repository.findUserByEmail(email);
    if (!user || user.accountStatus === "disabled")
      throw invalidVerificationCode();
    const verification = await emailVerificationService.verifyCode(
      email,
      input.verificationCode,
      "password_reset",
    );
    if (!(await emailVerificationService.consumeCode(verification)))
      throw invalidVerificationCode();
    await repository.updatePasswordAndRevokeSessions(
      user.id,
      await hashPassword(input.newPassword),
    );
    return context.json(success(context, { ok: true }));
  });

  app.post("/api/auth/password/change", async (context) => {
    const sessionUser = await requireUser(context.req.raw, repository, config);
    const input = passwordChangeInput.parse(await readJson(context.req.raw));
    if (!sessionUser.email)
      throw new DomainError("PASSWORD_LOGIN_UNAVAILABLE", "该账号未设置邮箱密码", 422);
    const user = await repository.findUserByEmail(sessionUser.email);
    if (
      !user ||
      !user.passwordHash || !(await verifyPassword(user.passwordHash, input.currentPassword))
    )
      throw new DomainError("INVALID_CURRENT_PASSWORD", "当前密码不正确", 422);
    if (await verifyPassword(user.passwordHash, input.newPassword))
      throw new DomainError(
        "PASSWORD_UNCHANGED",
        "新密码不能与当前密码相同",
        422,
      );
    await repository.updatePasswordAndRevokeSessions(
      user.id,
      await hashPassword(input.newPassword),
    );
    deleteCookie(context, config.cookieName, {
      path: "/",
      secure: config.cookieSecure,
      sameSite: "Lax",
    });
    return context.json(success(context, { ok: true }));
  });

  app.get("/api/auth/me", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const workspace = await repository.ensureDefaultWorkspace(user.id);
    return context.json(
      success(context, { user: publicUser(user, config), workspace }),
    );
  });

  app.post("/api/auth/logout", async (context) => {
    const token = getCookie(context, config.cookieName);
    if (token) await repository.deleteSession(hashSessionToken(token));
    deleteCookie(context, config.cookieName, {
      path: "/",
      secure: config.cookieSecure,
      sameSite: "Lax",
    });
    return context.json(success(context, { ok: true }));
  });

  app.get("/api/operations/capabilities", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).capabilities(
          publicUser(user, config).isAdmin,
        ),
      ),
    );
  });

  app.post("/api/auth/sms/request", async (context) => {
    await requireOperationsService(operationsService).requestSms(
      smsRequestSchema.parse(await readJson(context.req.raw)),
    );
  });

  app.post("/api/auth/sms/verify", async (context) => {
    await requireOperationsService(operationsService).verifySms(
      smsVerifySchema.parse(await readJson(context.req.raw)),
    );
  });

  app.get("/api/billing/account", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).account(user.id),
      ),
    );
  });

  app.get("/api/billing/plans", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        plans: await requireOperationsService(operationsService).plans(
          publicUser(user, config).isAdmin,
        ),
      }),
    );
  });

  app.post("/api/billing/activation-codes/redeem", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = z
      .object({ code: z.string() })
      .strict()
      .parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).redeemActivationCode(
          user.id,
          input.code,
        ),
      ),
    );
  });

  app.post("/api/payments/orders", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const payment = await requireOperationsService(
      operationsService,
    ).createPaymentOrder(
      user.id,
      publicUser(user, config).isAdmin,
      paymentOrderSchema.parse(await readJson(context.req.raw)),
    );
    return context.json(success(context, payment), 201);
  });

  app.get("/api/payments/orders", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        orders: await requireOperationsService(
          operationsService,
        ).listPaymentOrders(user.id),
      }),
    );
  });

  app.post("/api/payments/orders/:orderId/sync", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        order: await requireOperationsService(
          operationsService,
        ).syncPaymentOrder(
          user.id,
          uuidParam.parse(context.req.param("orderId")),
        ),
      }),
    );
  });

  app.post("/api/payments/notify", async (context) => {
    const contentLength = Number(context.req.header("content-length") || "0");
    if (!Number.isFinite(contentLength) || contentLength > 65_536)
      return context.text("failure", 200);
    try {
      const form = await context.req.raw.formData();
      const fields: Record<string, string> = {};
      for (const [key, value] of form.entries()) {
        if (typeof value === "string") fields[key] = value;
      }
      const accepted =
        await requireOperationsService(
          operationsService,
        ).receivePaymentCallback(fields);
      return context.text(accepted ? "success" : "failure", 200);
    } catch (error) {
      console.error("[payment-notify] processing failed", {
        requestId: context.get("requestId"),
        code: error instanceof DomainError ? error.code : "INTERNAL_ERROR",
      });
      return context.text("failure", 200);
    }
  });

  app.get("/api/teams", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        teams: await requireOperationsService(operationsService).listTeams(
          user.id,
        ),
      }),
    );
  });

  app.post("/api/teams", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const team = await requireOperationsService(operationsService).createTeam(
      user.id,
      teamCreateSchema.parse(await readJson(context.req.raw)),
    );
    return context.json(success(context, { team }), 201);
  });

  app.get("/api/teams/:teamId/members", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const members = await requireOperationsService(
      operationsService,
    ).listTeamMembers(context.req.param("teamId"), user.id);
    return context.json(success(context, { members }));
  });

  app.post("/api/teams/:teamId/members", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const member = await requireOperationsService(
      operationsService,
    ).addTeamMember(
      context.req.param("teamId"),
      user.id,
      teamMemberSchema.parse(await readJson(context.req.raw)),
    );
    return context.json(success(context, { member }), 201);
  });

  app.post("/api/teams/:teamId/projects", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = teamProjectSchema.parse(await readJson(context.req.raw));
    const project = await requireOperationsService(
      operationsService,
    ).attachTeamProject(context.req.param("teamId"), user.id, input.projectId);
    return context.json(success(context, { project }), 201);
  });

  app.get("/api/admin/attribution/settings", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    await requireOperationsService(operationsService).auditAdminAccess(
      user.id,
      "attribution.settings.view",
      "platform_setting",
      "registration_invite",
      context.get("requestId"),
    );
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).registrationConfig(),
      ),
    );
  });
  app.patch("/api/admin/attribution/settings", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = inviteModeInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).setInviteMode(
          user.id,
          input.mode,
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });
  app.get("/api/admin/attribution/dashboard", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).dashboard(
          user.id,
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });

  app.get("/api/admin/channels", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).listChannels(
          user.id,
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });
  app.post("/api/admin/channels", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).createChannel(
          user.id,
          channelInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
      201,
    );
  });
  app.patch("/api/admin/channels/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).updateChannel(
          user.id,
          uuidParam.parse(context.req.param("id")),
          channelInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });

  app.get("/api/admin/campaigns", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).listCampaigns(
          user.id,
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });
  app.post("/api/admin/campaigns", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).createCampaign(
          user.id,
          campaignInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
      201,
    );
  });
  app.patch("/api/admin/campaigns/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).updateCampaign(
          user.id,
          uuidParam.parse(context.req.param("id")),
          campaignInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });

  app.get("/api/admin/batches", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).listBatches(
          user.id,
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });
  app.post("/api/admin/batches", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).createBatch(
          user.id,
          batchInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
      201,
    );
  });
  app.patch("/api/admin/batches/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).updateBatch(
          user.id,
          uuidParam.parse(context.req.param("id")),
          batchInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });

  app.get("/api/admin/invite-codes", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).listInvites(
          user.id,
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });
  app.post("/api/admin/invite-codes", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).createInvite(
          user.id,
          inviteCodeInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
      201,
    );
  });
  app.post("/api/admin/invite-codes/batch", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).createInviteBatch(
          user.id,
          inviteBatchInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
      201,
    );
  });
  app.patch("/api/admin/invite-codes/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).updateInvite(
          user.id,
          uuidParam.parse(context.req.param("id")),
          inviteCodeInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });

  app.patch("/api/admin/attribution/:kind/:id/status", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const kind = attributionKind.parse(context.req.param("kind"));
    const input = attributionStatusInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).setStatus(
          user.id,
          kind,
          uuidParam.parse(context.req.param("id")),
          input.status,
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });
  app.delete("/api/admin/attribution/:kind/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const kind = attributionKind.parse(context.req.param("kind"));
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).deleteUnused(
          user.id,
          kind,
          uuidParam.parse(context.req.param("id")),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });
  app.get("/api/admin/attribution/:kind/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).detail(
          user.id,
          attributionKind.parse(context.req.param("kind")),
          uuidParam.parse(context.req.param("id")),
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });
  app.get("/api/admin/attribution/:kind/:id/users", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(channelAttributionService).users(
          user.id,
          attributionKind.parse(context.req.param("kind")),
          uuidParam.parse(context.req.param("id")),
          attributionListQuery.parse(context.req.query()),
        ),
      ),
    );
  });
  app.get("/api/admin/attribution/:kind/:id/users.csv", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const csv = await requireAttributionService(
      channelAttributionService,
    ).exportUsers(
      user.id,
      attributionKind.parse(context.req.param("kind")),
      uuidParam.parse(context.req.param("id")),
      attributionListQuery.parse(context.req.query()),
    );
    context.header("content-type", "text/csv; charset=utf-8");
    context.header(
      "content-disposition",
      `attachment; filename="attribution-users-${context.req.param("id")}.csv"`,
    );
    return context.body(csv);
  });
  app.patch("/api/admin/users/:userId/attribution", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireAttributionService(
          channelAttributionService,
        ).updateUserAttribution(
          user.id,
          uuidParam.parse(context.req.param("userId")),
          userAttributionInput.parse(await readJson(context.req.raw)),
          context.get("requestId"),
          clientIpOrNull(context.req.raw),
        ),
      ),
    );
  });

  app.get("/api/admin/overview", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const range = adminOverviewQueryInput.parse(context.req.query());
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminOverview(
          user.id,
          range,
        ),
      ),
    );
  });

  app.get("/api/admin/failures", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        failures: await requireOperationsService(
          operationsService,
        ).adminFailures(user.id),
      }),
    );
  });

  app.get("/api/admin/billing-rules", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        rules: await requireOperationsService(
          operationsService,
        ).adminBillingRules(user.id),
      }),
    );
  });

  app.post("/api/admin/billing-rules", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const rule = await requireOperationsService(
      operationsService,
    ).createAdminBillingRule(
      user.id,
      providerBillingRuleInputSchema.parse(await readJson(context.req.raw)),
      context.get("requestId"),
    );
    return context.json(success(context, { rule }), 201);
  });

  app.put("/api/admin/billing-rules/:ruleKey", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const ruleKey = z
      .string()
      .trim()
      .min(1)
      .max(100)
      .parse(context.req.param("ruleKey"));
    const rule = await requireOperationsService(
      operationsService,
    ).updateAdminBillingRule(
      user.id,
      ruleKey,
      providerBillingRuleInputSchema.parse(await readJson(context.req.raw)),
      context.get("requestId"),
    );
    return context.json(success(context, { rule }));
  });

  app.get("/api/admin/payments/orders", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        orders: await requireOperationsService(
          operationsService,
        ).adminPaymentOrders(user.id),
      }),
    );
  });

  app.get("/api/admin/payments/plans", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        plans: await requireOperationsService(
          operationsService,
        ).adminPaymentPlans(user.id),
      }),
    );
  });

  app.get("/api/admin/payments/settings", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        settings: await requireOperationsService(
          operationsService,
        ).adminPaymentSettings(user.id),
      }),
    );
  });

  app.patch("/api/admin/payments/settings", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = paymentAccessInput.parse(await readJson(context.req.raw));
    return context.json(
      success(context, {
        settings: await requireOperationsService(
          operationsService,
        ).setAdminPaymentSettings(
          user.id,
          input.publicRechargeEnabled,
          context.get("requestId"),
        ),
      }),
    );
  });

  app.post("/api/admin/payments/plans", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const plan = await requireOperationsService(
      operationsService,
    ).createAdminPaymentPlan(
      user.id,
      paymentPlanInputSchema.parse(await readJson(context.req.raw)),
      context.get("requestId"),
    );
    return context.json(success(context, { plan }), 201);
  });

  app.put("/api/admin/payments/plans/:planId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const planId = z
      .string()
      .trim()
      .min(1)
      .max(100)
      .parse(context.req.param("planId"));
    const plan = await requireOperationsService(
      operationsService,
    ).updateAdminPaymentPlan(
      user.id,
      planId,
      paymentPlanInputSchema.parse(await readJson(context.req.raw)),
      context.get("requestId"),
    );
    return context.json(success(context, { plan }));
  });

  app.post("/api/admin/payments/orders/:orderId/sync", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const orderId = uuidParam.parse(context.req.param("orderId"));
    const service = requireOperationsService(operationsService);
    const order = await service.adminSyncPaymentOrder(user.id, orderId);
    await service.auditAdminAccess(
      user.id,
      "payment.order.sync",
      "payment_order",
      orderId,
      context.get("requestId"),
    );
    return context.json(
      success(context, {
        order,
      }),
    );
  });

  app.get("/api/admin/models", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const provider = managedProviderId
      .optional()
      .parse(context.req.query("provider") || undefined);
    return context.json(
      success(context, {
        models: await requireOperationsService(operationsService).adminModels(
          user.id,
          provider,
        ),
      }),
    );
  });

  app.patch("/api/admin/models/:modelId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const modelId = z
      .string()
      .trim()
      .min(1)
      .max(200)
      .parse(context.req.param("modelId"));
    const input = modelEnabledInput.parse(await context.req.json());
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setModelEnabled(
          user.id,
          modelId,
          input.enabled,
          context.get("requestId"),
        ),
      ),
    );
  });

  app.get("/api/admin/director/settings", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        settings: await requireOperationsService(
          operationsService,
        ).adminDirectorSettings(user.id),
      }),
    );
  });

  app.patch("/api/admin/director/settings", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = directorSettingsInput.parse(await readJson(context.req.raw));
    return context.json(
      success(context, {
        settings: await requireOperationsService(
          operationsService,
        ).setAdminDirectorSettings(user.id, input, context.get("requestId")),
      }),
    );
  });

  app.get("/api/admin/providers", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminProviders(
          user.id,
        ),
      ),
    );
  });

  app.patch("/api/admin/providers/active", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = managedProviderInput.parse(await context.req.json());
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setManagedProvider(
          user.id,
          input.providerId,
          context.get("requestId"),
        ),
      ),
    );
  });

  app.get("/api/admin/credits/pricing", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).creditPricing(
          user.id,
        ),
      ),
    );
  });

  app.get("/api/admin/credits/activation-codes", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        codes: await requireOperationsService(
          operationsService,
        ).listActivationCodes(user.id),
      }),
    );
  });

  app.post("/api/admin/credits/activation-codes", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = z
      .object({
        credits: z.number().int().positive().max(1_000_000_000),
        expiresAt: z.string().datetime(),
      })
      .strict()
      .parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).issueActivationCode(
          user.id,
          input.credits,
          input.expiresAt,
          context.get("requestId"),
        ),
      ),
      201,
    );
  });

  app.patch("/api/admin/credits/pricing", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = creditPricingInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setCreditPricing(
          user.id,
          input.usdCnyRate,
          context.get("requestId"),
        ),
      ),
    );
  });

  app.get("/api/admin/users", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminUsers(
          user.id,
          parseAdminQuery(context),
        ),
      ),
    );
  });

  app.get("/api/admin/users/:userId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const targetUserId = uuidParam.parse(context.req.param("userId"));
    const service = requireOperationsService(operationsService);
    await service.auditAdminAccess(
      user.id,
      "user.detail.view",
      "user",
      targetUserId,
      context.get("requestId"),
    );
    return context.json(
      success(context, await service.adminUser(user.id, targetUserId)),
    );
  });

  app.patch("/api/admin/users/:userId/status", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = adminStatusInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setUserStatus(
          user.id,
          uuidParam.parse(context.req.param("userId")),
          input.status,
          input.reason,
          context.get("requestId"),
        ),
      ),
    );
  });

  app.post("/api/admin/users/:userId/revoke-sessions", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).revokeUserSessions(
          user.id,
          uuidParam.parse(context.req.param("userId")),
          context.get("requestId"),
        ),
      ),
    );
  });

  app.patch("/api/admin/users/:userId/admin", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = adminRoleInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setUserAdmin(
          user.id,
          uuidParam.parse(context.req.param("userId")),
          input.isAdmin,
          context.get("requestId"),
        ),
      ),
    );
  });

  app.post("/api/admin/users/:userId/credits", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = creditGrantInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).grantCredits(
          user.id,
          uuidParam.parse(context.req.param("userId")),
          input,
          context.get("requestId"),
        ),
      ),
      201,
    );
  });

  app.get("/api/admin/usage", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminUsage(
          user.id,
          parseAdminQuery(context),
        ),
      ),
    );
  });

  app.get("/api/admin/jobs", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminJobs(
          user.id,
          parseAdminQuery(context),
        ),
      ),
    );
  });

  app.post("/api/admin/jobs/:jobId/reconcile", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).reconcileUsage(
          user.id,
          uuidParam.parse(context.req.param("jobId")),
          context.get("requestId"),
        ),
      ),
    );
  });

  app.post("/api/admin/jobs/:jobId/billing-resolution", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).resolveManualBilling(
          user.id,
          uuidParam.parse(context.req.param("jobId")),
          manualBillingResolutionSchema.parse(await readJson(context.req.raw)),
          context.get("requestId"),
        ),
      ),
    );
  });

  app.get("/api/admin/audit-logs", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminAuditLogs(
          user.id,
          parseAdminQuery(context),
        ),
      ),
    );
  });

  app.get("/api/admin/projects/:projectId/content", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminProjectContent(
          user.id,
          uuidParam.parse(context.req.param("projectId")),
          context.get("requestId"),
        ),
      ),
    );
  });

  app.get("/api/admin/asset-versions/:versionId/download", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const versionId = uuidParam.parse(context.req.param("versionId"));
    await requireOperationsService(operationsService).auditAdminAccess(
      user.id,
      "asset.download",
      "asset_version",
      versionId,
      context.get("requestId"),
    );
    const service = requireAssetService(assetService);
    if (!service.createAdminDownloadUrl)
      throw new DomainError(
        "ASSET_SERVICE_UNAVAILABLE",
        "管理员素材下载暂不可用",
        503,
        true,
      );
    const download = await service.createAdminDownloadUrl(versionId);
    if (!download)
      throw new DomainError("ASSET_VERSION_NOT_FOUND", "找不到该素材版本", 404);
    return context.json(success(context, download));
  });

  app.get("/api/projects", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, { projects: await repository.listProjects(user.id) }),
    );
  });

  app.post("/api/projects", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = projectCreateInput.parse(await readJson(context.req.raw));
    const project = await repository.createProjectForUser(user.id, input);
    return context.json(success(context, { project }), 201);
  });

  app.get("/api/projects/:projectId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const project = await repository.getProjectForUser(
      context.req.param("projectId"),
      user.id,
    );
    if (!project)
      throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
    return context.json(success(context, { project }));
  });

  app.patch("/api/projects/:projectId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = projectUpdateInput.parse(await readJson(context.req.raw));
    const project = await repository.updateProjectForUser(
      context.req.param("projectId"),
      user.id,
      input,
    );
    if (!project)
      throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
    return context.json(success(context, { project }));
  });

  app.delete("/api/projects/:projectId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const result = await repository.deleteProjectForUser(
      context.req.param("projectId"),
      user.id,
    );
    if (!result)
      throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
    return context.json(success(context, result));
  });

  app.get("/api/projects/:projectId/canvas", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const canvas = await repository.getCanvasForUser(
      context.req.param("projectId"),
      user.id,
    );
    if (!canvas)
      throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
    return context.json(success(context, { canvas }));
  });

  app.put("/api/projects/:projectId/canvas", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const { write } = parseCanvasWrite(await readJson(context.req.raw));
    const canvas = await repository.saveCanvasForUser(
      context.req.param("projectId"),
      user.id,
      write,
    );
    return context.json(success(context, { canvas }));
  });
  app.post("/api/projects/:projectId/canvas/write-capability", async context => {
    const user=await requireUser(context.req.raw,repository,config);
    const input=z.object({expectedRevision:z.number().int().nonnegative(),acknowledgedKnowledgeNodes:z.array(z.object({id:z.string().min(1),reference:z.unknown()}).strict())}).strict().parse(await readJson(context.req.raw));
    if(!repository.issueCanvasWriteCapability) throw new DomainError('CANVAS_CAPABILITY_UNAVAILABLE','当前服务不支持知识画布写入，请升级',503);
    return context.json(success(context,await repository.issueCanvasWriteCapability(context.req.param('projectId'),user.id,input.expectedRevision,input.acknowledgedKnowledgeNodes)));
  });

  app.get("/api/projects/:projectId/canvas/snapshots", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const snapshots = await repository.listCanvasSnapshots(
      context.req.param("projectId"),
      user.id,
    );
    if (!snapshots)
      throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
    return context.json(success(context, { snapshots }));
  });

  app.post(
    "/api/projects/:projectId/canvas/snapshots/:version/restore",
    async (context) => {
      const user = await requireUser(context.req.raw, repository, config);
      const version = positiveInteger.parse(context.req.param("version"));
      const { expectedRevision } = restoreInput.parse(
        await readJson(context.req.raw),
      );
      const canvas = await repository.restoreCanvasSnapshot(
        context.req.param("projectId"),
        user.id,
        version,
        expectedRevision,
      );
      if (!canvas)
        throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
      return context.json(success(context, { canvas }));
    },
  );

  app.post(
    "/api/projects/:projectId/canvas/migrations/indexeddb",
    async (context) => {
      const user = await requireUser(context.req.raw, repository, config);
      const raw = migrationInput.parse(await readJson(context.req.raw));
      const { migrationKey, ...canvasInput } = raw;
      const { write, report } = parseCanvasWrite(canvasInput);
      const result = await repository.migrateCanvasForUser(
        context.req.param("projectId"),
        user.id,
        migrationKey,
        write,
        report,
      );
      return context.json(success(context, result));
    },
  );

  app.get("/api/projects/:projectId/assets", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const assets = await requireAssetService(assetService).list(
      context.req.param("projectId"),
      user.id,
      context.req.query("status") === "all",
    );
    if (!assets)
      throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
    return context.json(success(context, { assets }));
  });

  app.get("/api/projects/:projectId/virtual-portraits", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const portraits = await requireVirtualPortraitService(
      virtualPortraitService,
    ).list(
      context.req.param("projectId"),
      user.id,
      context.req.query("refresh") === "true",
    );
    return context.json(success(context, { portraits }));
  });

  app.post("/api/projects/:projectId/virtual-portraits", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = createVirtualPortraitSchema.parse(
      await readJson(context.req.raw),
    );
    const portrait = await requireVirtualPortraitService(
      virtualPortraitService,
    ).create(context.req.param("projectId"), user.id, input);
    return context.json(success(context, { portrait }), 201);
  });

  app.delete("/api/virtual-portraits/:portraitId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    archiveVirtualPortraitSchema.parse(await readJson(context.req.raw));
    const archived = await requireVirtualPortraitService(
      virtualPortraitService,
    ).archive(context.req.param("portraitId"), user.id);
    if (!archived)
      throw new DomainError(
        "VIRTUAL_PORTRAIT_NOT_FOUND",
        "找不到该角色资产",
        404,
      );
    return context.json(
      success(context, { archivedId: context.req.param("portraitId") }),
    );
  });

  app.get("/api/models", async (context) => {
    await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        models: await requireModelGateway(modelGateway).listPublicModels(),
      }),
    );
  });

  app.get("/api/projects/:projectId/text-conversations", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const conversations = await requireTextWorkbenchService(
      textWorkbenchService,
    ).list(context.req.param("projectId"), user.id);
    return context.json(success(context, { conversations }));
  });

  app.post("/api/projects/:projectId/text-conversations", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = textConversationCreateInput.parse(
      await readJson(context.req.raw),
    );
    const conversation = await requireTextWorkbenchService(
      textWorkbenchService,
    ).create(context.req.param("projectId"), user.id, input);
    return context.json(success(context, { conversation }), 201);
  });

  app.patch("/api/text-conversations/:conversationId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = textConversationUpdateInput.parse(
      await readJson(context.req.raw),
    );
    const conversation = await requireTextWorkbenchService(
      textWorkbenchService,
    ).update(context.req.param("conversationId"), user.id, input);
    return context.json(success(context, { conversation }));
  });

  app.delete("/api/text-conversations/:conversationId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const result = await requireTextWorkbenchService(
      textWorkbenchService,
    ).archive(context.req.param("conversationId"), user.id);
    return context.json(success(context, result));
  });

  app.get(
    "/api/text-conversations/:conversationId/messages",
    async (context) => {
      const user = await requireUser(context.req.raw, repository, config);
      const messages = await requireTextWorkbenchService(
        textWorkbenchService,
      ).messages(context.req.param("conversationId"), user.id);
      return context.json(success(context, { messages }));
    },
  );

  app.post(
    "/api/text-conversations/:conversationId/generate",
    async (context) => {
      const user = await requireUser(context.req.raw, repository, config);
      const input = textMessageGenerateInput.parse(
        await readJson(context.req.raw),
      );
      const result = await requireTextWorkbenchService(
        textWorkbenchService,
      ).generate(context.req.param("conversationId"), user.id, input);
      return context.json(success(context, result), 202);
    },
  );

  app.get("/api/projects/:projectId/jobs", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        jobs: await requireJobService(jobService).list(
          context.req.param("projectId"),
          user.id,
        ),
      }),
    );
  });

  app.get("/api/director/settings", async (context) => {
    await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        settings: await requireJobService(jobService).directorSettings(),
      }),
    );
  });

  app.get("/api/director/pending-job", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        job: await requireJobService(jobService).pendingDirectorJob(user.id),
      }),
    );
  });

  app.get("/api/director/history", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(context, {
        jobs: await requireJobService(jobService).directorHistory(user.id),
      }),
    );
  });

  app.post("/api/projects/:projectId/jobs", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = createJobSchema.parse(await readJson(context.req.raw));
    const job = await requireJobService(jobService).create(
      context.req.param("projectId"),
      user.id,
      input,
    );
    return context.json(success(context, { job }), 202);
  });

  app.get("/api/jobs/:jobId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const job = await requireJobService(jobService).get(
      context.req.param("jobId"),
      user.id,
    );
    if (!job) throw new DomainError("JOB_NOT_FOUND", "找不到该任务", 404);
    return context.json(success(context, { job }));
  });

  app.get('/api/jobs/:jobId/retry-operations/:operationId',async context=>{
    const user=await requireUser(context.req.raw,repository,config);
    const job=await requireJobService(jobService).retryReceipt(context.req.param('jobId'),user.id,z.string().uuid().parse(context.req.param('operationId')));
    if(!job)throw new DomainError('RETRY_OPERATION_NOT_FOUND','尚未发现该重试回执，请保留原操作ID',404);
    return context.json(success(context,{job}));
  });
  app.post("/api/jobs/:jobId/retry", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const raw=await context.req.text();
    const operation=raw.trim()?z.object({retryOperationId:z.string().uuid(),expectedInputFingerprint:z.string().length(64).optional()}).strict().parse(JSON.parse(raw)):undefined;
    const job = await requireJobService(jobService).retry(
      context.req.param("jobId"),
      user.id,
      operation,
    );
    if (!job) throw new DomainError("JOB_NOT_FOUND", "找不到该任务", 404);
    return context.json(success(context, { job }), 202);
  });

  app.post("/api/jobs/:jobId/cancel", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const job = await requireJobService(jobService).cancel(
      context.req.param("jobId"),
      user.id,
    );
    if (!job) throw new DomainError("JOB_NOT_FOUND", "找不到该任务", 404);
    return context.json(success(context, { job }), 202);
  });

  app.get("/api/projects/:projectId/events", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const service = requireJobService(jobService);
    const projectId = context.req.param("projectId");
    let cursor = Number(
      context.req.header("last-event-id") || context.req.query("after") || 0,
    );
    await service.events(projectId, user.id, cursor);
    return streamSSE(context, async (stream) => {
      while (!stream.aborted) {
        const events = await service.events(projectId, user.id, cursor);
        for (const event of events) {
          cursor = event.id;
          await stream.writeSSE({
            id: String(event.id),
            event: event.type,
            data: JSON.stringify(event),
          });
        }
        if (!events.length)
          await stream.writeSSE({
            event: "heartbeat",
            data: JSON.stringify({ at: new Date().toISOString() }),
          });
        await stream.sleep(events.length ? 50 : 1_000);
      }
    });
  });

  app.get("/api/projects/:projectId/compositions", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const jobs = await requireCompositionService(compositionService).list(
      context.req.param("projectId"),
      user.id,
    );
    return context.json(success(context, { jobs }));
  });

  app.post("/api/projects/:projectId/compositions", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = createCompositionJobSchema.parse(
      await readJson(context.req.raw),
    );
    const job = await requireCompositionService(compositionService).create(
      context.req.param("projectId"),
      user.id,
      input,
    );
    return context.json(success(context, { job }), 202);
  });

  app.get("/api/compositions/:jobId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const job = await requireCompositionService(compositionService).get(
      context.req.param("jobId"),
      user.id,
    );
    if (!job)
      throw new DomainError("COMPOSITION_NOT_FOUND", "找不到成片任务", 404);
    return context.json(success(context, { job }));
  });

  app.post("/api/compositions/:jobId/retry", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const job = await requireCompositionService(compositionService).retry(
      context.req.param("jobId"),
      user.id,
    );
    if (!job)
      throw new DomainError("COMPOSITION_NOT_FOUND", "找不到成片任务", 404);
    return context.json(success(context, { job }), 202);
  });

  app.post("/api/compositions/:jobId/cancel", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const job = await requireCompositionService(compositionService).cancel(
      context.req.param("jobId"),
      user.id,
    );
    if (!job)
      throw new DomainError("COMPOSITION_NOT_FOUND", "找不到成片任务", 404);
    return context.json(success(context, { job }), 202);
  });

  app.get("/api/projects/:projectId/composition-events", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const service = requireCompositionService(compositionService);
    const projectId = context.req.param("projectId");
    let cursor = Number(
      context.req.header("last-event-id") || context.req.query("after") || 0,
    );
    await service.events(projectId, user.id, cursor);
    return streamSSE(context, async (stream) => {
      while (!stream.aborted) {
        const events = await service.events(projectId, user.id, cursor);
        for (const event of events) {
          cursor = event.id;
          await stream.writeSSE({
            id: String(event.id),
            event: event.type,
            data: JSON.stringify(event),
          });
        }
        if (!events.length)
          await stream.writeSSE({
            event: "heartbeat",
            data: JSON.stringify({ at: new Date().toISOString() }),
          });
        await stream.sleep(events.length ? 50 : 1_000);
      }
    });
  });

  app.post("/api/projects/:projectId/assets/uploads", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = beginAssetUploadSchema.parse(await readJson(context.req.raw));
    const upload = await requireAssetService(assetService).beginUpload(
      context.req.param("projectId"),
      user.id,
      input,
    );
    return context.json(success(context, { upload }), 201);
  });

  app.post(
    "/api/projects/:projectId/assets/uploads/:uploadId/complete",
    async (context) => {
      const user = await requireUser(context.req.raw, repository, config);
      completeAssetUploadSchema.parse(await readJson(context.req.raw));
      const asset = await requireAssetService(assetService).completeUpload(
        context.req.param("projectId"),
        context.req.param("uploadId"),
        user.id,
      );
      if (!asset)
        throw new DomainError("PROJECT_FORBIDDEN", "无权访问该项目", 403);
      return context.json(success(context, { asset }));
    },
  );

  app.get("/api/asset-versions/:versionId/download", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const download = await requireAssetService(assetService).createDownloadUrl(
      context.req.param("versionId"),
      user.id,
    );
    if (!download)
      throw new DomainError("ASSET_VERSION_NOT_FOUND", "找不到该素材版本", 404);
    return context.json(success(context, download));
  });

  app.get("/api/admin/credits/guard", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).creditGuard(user.id),
      ),
    );
  });

  app.patch("/api/admin/credits/guard", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = creditGuardInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setCreditGuard(
          user.id,
          input.videoMinimumPoints,
          context.get("requestId"),
        ),
      ),
    );
  });

  const inquiries = () => {
    if (!websiteInquiryService) throw new DomainError("INQUIRY_UNAVAILABLE", "咨询服务暂时不可用，请直接邮件联系", 503, true);
    return websiteInquiryService;
  };
  app.post("/api/website/inquiries", async (context) => {
    const input = z.object({
      id: z.string().uuid(),
      content: feedbackInput.shape.content,
      contact: z.string().trim().min(1).max(200),
      consent: z.literal(true),
    }).strict().parse(await readJson(context.req.raw));
    return context.json(success(context, await inquiries().submit(input, clientIp(context.req.raw))), 201);
  });
  app.get("/api/admin/website-inquiries", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    if (!publicUser(user, config).isAdmin) throw new DomainError("ADMIN_FORBIDDEN", "需要管理员权限", 403);
    const query = parseAdminQuery(context);
    return context.json(success(context, await inquiries().list(query.page, query.pageSize)));
  });
  app.patch("/api/admin/website-inquiries/:id", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    if (!publicUser(user, config).isAdmin) throw new DomainError("ADMIN_FORBIDDEN", "需要管理员权限", 403);
    const id = uuidParam.parse(context.req.param("id"));
    const input = z.object({ status: z.enum(["open", "closed"]), note: feedbackReplyInput.shape.content.or(z.literal("")) }).strict()
      .parse(await readJson(context.req.raw));
    return context.json(success(context, await inquiries().update(id, input, user.id, context.get("requestId"))));
  });

  app.post("/api/feedback", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const feedback = await requireOperationsService(
      operationsService,
    ).createFeedback(
      user.id,
      feedbackInput.parse(await readJson(context.req.raw)),
    );
    return context.json(success(context, { feedback }), 201);
  });

  app.get("/api/feedback", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).listFeedback(user.id),
      ),
    );
  });

  app.get("/api/feedback/unread", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).feedbackUnread(
          user.id,
        ),
      ),
    );
  });

  app.post("/api/feedback/read", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = feedbackReadInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).markFeedbackRead(
          user.id,
          input.readThrough,
        ),
      ),
    );
  });

  app.get("/api/admin/feedback", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).adminFeedback(
          user.id,
          parseAdminQuery(context),
        ),
      ),
    );
  });

  app.post("/api/admin/feedback/:feedbackId/replies", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const feedbackId = uuidParam.parse(context.req.param("feedbackId"));
    const input = feedbackReplyInput.parse(await readJson(context.req.raw));
    const result = await requireOperationsService(
      operationsService,
    ).replyFeedback(
      user.id,
      feedbackId,
      input.content,
      context.get("requestId"),
    );
    return context.json(success(context, { reply: result.reply }), 201);
  });

  app.patch("/api/admin/feedback/:feedbackId/status", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const feedbackId = uuidParam.parse(context.req.param("feedbackId"));
    const input = feedbackStatusInput.parse(await readJson(context.req.raw));
    return context.json(
      success(
        context,
        await requireOperationsService(operationsService).setFeedbackStatus(
          user.id,
          feedbackId,
          input.status,
          context.get("requestId"),
        ),
      ),
    );
  });

  app.get("/api/assets/storage-usage", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const service = requireAssetService(assetService);
    if (!service.getStorageUsage)
      throw new DomainError(
        "STORAGE_QUOTA_UNAVAILABLE",
        "存储额度暂时不可用",
        503,
        true,
      );
    return context.json(
      success(context, { usage: await service.getStorageUsage(user.id) }),
    );
  });

  app.post("/api/asset-versions/downloads", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const { versionIds } = assetVersionDownloadsSchema.parse(
      await readJson(context.req.raw),
    );
    const versions = await requireAssetService(assetService).createDownloadUrls(
      versionIds,
      user.id,
    );
    return context.json(success(context, { versions }));
  });

  app.on(
    ["GET", "HEAD"],
    "/api/media/asset-versions/:versionId",
    async (context) => {
      const user = await requireUser(context.req.raw, repository, config);
      const thumbnailValue = context.req.query("thumbnail");
      if (thumbnailValue !== undefined && thumbnailValue !== "1")
        throw new DomainError(
          "INVALID_MEDIA_VARIANT",
          "请求的素材版本无效",
          400,
        );
      const thumbnail = thumbnailValue === "1";
      const service = requireAssetService(assetService);
      if (context.req.header("x-media-authorize-only") === "1") {
        if (
          !(await service.authorizeMediaDownload(
            context.req.param("versionId"),
            user.id,
            thumbnail,
          ))
        )
          throw new DomainError("MEDIA_FORBIDDEN", "无权访问该素材版本", 403);
        return context.body(null, 204);
      }
      const range = context.req.header("range");
      if (range && !validMediaRange(range))
        throw new DomainError("INVALID_MEDIA_RANGE", "请求的素材范围无效", 416);
      const download = await service.openMediaDownload(
        context.req.param("versionId"),
        user.id,
        thumbnail,
        range,
      );
      if (!download)
        throw new DomainError(
          "ASSET_VERSION_NOT_FOUND",
          "找不到该素材版本",
          404,
        );
      context.header("cache-control", "private, no-cache");
      context.header("accept-ranges", download.acceptRanges || "bytes");
      context.header("content-type", download.mimeType);
      context.header("content-security-policy", MEDIA_SANDBOX_CSP);
      context.header("content-length", String(download.bytes));
      if (download.contentRange)
        context.header("content-range", download.contentRange);
      if (download.etag) context.header("etag", download.etag);
      if (download.lastModified)
        context.header("last-modified", download.lastModified);
      return context.body(download.body, download.status);
    },
  );

  app.patch("/api/assets/:assetId/current-version", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = setCurrentVersionSchema.parse(
      await readJson(context.req.raw),
    );
    const asset = await requireAssetService(assetService).setCurrentVersion(
      context.req.param("assetId"),
      input.versionId,
      user.id,
    );
    if (!asset) throw new DomainError("ASSET_NOT_FOUND", "找不到该素材", 404);
    return context.json(success(context, { asset }));
  });

  app.post("/api/assets/:assetId/trash", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const input = trashAssetSchema.parse(await readJson(context.req.raw));
    const asset = await requireAssetService(assetService).trash(
      context.req.param("assetId"),
      user.id,
      input.reason,
    );
    if (!asset) throw new DomainError("ASSET_NOT_FOUND", "找不到该素材", 404);
    return context.json(success(context, { asset }));
  });

  app.post("/api/assets/:assetId/restore", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    completeAssetUploadSchema.parse(await readJson(context.req.raw));
    const asset = await requireAssetService(assetService).restore(
      context.req.param("assetId"),
      user.id,
    );
    if (!asset) throw new DomainError("ASSET_NOT_FOUND", "找不到该素材", 404);
    return context.json(success(context, { asset }));
  });

  app.delete("/api/assets/:assetId", async (context) => {
    const user = await requireUser(context.req.raw, repository, config);
    const purge = await requireAssetService(assetService).purge(
      context.req.param("assetId"),
      user.id,
    );
    if (!purge) throw new DomainError("ASSET_NOT_FOUND", "找不到该素材", 404);
    return context.json(success(context, { purge }));
  });

  app.notFound((context) =>
    apiError(context, new DomainError("NOT_FOUND", "接口不存在", 404)),
  );
  if (autoCut) registerAutoCutRoutes(app, autoCut, request => requireUser(request, repository, config));
  if (nativeAgent) registerNativeAgentRoutes(app, nativeAgent, request => requireUser(request, repository, config));
  if (knowledgeService) {
    registerKnowledgeImportRoutes(app,knowledgeImports,request=>requireUser(request,repository,config));
    registerKnowledgeRoutes(app, knowledgeService, request => requireUser(request, repository, config));
    app.get('/api/features/knowledge',async c=>c.json(success(c,await knowledgeService.featureStatus((await requireUser(c.req.raw,repository,config)).id))));
    app.get('/api/admin/features/knowledge/users/:userId',async c=>{
      const admin=await requireUser(c.req.raw,repository,config);
      if(!publicUser(admin,config).isAdmin)throw new DomainError('ADMIN_FORBIDDEN','需要管理员权限',403);
      return c.json(success(c,await knowledgeService.featureStatus(uuidParam.parse(c.req.param('userId')))));
    });
    app.put('/api/admin/features/knowledge/users/:userId',async c=>{
      const admin=await requireUser(c.req.raw,repository,config);
      if(!publicUser(admin,config).isAdmin)throw new DomainError('ADMIN_FORBIDDEN','需要管理员权限',403);
      const input=z.object({enabled:z.boolean(),reason:z.string().trim().min(1).max(1000)}).strict().parse(await readJson(c.req.raw));
      return c.json(success(c,await knowledgeService.featureGrant(admin.id,uuidParam.parse(c.req.param('userId')),input.enabled,input.reason)));
    });
  }

  app.onError((error, context) => {
    if (error instanceof z.ZodError) {
      const fieldErrors = Object.fromEntries(
        error.issues.map((issue) => [
          issue.path.join(".") || "body",
          issue.message,
        ]),
      );
      return context.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "提交内容格式不正确",
            retryable: false,
            fieldErrors,
          },
          meta: { requestId: context.get("requestId") },
        },
        422,
      );
    }
    if (error instanceof SyntaxError)
      return apiError(
        context,
        new DomainError("INVALID_JSON", "请求内容不是有效 JSON", 400),
      );
    return apiError(
      context,
      error instanceof DomainError
        ? error
        : new DomainError("INTERNAL_ERROR", "服务暂时不可用", 500, true, {
            cause: error,
          }),
    );
  });

  return app;
}

function requireAssetService(service?: AssetServicePort) {
  if (!service)
    throw new DomainError(
      "ASSET_SERVICE_UNAVAILABLE",
      "素材服务暂时不可用",
      503,
      true,
    );
  return service;
}

function requireVirtualPortraitService(service?: VirtualPortraitServicePort) {
  if (!service)
    throw new DomainError(
      "VIRTUAL_PORTRAIT_SERVICE_UNAVAILABLE",
      "角色资产服务暂时不可用",
      503,
      true,
    );
  return service;
}

function requireJobService(service?: JobService) {
  if (!service)
    throw new DomainError(
      "JOB_SERVICE_UNAVAILABLE",
      "任务服务暂时不可用",
      503,
      true,
    );
  return service;
}

function requireCompositionService(service?: CompositionService) {
  if (!service)
    throw new DomainError(
      "COMPOSITION_SERVICE_UNAVAILABLE",
      "成片服务暂时不可用",
      503,
      true,
    );
  return service;
}

function requireModelGateway(service?: ModelGateway) {
  if (!service)
    throw new DomainError(
      "MODEL_SERVICE_UNAVAILABLE",
      "模型目录暂时不可用",
      503,
      true,
    );
  return service;
}

function requireOperationsService(service?: OperationsServicePort) {
  if (!service)
    throw new DomainError(
      "OPERATIONS_SERVICE_UNAVAILABLE",
      "运营服务暂时不可用",
      503,
      true,
    );
  return service;
}

function requireAttributionService(service?: ChannelAttributionService) {
  if (!service)
    throw new DomainError(
      "ATTRIBUTION_UNAVAILABLE",
      "渠道归因服务暂时不可用",
      503,
      true,
    );
  return service;
}

function requireTextWorkbenchService(service?: TextWorkbenchService) {
  if (!service)
    throw new DomainError(
      "TEXT_WORKBENCH_UNAVAILABLE",
      "文本工作台暂时不可用",
      503,
      true,
    );
  return service;
}

const emailSchema = z
  .string()
  .trim()
  .email("请输入有效邮箱")
  .max(254, "邮箱过长");
const phoneSchema = z
  .string()
  .trim()
  .regex(/^(?:\+?86)?1[3-9]\d{9}$/, "请输入有效的中国大陆手机号");
const verificationSendInput = z.object({ purpose: z.enum(["register", "login"]) });
const verifiedLoginInput = z.object({ code: z.string().trim().regex(/^\d{6}$/, "请输入 6 位验证码") });
const passwordSchema = z
  .string()
  .min(passwordPolicy.minLength, `密码至少 ${passwordPolicy.minLength} 位`)
  .max(passwordPolicy.maxLength, `密码最多 ${passwordPolicy.maxLength} 位`);
const verifiedRegisterInput = z.object({
  code: z.string().trim().regex(/^\d{6}$/, "请输入 6 位验证码"),
  password: passwordSchema,
  inviteCode: z.string().trim().toUpperCase().max(40).optional(),
  deviceId: z.string().trim().min(16).max(200).optional(),
});
const registerInput = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    verificationCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/)
      .optional(),
    inviteCode: z.string().trim().toUpperCase().max(40).optional(),
    deviceId: z.string().trim().min(16).max(200).optional(),
  })
  .strict();
const emailVerificationRequestInput = z.object({ email: emailSchema }).strict();
const passwordResetInput = z
  .object({
    email: emailSchema,
    verificationCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/),
    newPassword: passwordSchema,
  })
  .strict();
const passwordChangeInput = z
  .object({
    currentPassword: z
      .string()
      .min(1, "请输入当前密码")
      .max(passwordPolicy.maxLength, "密码过长"),
    newPassword: passwordSchema,
  })
  .strict();
const loginInput = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(1, "请输入密码")
      .max(passwordPolicy.maxLength, "密码过长"),
  })
  .strict();
const passwordLoginInput = z.object({
  channel: z.enum(["phone", "email"]),
  account: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(passwordPolicy.maxLength),
}).strict();
const projectName = z
  .string()
  .trim()
  .min(1, "请输入项目名称")
  .max(100, "项目名称最多 100 个字符");
const projectDescription = z
  .string()
  .trim()
  .max(1000, "项目说明最多 1000 个字符");
const projectCreateInput = z
  .object({ name: projectName, description: projectDescription.default("") })
  .strict();
const projectUpdateInput = z
  .object({
    name: projectName.optional(),
    description: projectDescription.optional(),
  })
  .strict()
  .refine(
    (input) => input.name !== undefined || input.description !== undefined,
    { message: "至少提交一个要修改的字段" },
  );
const positiveInteger = z.coerce.number().int().min(1);
const restoreInput = z
  .object({ expectedRevision: z.number().int().min(0) })
  .strict();
const migrationInput = z
  .object({ migrationKey: z.string().min(8).max(200) })
  .catchall(z.unknown());
const textWorkbenchMode = z.enum([
  "chat",
  "prompt",
  "script",
  "storyboard",
  "seedance",
]);
const textConversationCreateInput = z
  .object({
    title: z.string().trim().min(1).max(100).optional(),
    mode: textWorkbenchMode.default("chat"),
    modelId: z.string().trim().min(1).max(200),
  })
  .strict();
const uuidParam = z.string().uuid();
const attributionKind = z.enum(["channel", "campaign", "batch", "invite"]);
const adminStatusInput = z
  .object({
    status: z.enum(["active", "disabled"]),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
const adminRoleInput = z.object({ isAdmin: z.boolean() }).strict();
const creditPricingInput = z
  .object({
    usdCnyRate: z
      .string()
      .trim()
      .max(32)
      .regex(/^\d+(?:\.\d{1,8})?$/),
  })
  .strict();
const creditGuardInput = z
  .object({
    videoMinimumPoints: z.number().int().positive().max(1_000_000_000),
  })
  .strict();
const creditGrantInput = z
  .object({
    credits: z.number().int().positive().max(1_000_000_000),
    source: z.enum(["purchase", "promotion", "compensation"]),
    note: z.string().trim().min(1).max(500),
    expiresAt: z.string().datetime().optional(),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
const managedProviderId = z.enum([
  "token360",
  "runninghub",
  "runninghub_global",
  "volcengine_ark",
  "wangsu",
  "tiangang",
]);
const managedProviderInput = z
  .object({ providerId: managedProviderId })
  .strict();
const modelEnabledInput = z.object({ enabled: z.boolean() }).strict();
const directorSettingsInput = z
  .object({
    enabled: z.boolean(),
    modelId: z.string().trim().min(1).max(200).nullable(),
  })
  .strict();
const paymentAccessInput = z
  .object({ publicRechargeEnabled: z.boolean() })
  .strict();
const feedbackInput = z
  .object({
    category: z.enum(["problem", "suggestion"]),
    content: z.string().trim().min(2).max(2000),
    contact: z.string().trim().max(200).optional(),
    pagePath: z.string().trim().max(500).optional(),
  })
  .strict();
const feedbackReplyInput = z
  .object({
    content: z.string().trim().min(1).max(2000),
  })
  .strict();
const feedbackReadInput = z
  .object({
    readThrough: z.string().datetime({ offset: true }),
  })
  .strict();
const feedbackStatusInput = z
  .object({
    status: z.enum(["open", "replied", "closed"]),
  })
  .strict();
const adminOverviewQueryInput = z
  .object({
    dateFrom: z.string().date().optional(),
    dateTo: z.string().date().optional(),
  })
  .refine(
    ({ dateFrom, dateTo }) => !dateFrom || !dateTo || dateFrom <= dateTo,
    { message: "开始日期不能晚于结束日期" },
  )
  .refine(
    ({ dateFrom, dateTo }) =>
      !dateFrom ||
      !dateTo ||
      (new Date(`${dateTo}T00:00:00Z`).getTime() -
        new Date(`${dateFrom}T00:00:00Z`).getTime()) /
        86_400_000 <=
        365,
    { message: "统计范围最多为 366 天" },
  );
const adminQueryInput = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(200).optional(),
  status: z.string().trim().max(50).optional(),
  category: z.string().trim().max(50).optional(),
  userId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  modelId: z.string().trim().max(200).optional(),
  capability: z.string().trim().max(50).optional(),
  isAdmin: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  createdFrom: z.string().date().optional(),
  createdTo: z.string().date().optional(),
});

function parseAdminQuery(context: Context<AppEnv>) {
  return adminQueryInput.parse(context.req.query());
}
const textConversationUpdateInput = textConversationCreateInput
  .partial()
  .refine((input) => Object.keys(input).length > 0, {
    message: "至少提交一个要修改的字段",
  });
const textMessageGenerateInput = z
  .object({
    content: z.string().trim().min(1).max(TEXT_WORKBENCH_INPUT_LIMIT_CHARS),
    modelId: z.string().trim().min(1).max(200),
    mode: textWorkbenchMode.default("chat"),
    reasoningEffort: z
      .enum(["none", "minimal", "low", "medium", "high", "xhigh"])
      .optional(),
  })
  .strict();

async function issueSession(
  context: Context<AppEnv>,
  repository: PlatformRepository,
  config: ApiConfig,
  userId: string,
) {
  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + config.sessionDays * 86_400_000);
  await repository.createSession(userId, hashSessionToken(token), expiresAt);
  await repository.markLogin?.(userId);
  setCookie(context, config.cookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "Lax",
    path: "/",
    expires: expiresAt,
  });
  return expiresAt;
}

async function requireUser(
  request: Request,
  repository: PlatformRepository,
  config: ApiConfig,
) {
  const cookie = request.headers.get("cookie") || "";
  const token = readCookie(cookie, config.cookieName);
  if (!token) throw new DomainError("UNAUTHENTICATED", "请先登录", 401);
  const user = await repository.findUserBySession(
    hashSessionToken(token),
    new Date(),
  );
  if (!user)
    throw new DomainError("UNAUTHENTICATED", "登录已失效，请重新登录", 401);
  return user;
}

function readCookie(cookieHeader: string, name: string) {
  return cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function clientIp(request: Request) {
  return trustedClientIps.get(request) || "unknown";
}

function clientIpOrNull(request: Request) {
  const value = clientIp(request);
  return value !== "unknown" && isIP(value) ? value : null;
}

function invalidRegistrationCode() {
  return new DomainError(
    "INVALID_VERIFICATION_CODE",
    "请输入 6 位邮箱验证码",
    422,
  );
}

function invalidVerificationCode() {
  return new DomainError(
    "INVALID_VERIFICATION_CODE",
    "验证码无效或已过期，请重新获取",
    422,
  );
}

function validMediaRange(value: string) {
  const match = value.match(/^bytes=(\d*)-(\d*)$/);
  return Boolean(match && (match[1] || match[2]));
}

function success<T>(context: Context<AppEnv>, data: T) {
  return { data, meta: { requestId: context.get("requestId") } };
}

function apiError(context: Context<AppEnv>, error: DomainError) {
  const retryAfter = error.details?.retryAfterSeconds;
  if (error.status === 429 && typeof retryAfter === "number" && Number.isFinite(retryAfter))
    context.header("retry-after", String(Math.max(1, Math.ceil(retryAfter))));
  return context.json(
    {
      error: {
        code: error.code,
        message: error.message,
        retryable: error.retryable,
        ...(error.details ? { details: error.details } : {}),
      },
      meta: { requestId: context.get("requestId") },
    },
    error.status,
  );
}

function publicUser(
  user: PlatformUser & { passwordHash?: string | null },
  config: ApiConfig,
): PlatformUser {
  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    isAdmin:
      Boolean(user.isAdmin) ||
      Boolean(
        user.email && config.operations?.adminEmails.includes(user.email.toLowerCase()),
      ),
    accountStatus: user.accountStatus || "active",
  };
}

function normalizePhone(value: string) {
  const digits = value.replace(/[\s-]/g, "").replace(/^\+?86/, "");
  if (!/^1[3-9]\d{9}$/.test(digits))
    throw new DomainError("INVALID_PHONE", "手机号格式不正确", 422);
  return `+86${digits}`;
}

function isUnsafeMethod(method: string) {
  return !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

function isTrustedRequest(request: Request, trustedOrigins: string[]) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  if (trustedOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function readJson(request: Request) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json"))
    throw new DomainError("UNSUPPORTED_MEDIA_TYPE", "请使用 JSON 提交", 415);
  return request.json();
}
