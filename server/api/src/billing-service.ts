import { pinhaozhanJson, pinhaozhanReceipt } from "./pinhaozhan.js";
import type { Pool, PoolClient } from "pg";

import type { ProviderConfig } from "./config.js";
import type { CreditService } from "./credit-service.js";
import { DomainError } from "./domain.js";
import { hasUnconfirmedSubmission } from "./provider-submission.js";
import type { ManualBillingResolutionInput } from "./operations-contract.js";
import { volcengineArkAmount } from "./volcengine-ark-pricing.js";
import { wangsuAmount } from "./wangsu-pricing.js";
import { tiangangAmount } from "./tiangang-pricing.js";

const TERMINAL_JOB_STATUSES = ["completed", "failed", "cancelled", "billing_pending"];
const RECONCILE_DELAYS_SECONDS = [30, 120, 300, 900];
const MAX_RECONCILE_AGE_MS = 24 * 60 * 60 * 1_000;
const FAILED_WITHOUT_PROVIDER_REVIEW_MS = 60 * 60 * 1_000;

export type BillingRuleSnapshot = {
  ruleId: string;
  ruleKey: string;
  version: number;
  provider: string;
  modelPattern: string;
  matchType: "exact" | "contains";
  discountRate: string;
  priority: number;
  capturedAt: string;
};

export class BillingService {
  constructor(
    private readonly pool: Pool,
    private readonly config: ProviderConfig,
    private readonly credits?: CreditService,
    private readonly pinhaozhan?: ProviderConfig,
  ) {}

  /** Read-only: a supplier charge is not proof that the generated result was received. */
  async inspectPinhaozhanReceipt(jobId: string, signal: AbortSignal) {
    const job = (await this.pool.query("select * from generation_jobs where id=$1", [jobId])).rows[0];
    if (!job || job.provider !== "pinhaozhan" || !this.pinhaozhan?.apiKey)
      return { message: "该请求暂无可自动查询的供应商账单，任务与积分预留保持不变。" };
    const logs = await pinhaozhanJson(this.pinhaozhan, "/api/log/token", true, signal);
    if (logs.success !== true || !Array.isArray(logs.data))
      throw new DomainError("AGENT_BILLING_UNCONFIRMED", "供应商账单查询失败，任务与积分预留保持不变。", 409);
    // Never match other requests by timestamps, amount, token estimates or model alone.
    const trace = String(job.billing_trace_id || "");
    if (!trace || trace === jobId)
      return { message: "已查询供应商账单，但原请求未保存供应商编号，无法可靠关联扣费记录。需管理员核对原请求；未重发模型、未改变积分预留。" };
    const matches = logs.data.filter((row: Record<string, unknown>) => row.request_id === trace);
    if (matches.length !== 1)
      return { message: "原请求账单尚未唯一匹配，不能认定免费或重新生成。任务与积分预留保持不变。" };
    const row = matches[0];
    // Independently validate receipt identity, model, token counts and quota structure.
    const usage = asRecord(job.billing_meter_usage);
    const receipt = pinhaozhanReceipt(logs, trace, usage.prompt_tokens ?? row.prompt_tokens, usage.completion_tokens ?? row.completion_tokens);
    if (job.billing_status === "settled")
      return { message: "已查到原请求账单，积分已结算；继续检查本地结果回执，不会重复扣费或重新生成。" };
    return { message: `已查到原请求扣费账单（输入${receipt.promptTokens}、输出${receipt.completionTokens} Token），但结果或结算尚未完整核验。保留任务与积分预留，不会自动重发。` };
  }

