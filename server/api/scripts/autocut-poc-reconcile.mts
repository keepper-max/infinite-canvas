import { execFileSync } from "node:child_process";
import { createDatabase } from "../src/db/client.js";
import { BillingService } from "../src/billing-service.js";
import { CreditService } from "../src/credit-service.js";
if (process.env.AUTOCUT_REAL_POC !== "1")
  throw new Error("Explicit acceptance opt-in required");
const config = JSON.parse(
  execFileSync(
    "docker",
    [
      "exec",
      "canvas-part5-qa-worker-1",
      "node",
      "-e",
      "process.stdout.write(JSON.stringify({apiKey:process.env.TOKEN360_API_KEY,baseUrl:process.env.TOKEN360_UPSTREAM,catalogUrl:process.env.TOKEN360_CATALOG_URL}))",
    ],
    { encoding: "utf8" },
  ),
);
const { pool } = createDatabase("postgresql://p25@127.0.0.1:55485/autocut_qa");
try {
  const billing = new BillingService(pool, config, new CreditService(pool));
  for (const row of (
    await pool.query(
      "select j.id from generation_jobs j join autocut_model_calls c on c.generation_job_id=j.id where j.billing_status <> 'settled'",
    )
  ).rows) {
    const result = await billing.reconcileJob(row.id, true);
    console.log("Original-request bill reconciliation:", result.status);
  }
} finally {
  await pool.end();
}
