"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePersistedFlag } from "@/hooks/usePersistedFlag";
import { request } from "@/lib/api/raid-api";
import {
  CRAFT_ITEMS, ITEM_KEYS, RECIPES, REFERENCE_CRYSTALS, VOLUME_DAYS, estimateCrafting, recommendCraft,
  type ItemKey, type MarketSnapshot, type Prices, type TradeVolume,
} from "@/lib/crafting";

const STORAGE_KEY = "daengmang-craft-settings";
const defaults = { amount: "30000", discount: "0", saleFee: "5" };
type Settings = typeof defaults;
type Fields = Partial<Record<ItemKey, string>>;
const fmt = (n: number) => n.toLocaleString("ko-KR");
const gold = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + "G";
const signed = (n: number) => (n > 0 ? "+" : "") + gold(n);
const percent = (n: number) => (n > 0 ? "+" : "") + n.toFixed(1) + "%";
const tone = (n: number) => n > 0 ? "text-success-text" : n < 0 ? "text-danger-text" : "text-muted";
const secondary = "rounded-lg border border-border-strong px-2.5 py-1.5 text-xs font-semibold hover:bg-card-hover disabled:opacity-50";
const resultGrid = "grid grid-cols-2 items-center gap-2 sm:grid-cols-[1.55fr_1.2fr_repeat(4,minmax(0,1fr))]";
const tradeCount = (value?: number | null) => value == null ? "미집계" : fmt(value) + "건";
const averageLabel = (data?: TradeVolume) => `${data?.daysCounted || VOLUME_DAYS}일 평균`;
const averageCount = (data?: TradeVolume) => {
  const avg = data?.dailyAverage;
  if (avg == null) return "미집계";
  return avg > 0 && avg < 1 ? "1건 미만" : tradeCount(Math.round(avg));
};
const volumeShare = (share: number) => share < 0.001 ? "0.1% 미만" : `${(share * 100).toFixed(1)}%`;

function RecommendationBadge() {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-success-surface px-1.5 py-0.5 text-[11px] font-semibold text-success-text">
      <span aria-hidden="true">★</span>판매 추천
    </span>
  );
}

export function CraftIcon() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" className="shrink-0 text-[var(--quality-purple)]"
      fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round">
      <path d="m3 9 5-6h8l5 6-9 12z" fill="currentColor" fillOpacity=".12" />
      <path d="M3 9h18M8 3l4 18 4-18M8 9l4-6 4 6" />
    </svg>
  );
}

function Field({ label, value, unit, onChange, percent = false, pending = false }: {
  label: string; value: string; unit: string; onChange: (value: string) => void; percent?: boolean; pending?: boolean;
}) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-xs font-medium">{label}</span>
      <span className="flex items-center gap-1 rounded-lg border border-border-strong bg-input px-2.5 focus-within:border-muted">
        <span className="relative min-w-0 flex-1">
          <input aria-label={label} value={value} inputMode={percent ? "decimal" : "numeric"} placeholder={pending ? "" : "입력"}
            className="peer block w-full bg-transparent py-2 text-right text-sm font-semibold outline-none"
            onFocus={e => e.currentTarget.select()}
            onChange={e => {
              const next = e.target.value.trim().replace(/,/g, "");
              if (percent ? /^\d{0,3}(?:\.\d{0,2})?$/.test(next) : /^\d{0,8}$/.test(next)) onChange(next);
            }}/>
          {pending && !value && <span aria-hidden="true" className="skeleton pointer-events-none absolute inset-y-0 right-0 my-auto h-3 w-1/2 peer-focus:hidden" />}
        </span>
        <span className="text-[11px] text-muted">{unit}</span>
      </span>
    </label>
  );
}

function validSetting(key: keyof Settings, value: string) {
  const n = Number(value);
  if (!value || !Number.isFinite(n) || n < 0) return false;
  if (key === "amount") return Number.isSafeInteger(n) && n <= 99999999;
  return key === "discount" ? n <= 100 : n < 100;
}

function readSettings() {
  const settings = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    for (const key of Object.keys(defaults) as (keyof Settings)[]) {
      if (typeof saved?.[key] === "string" && validSetting(key, saved[key])) settings[key] = saved[key];
    }
  } catch { /* 저장소를 읽지 못하면 기본값으로 시작한다. */ }
  return settings;
}