  async resolveRuleSnapshot(
    provider: string,
    modelId: string,
    client: Pool | PoolClient = this.pool,
  ): Promise<BillingRuleSnapshot | null> {
    const result = await client.query(
      `select * from (
         select distinct on(rule_key) id,rule_key,version,provider,model_pattern,match_type,discount_rate::text,priority,enabled,created_at
         from provider_billing_rules order by rule_key,version desc
       ) current_rules
       where provider=$1 and enabled=true
       order by priority desc,version desc,created_at desc`,
      [provider],
    );
    const lowerModelId = modelId.toLowerCase();
    const normalizedModelId = normalizeModelMatch(modelId);
    const row = result.rows.find((candidate) => {
      const rawPattern = String(candidate.model_pattern).toLowerCase();
      return candidate.match_type === "exact"
        ? lowerModelId === rawPattern
        : normalizedModelId.includes(normalizeModelMatch(rawPattern));
    });
    return row
      ? {
          ruleId: String(row.id),
          ruleKey: String(row.rule_key),
          version: Number(row.version),
          provider: String(row.provider),
          modelPattern: String(row.model_pattern),
          matchType: row.match_type as "exact" | "contains",
          discountRate: String(row.discount_rate),
          priority: Number(row.priority),
          capturedAt: new Date().toISOString(),
        }
      : null;
  }

  async recordTrace(
    jobId: string,
    traceId?: string,
    usage?: Record<string, unknown>,
  ) {
    const effectiveTrace = traceId || jobId;
    await this.pool.query(
      `update generation_jobs set billing_trace_id=$2,
        billing_status='pending',
        billing_next_check_at=coalesce(billing_next_check_at,now()),
        billing_meter_usage=billing_meter_usage||$3::jsonb,updated_at=now()
       where id=$1`,
      [jobId, effectiveTrace, JSON.stringify(usage || {})],
    );
  }

  async recordMeterUsage(jobId: string, usage?: Record<string, unknown>) {
    if (!usage || !Object.keys(usage).length) return;
    await this.pool.query(
      `update generation_jobs set billing_meter_usage=billing_meter_usage||$2::jsonb,updated_at=now()
       where id=$1`,
      [jobId, JSON.stringify(usage)],
    );
  }

