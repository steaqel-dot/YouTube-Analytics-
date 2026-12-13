import { useEffect, useState } from "react";
import { ApiError, apiGet, apiPost, type ReportSettings, type ReportsResponse } from "../lib/api";
import { dateTime } from "../lib/format";
import { haptic } from "../lib/telegram";
import { Badge, Button, Card, SectionTitle } from "../design/ui";

const KIND: Record<string, string> = { daily: "Ежедневный", weekly: "Недельный", monthly: "30 дней", custom: "Тестовый" };
const DOW = ["", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];

function Toggle({ label, hint, on, onChange, disabled }: {
  label: string; hint: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <button disabled={disabled} onClick={() => onChange(!on)}
      className="flex w-full items-center justify-between gap-4 border-b border-line py-3 text-left disabled:opacity-50">
      <span>
        <span className="block text-sm">{label}</span>
        <span className="block text-[11px] text-muted">{hint}</span>
      </span>
      <span role="switch" aria-checked={on}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${on ? "bg-accent" : "bg-surface-2 border border-line"}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${on ? "left-6" : "left-1"}`} />
      </span>
    </button>
  );
}

/** Telegram report settings + history + a test send. */
export function Reports({ tz }: { tz: string }) {
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => apiGet<ReportsResponse>("/reports").then(setData).catch(() => setData(null));
  useEffect(() => void load(), []);

  const save = async (patch: Partial<ReportSettings>) => {
    if (!data) return;
    haptic("tap");
    setData({ ...data, settings: { ...data.settings, ...patch } });
    try {
      const r = await apiPost<{ settings: ReportSettings }>("/reports/settings", { body: patch });
      setData((d) => d && { ...d, settings: r.settings });
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "Не удалось сохранить");
      void load();
    }
  };
  const test = async () => {
    haptic("tap");
    setBusy(true);
    setMsg(null);
    try {
      await apiPost("/reports/test");
      setMsg("Отчёт отправлен — проверьте чат с ботом.");
      haptic("success");
      void load();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "Ошибка отправки");
      haptic("error");
    } finally {
      setBusy(false);
    }
  };

  if (!data) return null;
  const s = data.settings;
  return (
    <>
      <SectionTitle hint="в чат с ботом">Отчёты в Telegram</SectionTitle>
      <Card>
        <Toggle label="Ежедневный" hint={`каждый день в ${s.report_daily_time} (${s.timezone})`}
          on={s.report_daily_enabled} onChange={(v) => save({ report_daily_enabled: v })} />
        <Toggle label="Недельный" hint={`каждый ${DOW[s.report_weekly_dow]}, итоги 7 дней`}
          on={s.report_weekly_enabled} onChange={(v) => save({ report_weekly_enabled: v })} />
        <Toggle label="За 30 дней" hint="1-го числа каждого месяца"
          on={s.report_monthly_enabled} onChange={(v) => save({ report_monthly_enabled: v })} />
        <label className="flex items-center justify-between gap-4 py-3">
          <span className="text-sm text-muted">Время отправки</span>
          <input type="time" value={s.report_daily_time}
            onChange={(e) => /^\d\d:\d\d$/.test(e.target.value) && save({ report_daily_time: e.target.value })}
            className="tabular rounded-lg border border-line bg-surface-2 px-2 py-1 text-sm text-text" />
        </label>
        <div className="mt-1">
          <Button variant="ghost" disabled={busy} onClick={test}>{busy ? "Отправляю…" : "Отправить тестовый отчёт"}</Button>
        </div>
        {msg && <p className="mt-3 text-sm text-muted">{msg}</p>}
        {data.reports.length > 0 && (
          <div className="mt-3">
            <div className="mb-1 text-xs text-muted">Последние отправки</div>
            {data.reports.slice(0, 5).map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                <span>{KIND[r.kind] ?? r.kind} · <span className="text-muted">{dateTime(r.delivered_at ?? r.generated_at, tz)}</span></span>
                {r.status === "delivered" ? <Badge tone="good">доставлен</Badge>
                  : r.status === "failed" ? <Badge tone="bad">ошибка</Badge> : <Badge>создан</Badge>}
              </div>
            ))}
            {data.reports.filter((r) => r.error).slice(0, 1).map((r) => (
              <p key={r.id} className="mt-1 break-words text-[11px] text-bad">{r.error}</p>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
