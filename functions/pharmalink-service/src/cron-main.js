/** Entrypoint of the `pharmalink-cron` Appwrite function (scheduled; no user-facing execute permission). */
import { restDeps } from "./rx-access.js";
import { runCron } from "./cron.js";
import { notificationsEnabled, restNotifier } from "./notify.js";
import { p3Enabled } from "./p3.js";
import { p4Enabled } from "./p4.js";

export function createCronHandler(depsFactory, env = process.env) {
  return async ({ res, log, error }) => {
    const deps = depsFactory();
    if (!deps) return res.json({ success: false, error: "Not configured" }, 503);
    const dryRun = String(env.PHARMALINK_CRON_DRY_RUN ?? "true") !== "false";
    const notify = notificationsEnabled(env);
    try {
      const report = await runCron({ ...deps, notifier: notify ? deps.notifier : null }, { dryRun, notify, p3: p3Enabled(env), p4: p4Enabled(env) });
      if (typeof log === "function") log(`pharmalink-cron: ${JSON.stringify({ dryRun, notify, expired: report.expired.length, reminders: report.reminders.length, digest: report.digest?.status ?? "none" })}`);
      return res.json({ success: true, report });
    } catch (err) {
      if (typeof error === "function") error(`pharmalink-cron: ${err?.message || err}`);
      return res.json({ success: false, error: "Cron failed" }, 500);
    }
  };
}

export default createCronHandler(() => {
  const d = restDeps(process.env, {});
  return d ? { db: d.db, notifier: restNotifier(process.env) } : null;
});