  async resolveManualReview(
    jobId: string,
    input: ManualBillingResolutionInput,
  ) {
    const claimed = await this.pool.query(
      `update generation_jobs set billing_status='reconciling',billing_error=null,billing_last_checked_at=now(),updated_at=now()
       where id=$1 and status='failed' and provider='token360' and provider_job_id is not null
         and billing_status='mismatch'
       returning *`,
      [jobId],
    );
    const job = claimed.rows[0];
    if (!job) {
      const existing = await this.pool.query(
        "select status,billing_status,provider_job_id from generation_jobs where id=$1",
        [jobId],
      );
      if (!existing.rows[0])
        throw new DomainError("BILLING_JOB_NOT_FOUND", "找不到该任务", 404);
      throw new DomainError(
        "MANUAL_BILLING_REVIEW_INVALID",
        "该任务已处理或不符合人工核验条件，请刷新后重试",
        409,
      );
    }

    try {
      const existingUsage = (
        await this.pool.query(
          "select credit_status,credit_points from generation_usage where job_id=$1",
          [jobId],
        )
      ).rows[0];
      if (
        existingUsage &&
        ["charged", "free", "historical"].includes(
          String(existingUsage.credit_status),
        )
      ) {
        await this.pool.query(
          `update generation_jobs set billing_status='settled',billing_error=null,
           billing_next_check_at=null,billing_last_checked_at=now(),updated_at=now() where id=$1`,
          [jobId],
        );
        return {
          status: "settled",
          points: String(existingUsage.credit_points || "0"),
          recovered: true,
        };
      }
      if (input.resolution === "not_billed") {
        if (!this.credits)
          throw new DomainError("CREDITS_DISABLED", "积分服务尚未启用", 503);
        if (BigInt(String(job.credits_due || 0)) > 0n)
          throw new DomainError(
            "MANUAL_BILLING_HAS_CREDIT_DEBT",
            "该任务存在待补积分，不能标记为未扣费",
            409,
          );
        const released = await this.credits.closeTerminalWithoutCharge(jobId);
        if (!released && BigInt(String(job.credits_reserved || 0)) > 0n)
          throw new DomainError(
            "MANUAL_BILLING_RELEASE_FAILED",
            "冻结积分释放失败，请刷新任务状态后重试",
            409,
          );
        await this.pool.query(
          `update generation_usage set status='manual_not_billed',billed=false,credit_status='unavailable',
           amount_base=null,amount_final=null,total_amount=null,wallet_amount=null,voucher_amount=null,price=null,
           currency=null,usage=usage||$2::jsonb,reconciled_at=now(),updated_at=now()
           where job_id=$1 and credit_status not in ('charged','free','historical')`,
          [
            jobId,
            JSON.stringify({
              manual_review: true,
              manual_review_resolution: "not_billed",
              manual_review_note: input.note,
            }),
          ],
        );
        await this.pool.query(
          `update generation_jobs set billing_status='not_billed',billing_error=null,
           billing_next_check_at=null,billing_last_checked_at=now(),updated_at=now() where id=$1`,
          [jobId],
        );
        return { status: "not_billed", released };
      }

      if (!this.credits)
        throw new DomainError("CREDITS_DISABLED", "积分服务尚未启用", 503);
      const billingRequestId = `manual:${jobId}`;
      const providerRequestId = String(job.provider_job_id);
      await this.pool.query(
        `insert into generation_usage(job_id,project_id,user_id,billing_request_id,provider,model_id,capability,status,billed,credit_status,
          amount_final,total_amount,currency,provider_request_id,usage,reconciled_at,updated_at)
         values($1,$2,$3,$4,$5,$6,$7,'manual_confirmed',true,'manual_settling',$8,$8,$9,$10,$11::jsonb,now(),now())
         on conflict(job_id) do update set billing_request_id=excluded.billing_request_id,status=excluded.status,billed=true,
          credit_status=case when generation_usage.credit_status in ('charged','free','historical') then generation_usage.credit_status else 'manual_settling' end,
          amount_final=excluded.amount_final,total_amount=excluded.total_amount,currency=excluded.currency,
          provider_request_id=excluded.provider_request_id,usage=excluded.usage,reconciled_at=now(),updated_at=now()`,
        [
          job.id,
          job.project_id,
          job.created_by,
          billingRequestId,
          job.provider,
          job.model_id,
          job.capability,
          input.amount,
          input.currency,
          providerRequestId,
          JSON.stringify({
            manual_review: true,
            manual_review_note: input.note,
            provider_job_id: providerRequestId,
          }),
        ],
      );
      const settlement = await this.credits.settleUsage(jobId, {
        rejectInsufficient: true,
      });
      if (!["charged", "free"].includes(String(settlement.status)))
        throw new DomainError(
          "MANUAL_BILLING_SETTLEMENT_FAILED",
          settlement.status === "pending_rate"
            ? "尚未配置 USD/CNY 结算汇率，无法完成扣费"
            : "积分结算未完成，请检查计费配置后重试",
          409,
        );
      await this.pool.query(
        `update generation_jobs set billing_status='settled',billing_error=null,
         billing_next_check_at=null,billing_last_checked_at=now(),updated_at=now() where id=$1`,
        [jobId],
      );
      return {
        status: "settled",
        points: String(settlement.points || "0"),
        amount: input.amount,
        currency: input.currency,
      };
    } catch (error) {
      await this.pool.query(
        `update generation_usage set credit_status='manual_review',updated_at=now()
         where job_id=$1 and credit_status in ('manual_settling','pending','pending_rate','pending_currency','unsupported_currency','unavailable')`,
        [jobId],
      );
      await this.pool.query(
        `update generation_jobs set billing_status='mismatch',
         billing_error='生成失败且存在供应商任务号，等待人工核验',billing_next_check_at=null,updated_at=now()
         where id=$1 and billing_status='reconciling'`,
        [jobId],
      );
      throw error;
    }
  }

  async finalizeProviderUsage(jobId: string) {
    const result = await this.pool.query(
      "select * from generation_jobs where id=$1",
      [jobId],
    );
    const job = result.rows[0];
    if (!job) return { status: "missing" };
    if(hasUnconfirmedSubmission(job)){
      await this.pool.query("update generation_jobs set billing_status='manual_review',billing_error='供应商提交状态不明，保留账单与预留等待核验',billing_next_check_at=null where id=$1",[jobId]);
      return {status:'manual_review'};
    }
    if (job.provider === "token360" && job.status === "failed") {
      if (job.provider_job_id) return this.finishManualReview(jobId);
      return this.reviewFailedWithoutProviderJob(job);
    }
    if (job.provider === "pinhaozhan") return this.settlePinhaozhan(job);
    if (!isDirectMeteredProvider(job.provider))
      return { status: String(job.billing_status || "pending") };
    return this.settleDirectProvider(job);
  }