function ReceivedLabel() {
  const tipId = useId();
  const [position, setPosition] = useState<"above" | "below" | null>(null);
  function show(button: HTMLButtonElement) {
    const top = button.closest(".daengmang-scroll")?.getBoundingClientRect().top ?? 0;
    setPosition(button.getBoundingClientRect().top - top > 110 ? "above" : "below");
  }

  return (
    <span className="inline-flex items-center justify-end gap-1">
      실수령액
      <span className="relative inline-flex" onMouseLeave={() => setPosition(null)}>
        <button type="button" aria-label="실수령액 계산 방법" aria-describedby={position ? tipId : undefined}
          className="grid size-5 cursor-help place-items-center rounded-full border border-border-strong text-xs font-semibold hover:bg-card-hover hover:text-foreground focus-visible:outline-current"
          onPointerEnter={e => { if (e.pointerType === "mouse") show(e.currentTarget); }}
          onFocus={e => { if (e.currentTarget.matches(":focus-visible")) show(e.currentTarget); }}
          onBlur={() => setPosition(null)}
          onClick={e => {
            e.preventDefault();
            e.currentTarget.focus();
            show(e.currentTarget);
          }}
          onKeyDown={e => {
            if (e.key === "Escape" && position) {
              e.preventDefault();
              setPosition(null);
            }
          }}>?</button>
        {position && (
          <span role="tooltip" id={tipId}
            className={`absolute left-1/2 z-10 w-[min(16rem,78vw)] -translate-x-1/2 rounded-xl border border-border-strong bg-card p-3 text-left text-xs font-normal leading-relaxed text-foreground shadow-xl sm:right-0 sm:left-auto sm:translate-x-0 ${position === "above" ? "bottom-full" : "top-full"}`}>
            <b className="block">총 판매가 − 판매 수수료 − 제작비</b>
            보유한 결정으로 제작해 팔고 남는 골드예요. 결정 구매비는 제외하고, 직판은 판매 수수료만 빼요.
          </span>
        )}
      </span>
    </span>
  );
}

function Metric({ label, value, color = "", rate }: {
  label: React.ReactNode; value: string; color?: string; rate?: number | null;
}) {
  return (
    <span className="flex min-w-0 flex-col items-end gap-0.5 text-right">
      <span className="text-[11px] text-muted sm:hidden">{label}</span>
      <b className={`break-all text-[13px] font-semibold ${color}`}>{value}</b>
      {rate != null && <span className={`text-xs font-medium ${color}`}>{percent(rate)}</span>}
    </span>
  );
}

function Volume({ data }: { data?: TradeVolume }) {
  return (
    <span className="flex flex-col gap-0.5 text-right text-[11px] text-muted">
      <span>{averageLabel(data)} <b className="text-xs font-semibold text-foreground">{averageCount(data)}</b></span>
      <span>오늘 {tradeCount(data?.today)}</span>
      <span>어제 {tradeCount(data?.yesterday)}</span>
    </span>
  );
}

function ResultsSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-3">
      <div className="space-y-3 rounded-xl border border-border bg-surface-muted px-4 py-4">
        <span className="skeleton h-3 w-32" />
        <div className="flex justify-between">
          <span className="skeleton h-5 w-2/5 sm:w-48" />
          <span className="skeleton h-5 w-1/3 sm:w-32" />
        </div>
        <span className="skeleton h-3 w-2/3 sm:w-64" />
        <div className="border-t border-border pt-3"><span className="skeleton h-3 w-3/4 sm:w-96" /></div>
      </div>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        <div className="hidden h-9 rounded-t-xl bg-surface-muted sm:block" />
        {ITEM_KEYS.map(key => (
          <div key={key} className={`${resultGrid} gap-y-6 px-3 py-6 sm:py-7`}>
            <span className="skeleton h-4 w-4/5" />
            {Array.from({ length: 5 }, (_, i) => (
              <span key={i} className={`skeleton h-3 justify-self-end ${i % 2 ? "w-2/3" : "w-1/2"}`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Results({ result, volumes = {} }: {
  result: NonNullable<ReturnType<typeof estimateCrafting>>;
  volumes?: MarketSnapshot["volumes"];
}) {
  const { direct, products, best, perHundred } = result;
  const canCraft = products.some(p => p.runs > 0);
  const topVolume = volumes[best?.key ?? "crystal"];
  const recommendation = recommendCraft(products, volumes);
  const pick = recommendation?.product;
  const pickVolume = pick && volumes[pick.key];
  return (
    <section className="content-enter space-y-3" aria-label="수익 비교">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-muted px-4 py-3" aria-live="polite">
        <div>
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            {pick && pick === best && <RecommendationBadge />}
            {perHundred ? "결정 100개당" : "보유 결정 기준"}{best && " · 예상 수익 1위"}{products.length < RECIPES.length && " · 입력된 품목만 비교"}
          </p>
          <p className="mt-0.5 text-lg font-bold tracking-tight">
            {best ? CRAFT_ITEMS[best.key].name : direct.bundles ? "생명의 결정 직판" : canCraft ? "결정 보유 추천" : "제작 가능 수량 부족"}
            {best && !perHundred && <span className="ml-2 text-sm font-medium">{fmt(best.quantity)}개</span>}
          </p>
          {(best || direct.bundles > 0) && (
            <p className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted">
              <span>{averageLabel(topVolume)} 거래량 <b className="text-foreground">{averageCount(topVolume)}</b></span>
              <span>오늘 {tradeCount(topVolume?.today)}</span>
              <span>어제 {tradeCount(topVolume?.yesterday)}</span>
            </p>
          )}
        </div>
        {best ? (
          <div className="text-right">
            <p className="text-xs text-muted">{perHundred ? "결정 100개 직판 대비" : "같은 수량 직판 대비"}{best.used % CRAFT_ITEMS.crystal.bundle !== 0 && " (환산)"}</p>
            <p className="text-xl font-bold tracking-tight text-success-text">
              {signed(best.extra)}
              {best.extraPercent != null && <span className="ml-2 text-sm">{percent(best.extraPercent)}</span>}
            </p>
            {perHundred && <p className="text-xs text-muted">결정 구매 시 순이익 <b className={tone(best.profit)}>{signed(best.profit)}</b></p>}
          </div>
        ) : !!direct.bundles && <p className="text-sm">{canCraft ? "제작 추가 수익 없음" : "제작 가능 수량 부족"} · {gold(direct.net)}</p>}
        {pick && recommendation ? (
          <div className="w-full border-t border-border pt-2 text-xs">
            {pick !== best && (
              <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <RecommendationBadge />
                <b className="text-sm">{CRAFT_ITEMS[pick.key].name}</b>
                <b className="text-success-text">직판 대비 {signed(pick.extra)}{pick.extraPercent != null && ` (${percent(pick.extraPercent)})`}</b>
              </div>
            )}
            <p className="leading-relaxed text-muted">
              {pick.saleBundle > 1 ? `${pick.saleBundle}개당` : "개당"} <b className="text-foreground">{gold(pick.price)}</b>
              {perHundred ? ` · 결정 ${fmt(REFERENCE_CRYSTALS)}개로 제작 시 ` : " · 판매 물량 "}
              {fmt(pick.comparisonBundles)}{pick.saleBundle > 1 ? "묶음" : "개"}
              {" · "}{averageLabel(pickVolume)} 거래량 대비 <b className="text-foreground">{volumeShare(recommendation.share)}</b>
              {perHundred && best && best !== pick && !!topVolume?.dailyAverage && (
                <span className="ml-1 inline-block">({CRAFT_ITEMS[best.key].name} {volumeShare(best.comparisonBundles / topVolume.dailyAverage)})</span>
              )}
            </p>
          </div>
        ) : best && (
          <p className="w-full border-t border-border pt-2 text-xs text-muted">
            직판보다 이득인 품목의 일평균 거래량이 부족하거나 확인되지 않아 판매 추천을 보류했어요.
          </p>
        )}
      </div>

      <div className="divide-y divide-border rounded-xl border border-border bg-card">
        <div className={`${resultGrid} hidden rounded-t-xl bg-surface-muted px-3 py-2 text-right text-xs text-muted sm:grid`}>
          <span className="text-left">{perHundred ? "판매 품목 · 결정 100개당" : "판매 품목 · 수량"}</span><span>거래량</span>
          <span>총 판매가</span><span>판매 수수료 차감 후</span><ReceivedLabel /><span>직판 대비</span>
        </div>
        {products.map(p => (
          <details key={p.key} className="group">
            <summary className={`${resultGrid} cursor-pointer list-none px-3 py-3 hover:bg-card-hover [&::-webkit-details-marker]:hidden`}>
              <span className="flex min-w-0 items-center gap-1">
                <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
                  className="size-3 shrink-0 text-muted group-open:rotate-90"><path d="m6 3 5 5-5 5"/></svg>
                <span>
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <b className="break-keep text-[13px] font-semibold">{CRAFT_ITEMS[p.key].name}</b>
                    {p === pick && <RecommendationBadge />}
                  </span>
                  <span className="text-[11px] text-muted">
                    {perHundred ? `1회 결정 ${p.crystals}개 → ${p.output}개`
                      : p.runs ? `${fmt(p.quantity)}개 · ${fmt(p.runs)}${p.saleBundle > 1 ? "묶음" : "회"}` : `결정 ${fmt(p.crystals)}개 필요`}
                  </span>
                </span>
              </span>
              <Volume data={volumes[p.key]} />
              <Metric label="총 판매가" value={p.runs ? gold(p.sales) : "—"} />
              <Metric label="판매 수수료 차감 후" value={p.runs ? gold(p.net) : "—"} />
              <Metric label={<ReceivedLabel />} value={p.runs ? gold(p.received) : "—"} color="text-accent-soft" />
              <Metric label="직판 대비" value={p.runs ? signed(p.extra) : "—"} color={tone(p.extra)} rate={p.extraPercent} />
            </summary>
            <div className="space-y-2 bg-surface-muted px-4 py-3 text-xs text-muted">
              <p>{p.output}개 제작당 결정 {fmt(p.crystals)}개 · 기본 제작비 {gold(p.cost)} → 적용 {gold(p.craftCost)}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <span>{perHundred ? "환산 제작비" : "총 제작비"} <b className="block text-foreground">{gold(p.craftCost * p.runs)}</b></span>
                <span>재료 구매비 <b className="block text-foreground">{gold(p.materialCost)}</b></span>
                <span>구매 시 손익분기점 <b className="block text-foreground">{p.saleBundle > 1 ? `${p.saleBundle}개당` : "개당"} {gold(p.breakEven)}</b></span>
                {perHundred
                  ? <span>결정 구매 시 순이익 <b className={`block ${tone(p.profit)}`}>{signed(p.profit)}</b></span>
                  : <span>남는 결정 <b className="block text-foreground">{fmt(p.left)}개</b></span>}
              </div>
            </div>
          </details>
        ))}
        <div className={`${resultGrid} px-3 py-3`}>
          <div className="text-[13px] font-medium">
            생명의 결정 직판
            <p className="text-[11px] text-muted">{perHundred ? "100개 · 1묶음" : `${fmt(direct.bundles)}묶음 · 잔여 ${fmt(direct.left)}개`}</p>
          </div>
          <Volume data={volumes.crystal} />
          <Metric label="총 판매가" value={gold(direct.sales)} />
          <Metric label="판매 수수료 차감 후" value={gold(direct.net)} />
          <Metric label={<ReceivedLabel />} value={gold(direct.net)} />
          <Metric label="직판 대비" value="기준" color="text-muted" />
        </div>
      </div>
      <details className="text-xs leading-relaxed text-muted">
        <summary className="cursor-pointer hover:text-foreground">판매 추천 기준과 거래량 안내</summary>
        <p className="mt-1">한국 시간으로 어제까지 최근 {VOLUME_DAYS}일의 거래량을 하루 평균으로 계산해요. 기록이 없는 날은 빼고 실제 집계 일수를 표시해요. 거래가 0건인 날은 포함해요.</p>
        <p>표는 직판 대비 추가 이익 순이에요. 판매 추천은 추가 이익이 크고 일평균 거래량에 비해 판매 물량이 적을수록 유리해요.</p>
        {perHundred && <p>수익은 결정 100개당 금액을 써요. 거래량을 비교할 때만 결정 {fmt(REFERENCE_CRYSTALS)}개로 만들 수 있는 완제품을 거래소 판매 단위로 환산해요.</p>}
        <p>추천 점수 = 추가 이익 ÷ (1 + 판매 묶음 수 ÷ 일평균 거래량). 추가 이익이 없거나 판매 물량이 일평균 거래량을 넘는 품목, 평균을 구할 수 없는 품목은 제외해요.</p>
        <p>거래량은 최대 1분간 재사용해요. 오늘 거래량은 집계 중이라 평균에서 제외하며 실제 판매 속도는 달라질 수 있어요.</p>
      </details>
      <div>
        <h3 className="mb-2 text-sm font-semibold">결정을 구매해서 제작할 때{perHundred && " · 결정 100개당 순이익"}</h3>
        <div className="grid gap-2 sm:grid-cols-3">
          {[...products].sort((a, b) => Number(b.runs > 0) - Number(a.runs > 0) || b.profit - a.profit).map(p => (
            <div key={p.key} className="flex flex-wrap items-center justify-between gap-1 rounded-lg border border-border px-3 py-2 sm:block">
              <span className="text-xs text-muted">{CRAFT_ITEMS[p.key].name}</span>
              <p className={`text-sm font-bold ${tone(p.profit)}`}>{p.runs ? signed(p.profit) : "—"}
                {!!p.runs && <span className="ml-1.5 text-xs font-medium">{p.roi.toFixed(1)}%</span>}
              </p>
            </div>
          ))}
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        직판 대비 이득률은 제작에 쓴 결정을 직접 팔았을 때의 실수령액을 기준으로 계산해요.
        결정 구매비와 직판 비교액은 100개 시세를 사용량에 맞춰 환산해요. 남은 결정과 대성공은 제외해요.
        {perHundred ? "제작비는 1회당 반올림하고, 판매 정산액은 결정 100개 기준으로 비례 계산해요." : "제작비는 1회당, 판매 정산액은 총액 기준으로 반올림해요."}
      </p>
    </section>
  );
}

export default function CraftProfitDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [perHundred, togglePerHundred] = usePersistedFlag("daengmang-craft-per-hundred", false);
  const [settings, setSettings] = useState(defaults);
  const [fields, setFields] = useState<Fields>({});
  const [snapshot, setSnapshot] = useState<MarketSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [storageFailed, setStorageFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const edited = useRef(new Set<ItemKey>());

  useEffect(() => {
    setSettings(readSettings());
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    edited.current.clear();
    setLoading(true);
    setError("");
    request<MarketSnapshot>("/api/lostark/market", { signal: controller.signal, cache: "no-store" })
      .then(data => {
        if (controller.signal.aborted) return;
        setSnapshot(data);
        const missing = ITEM_KEYS.filter(k => !data.prices[k]);
        if (missing.length) setError(missing.map(k => CRAFT_ITEMS[k].name).join(", ") + " 시세 미확인 · 직접 입력해 주세요.");
        const keep = new Set(edited.current);
        setFields(prev => {
          const next = { ...prev };
          for (const key of ITEM_KEYS) {
            const price = data.prices[key];
            if (!keep.has(key)) next[key] = price ? String(price) : "";
          }
          return next;
        });
      })
      .catch(e => {
        if (!controller.signal.aborted) setError((e instanceof Error ? e.message : "시세 조회 실패") + " 직접 입력할 수 있어요.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);

  function update(next: Settings) {
    setSettings(next);
    const saved = readSettings();
    for (const key of Object.keys(next) as (keyof Settings)[]) {
      if (validSetting(key, next[key])) saved[key] = next[key];
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      setStorageFailed(false);
    } catch { setStorageFailed(true); }
  }

  const prices: Prices = {};
  for (const k of ITEM_KEYS) if (Number(fields[k]) > 0) prices[k] = Number(fields[k]);
  const invalid = (!perHundred && !validSetting("amount", settings.amount)) ||
    !validSetting("discount", settings.discount) || !validSetting("saleFee", settings.saleFee);
  const result = !invalid && estimateCrafting(perHundred ? null : Number(settings.amount), Number(settings.discount), Number(settings.saleFee), prices);
  const modified = ITEM_KEYS.some(k => prices[k] !== snapshot?.prices[k]);
  return (
    <dialog ref={dialog} aria-labelledby="craft-title" onCancel={onClose}
      onClick={e => {
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) onClose();
      }}
      className="fixed inset-0 m-auto h-[min(56rem,90dvh)] max-h-none w-[min(62rem,96vw)] max-w-none overflow-hidden rounded-2xl border border-border-strong bg-surface text-foreground shadow-xl backdrop:bg-black/60">
      <div className="flex h-full flex-col tabular-nums">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2"><CraftIcon /><h2 id="craft-title" className="text-lg font-bold tracking-tight">제작 수익 계산기</h2></div>
          <button type="button" aria-label="계산기 닫기" onClick={onClose} className="grid size-8 place-items-center rounded-lg text-xl text-muted hover:bg-surface-muted hover:text-foreground">×</button>
        </header>
        <div className="daengmang-scroll min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 [scrollbar-gutter:stable] sm:p-5">
          <section aria-label="계산 설정">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">계산 설정</h3>
              <button type="button" className="text-xs text-muted underline underline-offset-4 hover:text-foreground" onClick={() => {
                update(defaults);
                if (perHundred) togglePerHundred();
              }}>설정 초기화</button>
            </div>
            <div role="group" aria-label="비교 기준" className="mb-3 flex rounded-lg border border-border bg-surface-muted p-1 text-xs font-semibold">
              {[false, true].map(mode => (
                <button key={String(mode)} type="button" aria-pressed={perHundred === mode}
                  className={`flex-1 rounded-md px-2 py-2 ${perHundred === mode ? "bg-card text-foreground shadow-sm ring-1 ring-border-strong" : "text-muted hover:text-foreground"}`}
                  onClick={() => { if (perHundred !== mode) togglePerHundred(); }}>
                  {mode ? "보유량 무관" : "보유량 기준"}
                </button>
              ))}
            </div>
            {perHundred && <p className="mb-3 text-xs leading-relaxed text-muted">
              수익은 <b className="text-foreground">결정 100개당</b>으로 비교해요. 판매 추천에는 결정 {fmt(REFERENCE_CRYSTALS)}개로 만든 물량이 일평균 거래량에서 차지하는 비율을 반영해요.
            </p>}
            <div className={`grid grid-cols-2 gap-3 ${perHundred ? "" : "sm:grid-cols-3"}`}>
              {!perHundred && <div className="col-span-2 sm:col-span-1">
                <Field label="생명의 결정 보유량" value={settings.amount} unit="개" onChange={amount => update({ ...settings, amount })} />
              </div>}
              <Field label="제작비 할인율" value={settings.discount} unit="%" percent onChange={discount => update({ ...settings, discount })} />
              <Field label="판매 수수료" value={settings.saleFee} unit="%" percent onChange={saleFee => update({ ...settings, saleFee })} />
            </div>
            {invalid && <p role="alert" className="mt-2 text-xs text-danger-text">입력값을 확인해 주세요. 할인율은 0~100%, 판매 수수료는 0% 이상 100% 미만이에요.</p>}
            {storageFailed && <p role="alert" className="mt-2 text-xs text-danger-text">브라우저에 저장하지 못했어요. 현재 창에서만 적용돼요.</p>}
          </section>
          <section aria-label="품목별 가격">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">거래소 최저가</h3>
                <p role="status" className="text-[11px] text-muted">
                  {loading ? "최신 시세 조회 중…" : snapshot ? `${new Date(snapshot.checkedAt).toLocaleTimeString("ko-KR")} 조회` : "시세 미확인"}
                  {modified && " · 직접 입력값 포함"}
                </p>
              </div>
              <button type="button" className={secondary} disabled={loading} onClick={() => setAttempt(v => v + 1)}>시세 새로고침</button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {ITEM_KEYS.map(k => (
                <Field key={k} label={CRAFT_ITEMS[k].name} value={fields[k] ?? ""} pending={loading && !snapshot} unit={CRAFT_ITEMS[k].bundle === 1 ? "G / 개" : `G / ${CRAFT_ITEMS[k].bundle}개`}
                  onChange={value => { edited.current.add(k); setFields(prev => ({ ...prev, [k]: value })); }} />
              ))}
            </div>
            {error && <p role="alert" className="mt-2 text-xs text-danger-text">{error}</p>}
          </section>
          {result ? <Results result={result} volumes={snapshot?.volumes} /> : loading && !invalid && <ResultsSkeleton />}
          {!invalid && !loading && ITEM_KEYS.some(k => !prices[k]) && <p className="text-xs text-muted">비교할 품목의 가격과 생명의 결정 100개 가격을 1G 이상으로 입력해 주세요.</p>}
        </div>
      </div>
    </dialog>
  );
}