  async runDue(limit = 20) {
    const due = await this.pool.query(
      `select id from generation_jobs where status=any($1::text[]) and billing_trace_id is not null
        and (billing_status in ('pending','reconciling') or (billing_status='mismatch' and billing_next_check_at is not null))
        and coalesce(billing_next_check_at,now())<=now()
        order by coalesce(billing_next_check_at,created_at),created_at limit $2`,
      [TERMINAL_JOB_STATUSES, limit],
    );
    for (const row of due.rows) await this.reconcileJob(String(row.id));
    await this.credits?.runPending(limit);
    return due.rowCount || 0;
  }

  async reconcileJob(jobId: string, force = false) {
    const claimed = await this.pool.query(
      `update generation_jobs set billing_status='reconciling',billing_last_checked_at=now(),
        billing_attempt_count=billing_attempt_count+1,billing_started_at=coalesce(billing_started_at,now()),
        billing_next_check_at=now()+interval '5 minutes',updated_at=now()
       where id=$1 and billing_trace_id is not null
         and ($2::boolean or (
           (billing_status in ('pending','reconciling') or (billing_status='mismatch' and billing_next_check_at is not null))
           and coalesce(billing_next_check_at,now())<=now()
         )) returning *`,
      [jobId, force],
    );
    const job = claimed.rows[0];
    if (!job) {
      const existing = await this.pool.query(
        "select id,billing_status from generation_jobs where id=$1",
        [jobId],
      );
      if (existing.rows[0])
        return { status: String(existing.rows[0].billing_status) };
      throw new DomainError("BILLING_JOB_NOT_FOUND", "找不到可对账任务", 404);
    }
    if (job.provider === "pinhaozhan") return this.settlePinhaozhan(job);
    if (isDirectMeteredProvider(job.provider))
      return this.settleDirectProvider(job);
    if (job.provider !== "token360") {
      await this.finishUnavailable(jobId, "外部渠道无法进行 Token360 对账");
      return { status: "unavailable" };
    }
    try {
      const response = await fetch(
        `${this.config.baseUrl}/v1/billing/requests/${encodeURIComponent(String(job.billing_trace_id))}`,
        {
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            Accept: "application/json",
          },
        },
      );
      if (!response.ok && response.status !== 404) {
        await this.markFailed(jobId, `账单接口返回 HTTP ${response.status}`);
        return { status: "failed" };
      }
      const envelope =
        response.status === 404 ? {} : asRecord(await response.json());
      if (response.status === 404 || integerValue(envelope.code) === 404)
        return isManualReviewJob(job)
          ? this.finishManualReview(jobId)
          : isFailedWithoutProviderJob(job)
            ? this.reviewFailedWithoutProviderJob(job)
            : this.reschedule(job);
      const data = asRecord(envelope.data || envelope);
      const requestId =
        stringValue(data.request_id) || String(job.billing_trace_id);
      const usage = {
        ...asRecord(job.billing_meter_usage),
        ...asRecord(data.usage),
      };
      const billed = booleanValue(data.billed);
      const amountFinal = decimalValue(data.amount_final);
      const totalAmount = decimalValue(data.total_amount);
      const currency = stringValue(data.currency)?.toUpperCase();
      if (
        billed !== true ||
        !currency ||
        (amountFinal === null && totalAmount === null)
      ) {
        return isManualReviewJob(job)
          ? this.finishManualReview(jobId)
          : isFailedWithoutProviderJob(job)
            ? this.reviewFailedWithoutProviderJob(job)
            : this.reschedule(job);
      }
      await this.pool.query(
        `insert into generation_usage(job_id,project_id,user_id,billing_request_id,provider,model_id,capability,status,billed,credit_status,
          prompt_tokens,completion_tokens,input_tokens,output_tokens,total_tokens,generated_images,audio_duration_seconds,
          video_duration_seconds,requested_seconds,amount_base,amount_final,total_amount,wallet_amount,voucher_amount,price,
          currency,provider_request_id,usage,reconciled_at,updated_at)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,now(),now())
         on conflict(job_id) do update set billing_request_id=excluded.billing_request_id,status=excluded.status,billed=excluded.billed,
          credit_status=case when generation_usage.credit_status in ('charged','free','historical','payment_required') then generation_usage.credit_status else 'pending' end,
          prompt_tokens=excluded.prompt_tokens,completion_tokens=excluded.completion_tokens,input_tokens=excluded.input_tokens,
          output_tokens=excluded.output_tokens,total_tokens=excluded.total_tokens,generated_images=excluded.generated_images,
          audio_duration_seconds=excluded.audio_duration_seconds,video_duration_seconds=excluded.video_duration_seconds,
          requested_seconds=excluded.requested_seconds,amount_base=excluded.amount_base,amount_final=excluded.amount_final,
          total_amount=excluded.total_amount,wallet_amount=excluded.wallet_amount,voucher_amount=excluded.voucher_amount,
          price=excluded.price,currency=excluded.currency,provider_request_id=excluded.provider_request_id,usage=excluded.usage,
          reconciled_at=now(),updated_at=now()`,
        [
          job.id,
          job.project_id,
          job.created_by,
          requestId,
          job.provider,
          job.model_id,
          job.capability,
          stringValue(data.bill_record_status) || stringValue(data.status),
          billed,
          integerValue(usage.prompt_tokens),
          integerValue(usage.completion_tokens),
          integerValue(usage.input_tokens),
          integerValue(usage.output_tokens),
          integerValue(usage.total_tokens),
          integerValue(
            usage.generated_images ||
              usage.image_count ||
              (job.capability === "image" ? usage.sample_count : undefined),
          ),
          decimalValue(
            usage.audio_duration_seconds ||
              (job.capability === "audio" ? usage.seconds : undefined),
          ),
          decimalValue(
            usage.video_duration_seconds ||
              (job.capability === "video" ? usage.seconds : undefined),
          ),
          decimalValue(usage.requested_seconds),
          decimalValue(data.amount_base),
          amountFinal,
          totalAmount,
          decimalValue(data.wallet_amount),
          decimalValue(data.voucher_amount),
          decimalValue(data.price),
          currency,
          stringValue(usage.provider_request_id) || stringValue(data.id),
          JSON.stringify(usage),
        ],
      );
      await this.pool.query(
        "update generation_jobs set billing_status=$2,billing_error=null,billing_next_check_at=null,billing_last_checked_at=now(),updated_at=now() where id=$1",
        [jobId, "settled"],
      );
      await this.credits?.settleUsage(jobId).catch(() => undefined);
      return { status: "settled", requestId };
    } catch (error) {
      await this.markFailed(
        jobId,
        error instanceof Error ? error.message : "账单对账失败",
      );
      return { status: "failed" };
    }
  }

  private async reschedule(job: Record<string, unknown>) {
    const started =
      dateValue(job.billing_started_at) ||
      dateValue(job.finished_at) ||
      new Date();
    if (Date.now() - started.getTime() >= MAX_RECONCILE_AGE_MS) {
      await this.credits?.closeTerminalWithoutCharge(String(job.id));
      await this.pool.query(
        "update generation_jobs set billing_status='not_billed',billing_error='24 小时内未查询到账单',billing_next_check_at=null,updated_at=now() where id=$1",
        [job.id],
      );
      return { status: "not_billed" };
    }
    const attempt = Number(job.billing_attempt_count || 1);
    const delay = RECONCILE_DELAYS_SECONDS[Math.max(0, attempt - 1)] || 3600;
    await this.pool.query(
      `update generation_jobs set billing_status='pending',
        billing_error=null,billing_next_check_at=now()+($2::text||' seconds')::interval,updated_at=now() where id=$1`,
      [job.id, delay],
    );
    return { status: "pending", retryAfterSeconds: delay };
  }

  private async finishManualReview(jobId: string) {
    await this.pool.query(
      "update generation_jobs set billing_status='mismatch',billing_error='生成失败且存在供应商任务号，等待人工核验',billing_next_check_at=null,updated_at=now() where id=$1",
      [jobId],
    );
    return { status: "mismatch" };
  }

  private async reviewFailedWithoutProviderJob(job: Record<string, unknown>) {
    if(hasUnconfirmedSubmission(job)){
      await this.pool.query("update generation_jobs set billing_status='manual_review',billing_error='供应商提交未确认，不推断为免费',billing_next_check_at=null where id=$1",[job.id]);
      return {status:'manual_review'};
    }
    const finishedAt =
      dateValue(job.finished_at) || dateValue(job.updated_at) || new Date();
    const remainingMs =
      finishedAt.getTime() + FAILED_WITHOUT_PROVIDER_REVIEW_MS - Date.now();
    if (remainingMs > 0) {
      const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1_000));
      await this.pool.query(
        `update generation_jobs set billing_status='pending',
          billing_error='生成失败且未创建供应商任务，1 小时后确认账单',
          billing_next_check_at=now()+($2::text||' seconds')::interval,updated_at=now() where id=$1`,
        [job.id, retryAfterSeconds],
      );
      return { status: "pending", retryAfterSeconds };
    }
    await this.credits?.closeTerminalWithoutCharge(String(job.id));
    await this.pool.query(
      "update generation_jobs set billing_status='not_billed',billing_error='生成失败且 1 小时内未发现供应商任务或账单',billing_next_check_at=null,updated_at=now() where id=$1",
      [job.id],
    );
    return { status: "not_billed" };
  }

  private async markFailed(jobId: string, message: string) {
    await this.pool.query(
      "update generation_jobs set billing_status='failed',billing_error=$2,billing_next_check_at=null,updated_at=now() where id=$1",
      [jobId, sanitize(message)],
    );
  }

  private async settlePinhaozhan(job: Record<string, unknown>) {
    try {
      if (hasUnconfirmedSubmission(job)) throw new Error("unknown submission");
      const usage = asRecord(job.billing_meter_usage);
      if (usage.billable === false && job.provider_submission_state === "rejected") {
        return this.settleDirectProvider({ ...job, billing_meter_usage: { ...usage, consume_money: "0", currency: "USD" } });
      }
      if (!this.pinhaozhan?.apiKey) throw new Error("unconfigured");
      const logs = await pinhaozhanJson(this.pinhaozhan, "/api/log/token", true);
      const receipt = pinhaozhanReceipt(logs, String(job.billing_trace_id || ""), usage.prompt_tokens, usage.completion_tokens);
      return this.settleDirectProvider({ ...job, billing_meter_usage: { ...usage, consume_money: receipt.amountUsd, currency: "USD", billing_amount_source: "new_api_request_quota", provider_request_id: receipt.requestId, provider_quota: receipt.quota } });
    } catch {
      await this.pool.query("update generation_jobs set billing_status='manual_review',billing_error='拼好站账单身份或用量未确认，保留预留且不自动重试推理',billing_next_check_at=null,updated_at=now() where id=$1", [job.id]);
      return { status: "manual_review" };
    }
  }

  private async settleDirectProvider(job: Record<string, unknown>) {
    const usage = asRecord(job.billing_meter_usage);
    const compiled = asRecord(job.compiled_request);
    const providerPaidAmount = isArkMeteredProvider(job.provider)
      ? (job.provider === "tiangang" ? tiangangAmount : job.provider === "wangsu" ? wangsuAmount : volcengineArkAmount)({
          upstreamModel: stringValue(compiled.upstreamModel) || "",
          capability: String(job.capability || ""),
          usage,
          parameters: asRecord(job.parameters),
          inputSnapshot: asRecord(job.input_snapshot),
          createdAt: job.created_at instanceof Date
            ? job.created_at
            : stringValue(job.created_at),
        })
      : decimalValue(usage.third_party_consume_money) ||
        decimalValue(usage.consume_money);
    if (["wangsu", "tiangang"].includes(String(job.provider)) && providerPaidAmount === null)
      return this.reviewMeteredUsage(String(job.id), job.provider === "tiangang" ? "天罡智算" : "网宿");
    const currency = job.provider === "wangsu"
      ? (job.capability === "image" ? "USD" : "CNY")
      : ["runninghub_global", "pinhaozhan"].includes(String(job.provider)) && stringValue(usage.currency)?.toUpperCase() === "USD" ? "USD" : "CNY";
    const ruleSnapshot = billingRuleSnapshot(job.billing_rule_snapshot);
    const originalAmount = isRunningHubProvider(job.provider)
      ? runningHubOriginalAmount(ruleSnapshot, providerPaidAmount)
      : providerPaidAmount;
    const normalizedUsage = isArkMeteredProvider(job.provider) && providerPaidAmount !== null
      ? {
          ...usage,
          third_party_consume_money: providerPaidAmount,
          billing_amount_source: job.provider === "tiangang" ? "tiangang_public_direct_2026-11-26" : job.provider === "wangsu" ? "wangsu_model_catalog" : "volcengine_official_list_price_2026-10-01",
          ...(["wangsu", "tiangang"].includes(String(job.provider)) ? { currency } : {}),
        }
      : providerPaidAmount !== null && originalAmount !== providerPaidAmount
        ? {
            ...usage,
            provider_paid_amount: providerPaidAmount,
            original_amount: originalAmount,
            billing_rule_snapshot: ruleSnapshot,
            billing_discount_rate: ruleSnapshot?.discountRate,
            billing_amount_source: "versioned_rule_snapshot",
          }
        : usage;
    const promptTokens = integerValue(usage.prompt_tokens ?? (job.provider === "wangsu" ? usage.input_tokens : undefined));
    const completionTokens = integerValue(usage.completion_tokens ?? (job.provider === "wangsu" ? usage.output_tokens : undefined));
    const totalTokens = integerValue(usage.total_tokens);
    const billingSeconds = decimalValue(usage.billing_seconds);
    const consumedCoins = decimalValue(usage.consume_coins);
    if (
      providerPaidAmount === null &&
      promptTokens === null &&
      completionTokens === null &&
      totalTokens === null &&
      billingSeconds === null &&
      consumedCoins === null
    ) {
      await this.finishUnavailable(
        String(job.id),
        isArkMeteredProvider(job.provider)
          ? "火山方舟终态未返回可计算的实际用量"
          : "海马云终态未返回可记录的实际用量",
      );
      return { status: "unavailable" };
    }
    const providerRequestId =
      stringValue(usage.provider_request_id) ||
      stringValue(job.provider_job_id) ||
      String(job.id);
    const billingRequestId = `${String(job.provider)}:${providerRequestId}`;
    const parameters = asRecord(job.parameters);
    await this.pool.query(
      `insert into generation_usage(job_id,project_id,user_id,billing_request_id,provider,model_id,capability,status,billed,credit_status,
        prompt_tokens,completion_tokens,total_tokens,audio_duration_seconds,video_duration_seconds,requested_seconds,
        amount_final,total_amount,currency,provider_request_id,usage,generated_images,reconciled_at,updated_at)
       values($1,$2,$3,$4,$5,$6,$7,'settled',$8,'pending',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,now(),now())
       on conflict(job_id) do update set billing_request_id=excluded.billing_request_id,status=excluded.status,
        credit_status=case when generation_usage.credit_status in ('charged','free','historical','payment_required') then generation_usage.credit_status else 'pending' end,
        billed=excluded.billed,prompt_tokens=excluded.prompt_tokens,completion_tokens=excluded.completion_tokens,
        total_tokens=excluded.total_tokens,audio_duration_seconds=excluded.audio_duration_seconds,
        video_duration_seconds=excluded.video_duration_seconds,requested_seconds=excluded.requested_seconds,
        amount_final=excluded.amount_final,total_amount=excluded.total_amount,currency=excluded.currency,provider_request_id=excluded.provider_request_id,
        usage=excluded.usage,generated_images=excluded.generated_images,reconciled_at=now(),updated_at=now()`,
      [
        job.id,
        job.project_id,
        job.created_by,
        billingRequestId,
        job.provider,
        job.model_id,
        job.capability,
        providerPaidAmount !== null,
        promptTokens,
        completionTokens,
        totalTokens,
        job.capability === "audio" ? billingSeconds : null,
        job.capability === "video" ? billingSeconds : null,
        decimalValue(parameters.duration),
        providerPaidAmount,
        originalAmount,
        currency,
        providerRequestId,
        JSON.stringify(normalizedUsage),
        integerValue(usage.generated_images),
      ],
    );
    await this.pool.query(
      "update generation_jobs set billing_status='settled',billing_error=null,billing_next_check_at=null,billing_last_checked_at=now(),updated_at=now() where id=$1",
      [job.id],
    );
    await this.credits?.settleUsage(String(job.id)).catch(() => undefined);
    return { status: "settled", requestId: billingRequestId };
  }

  private async finishUnavailable(jobId: string, message: string) {
    await this.credits?.closeTerminalWithoutCharge(jobId);
    await this.pool.query(
      "update generation_jobs set billing_status='unavailable',billing_error=$2,billing_next_check_at=null,updated_at=now() where id=$1",
      [jobId, message],
    );
  }

  private async reviewMeteredUsage(jobId: string, providerName: string) {
    await this.pool.query(
      "update generation_jobs set billing_status='manual_review',billing_error=$2,billing_next_check_at=null,updated_at=now() where id=$1",
      [jobId, `${providerName}终态实际用量未核实，保留积分预留等待核账`],
    );
    return { status: "manual_review" };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function isRunningHubProvider(value: unknown) {
  return value === "runninghub" || value === "runninghub_global";
}
function isDirectMeteredProvider(value: unknown) {
  return isRunningHubProvider(value) || isArkMeteredProvider(value);
}
function isArkMeteredProvider(value: unknown) {
  return value === "volcengine_ark" || value === "wangsu" || value === "tiangang";
}
function isManualReviewJob(job: Record<string, unknown>) {
  return (
    job.provider === "token360" &&
    job.status === "failed" &&
    Boolean(job.provider_job_id)
  );
}
function isFailedWithoutProviderJob(job: Record<string, unknown>) {
  return (
    job.provider === "token360" &&
    job.status === "failed" &&
    !job.provider_job_id
  );
}
export function runningHubOriginalAmount(snapshot: unknown, providerPaidAmount: string | null) {
  const rule = billingRuleSnapshot(snapshot);
  if (providerPaidAmount === null || !rule) return providerPaidAmount;
  return divideDecimal(providerPaidAmount, rule.discountRate);
}
function billingRuleSnapshot(value: unknown): BillingRuleSnapshot | null {
  const row = asRecord(value);
  if (
    !stringValue(row.ruleId) ||
    !stringValue(row.ruleKey) ||
    !Number.isInteger(Number(row.version)) ||
    !stringValue(row.discountRate)
  ) return null;
  return row as BillingRuleSnapshot;
}
function normalizeModelMatch(value: string) {
  return value.toLowerCase().replace(/[._]+/g, "-").replace(/-+/g, "-");
}
function divideDecimal(value: string, divisor: string) {
  const numerator = decimalParts(value);
  const denominator = decimalParts(divisor);
  if (!numerator || !denominator || denominator.integer === 0n) return value;
  const scaledNumerator = numerator.integer * 10n ** BigInt(denominator.places + 8);
  const scaledDenominator = denominator.integer * 10n ** BigInt(numerator.places);
  const quotient = scaledNumerator / scaledDenominator;
  const remainder = scaledNumerator % scaledDenominator;
  const rounded = remainder * 2n >= scaledDenominator ? quotient + 1n : quotient;
  const digits = rounded.toString().padStart(9, "0");
  const whole = digits.slice(0, -8) || "0";
  const fraction = digits.slice(-8).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
function decimalParts(value: string) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return null;
  const fraction = match[2] || "";
  return {
    integer: BigInt(match[1]!) * 10n ** BigInt(fraction.length) + BigInt(fraction || "0"),
    places: fraction.length,
  };
}
function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function integerValue(value: unknown) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}
function decimalValue(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? String(value) : null;
}
function booleanValue(value: unknown) {
  return typeof value === "boolean" ? value : null;
}
function dateValue(value: unknown) {
  if (value instanceof Date) return value;
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
function sanitize(value: string) {
  return value
    .replace(/(bearer\s+|sk-)[a-z0-9._-]+/gi, "$1***")
    .replace(/https?:\/\/\S+/gi, "[URL]")
    .slice(0, 1_000);
}
