"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SupportMark } from "@/components/ui/RoleBadge";
import { MEMBERS } from "@/components/LostArkImport";
import ReorderGrip from "@/components/ui/ReorderGrip";
import { useDragReorder } from "@/hooks/useDragReorder";
import { usePersistedFlag } from "@/hooks/usePersistedFlag";
import { usePersistedOrder } from "@/hooks/usePersistedOrder";
import { fetchRoster } from "@/lib/api/raid-api";
import {
  characterReward, formatGold, getUserWeeklyGold, getWeeklyRecommendations, sumGold, userGoldPlan, type RaidGoldOption,
} from "@/lib/gold";
import type { GoldOverrides } from "@/lib/gold-overrides";
import { getRaidGroups, raidAccess, assignmentBlockReason, raidsByGroup, type RaidDefinition } from "@/lib/raids";
import type { Character, GoldPriority, LostArkCharacter, User } from "@/lib/types";

const stat = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const action = "rounded-lg border border-border-strong bg-surface px-3 py-2 text-xs font-semibold hover:bg-surface-muted";
const cells = "grid grid-cols-[minmax(0,1fr)_5.3rem_3.6rem] items-center gap-1 px-2 @sm:grid-cols-[minmax(0,1fr)_minmax(10rem,1.2fr)_4.4rem] @md:gap-2 @md:px-4";
const dots = ["bg-[var(--support-text)]", "bg-[var(--quality-purple)]", "bg-success-text", "bg-[var(--dealer-text)]"];
const difficultyColor: Record<string, string> = {
  하드: "text-[var(--quality-blue)]",
  마스터: "text-[var(--quality-purple)]",
  나메: "text-[var(--dealer-text)]",
};

interface Props {
  users: User[];
  raids: RaidDefinition[];
  overrides: GoldOverrides;
  onImport: (name: string) => void;
  onPreview: (name: string, user: User | null) => void;
  onManage: () => void;
  onEditUser?: (userId: string) => void;
  onEditCharacter?: (userId: string, characterId: string) => void;
  onPriority: (userId: string, priority: GoldPriority) => void;
  onToggleGold: (userId: string, characterId: string) => void;
  onToggleRaid: (userId: string, characterId: string, raidId: string) => Promise<string | null>;
}

export default function RaidEligibility(props: Props) {
  const { users, overrides, onImport, onManage } = props;
  const [columns, toggleLayout] = usePersistedFlag("daengmang-weekly-columns", false);
  const [hidePreviews, togglePreviews] = usePersistedFlag("daengmang-hide-member-previews", false);
  // 저장된 숨김 설정이 적용되기 전에 외부 API를 호출하지 않는다.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [order, setOrder] = usePersistedOrder("daengmang-dashboard-user-order", users.map(u => u.id));
  const drag = useDragReorder<string>();
  const missing = MEMBERS.filter(name => !users.some(u =>
    u.nickname === name || u.characters.some(c => c.name === name)
  ));
  const previews = !ready || hidePreviews ? [] : missing;
  const size = users.length + previews.length;
  const layout = columns ? "grid-cols-2 min-[580px]:grid-cols-4" : "min-[580px]:grid-cols-2";

  return (
    <section aria-label="주간 레이드 추천" className="space-y-3 tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">주간 레이드 추천</h1>
          <p className="mt-1 text-xs text-muted">
            실리안 · 등록 {users.length}계정 {users.reduce((n, u) => n + u.characters.length, 0)}캐릭터
            {previews.length > 0 && ` · 미리보기 ${previews.length}계정`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="추천 배치" className="flex rounded-lg border border-border-strong bg-surface p-0.5">
            {[false, true].map(vertical => (
              <button key={String(vertical)} type="button" aria-pressed={columns === vertical}
                onClick={() => { if (columns !== vertical) toggleLayout(); }}
                className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-muted hover:text-foreground aria-pressed:bg-foreground aria-pressed:text-background">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  {vertical ? <path d="M1 2h2v12H1zm4 0h2v12H5zm4 0h2v12H9zm4 0h2v12h-2z"/> :
                    <path d="M1 1h6v6H1zm8 0h6v6H9zM1 9h6v6H1zm8 0h6v6H9z"/>}
                </svg>
                {vertical ? "멤버별 4열" : "네 칸 요약표"}
              </button>
            ))}
          </div>
          <button type="button" className={action} onClick={onManage}><span className="hidden md:inline">입장 조건·</span>보상 편집</button>
          <button type="button" className={action} onClick={() => onImport("")}>+ 유저 추가</button>
        </div>
      </div>
      <div className={`grid items-stretch gap-2 lg:gap-3 ${size > 1 ? layout : ""}`}>
        {order.map((id, i) => {
          const user = users.find(u => u.id === id)!;
          return (
            <div key={id} className={`min-w-0 rounded-xl ${drag.overIndex === i ? "ring-1 ring-muted" : ""}`}
              onDragOver={e => { if (drag.dragIndex !== null) drag.handleDragOver(e, i); }}
              onDrop={drag.dragIndex === null ? undefined : drag.createDropHandler(i, order, setOrder)}>
              <MemberCard {...props} user={user} columns={columns} index={i}
                grip={order.length > 1 && <ReorderGrip label="멤버 순서 변경"
                  onDragStart={drag.handleDragStart(i)} onDragEnd={drag.handleDragEnd} />} />
            </div>
          );
        })}
        {previews.map((name, i) => (
          <PreviewCard key={name} {...props} name={name} columns={columns} index={users.length + i} />
        ))}
        {ready && !size && <p className="rounded-xl border border-dashed border-border-strong p-8 text-center text-sm text-muted">
          유저 추가에서 실리안 캐릭터를 선택해 주세요.
        </p>}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span><b className="text-accent-soft">★</b> 유통 수급 캐릭터</span>
        <span><SupportMark /> 서포터</span>
        <span><AssignmentPin /> 수동 배정</span>
        <span>주 2종 · 레이드별 한 난이도</span>
        {!!previews.length && <span>미리보기는 레벨 상위 6명 유통 기준</span>}
        {!!Object.keys(overrides).length && <span>개인 골드표 보정 적용 중</span>}
        {!!missing.length && <button type="button" className="ml-auto underline underline-offset-4 hover:text-foreground"
          onClick={togglePreviews}>{hidePreviews ? "미등록 멤버 미리보기" : "미리보기 숨기기"}</button>}
      </div>
    </section>
  );
}

type CardProps = Props & { columns: boolean; index: number };

// 미등록 멤버는 추천표와 직접 체크 명단에서 조회만 허용한다.
function PreviewCard({ name, ...props }: CardProps & { name: string }) {
  const { onPreview } = props;
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    fetchRoster(name).then(list => {
      if (!active) return;
      if (!list.length) setError("실리안 캐릭터가 없어요.");
      else {
        const preview = previewUser(name, list);
        setUser(preview);
        onPreview(name, preview);
      }
    }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : "조회에 실패했어요.");
    });
    return () => { active = false; onPreview(name, null); };
  }, [name, attempt, onPreview]);

  if (!user) return (
    <section className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-xl border border-border bg-surface p-4 text-sm">
      <b>{name}</b>
      <p role="status" className="text-center text-xs text-muted">{error || "실리안 캐릭터 조회 중…"}</p>
      {error && <button type="button" className={action} onClick={() => { setError(""); setAttempt(v => v + 1); }}>다시 조회</button>}
    </section>
  );

  return <MemberCard {...props} user={user} preview />;
}

function previewUser(name: string, rows: LostArkCharacter[]): User {
  return {
    id: name, nickname: name, goldPriority: "total", goldTiePreference: [], amajdaItems: [], amajdaChecked: [],
    characters: rows.map((row, i) => ({
      ...row, id: row.name, goldIncluded: i < 6, assignedRaids: [], noGoldRaids: [],
      clearedRaids: [], bonusRaids: [], amajdaItems: [], amajdaChecked: [],
    })),
  };
}

function planFor(c: Character, user: User, raids: RaidDefinition[], overrides: GoldOverrides) {
  const picks = getWeeklyRecommendations(c, userGoldPlan(user), overrides, raids);
  const missing = raids.map(r => raidAccess(c, r)).find(a => a.status === "unknown");
  return { c, picks, reward: sumGold(picks), missing };
}

type Plan = ReturnType<typeof planFor>;

function stats(c: Character) {
  return `Lv. ${c.itemLevel == null ? "—" : stat.format(c.itemLevel)} · 최고 전투력 ${c.combatPower == null ? "—" : stat.format(c.combatPower)}`;
}

function AssignmentPin() {
  return (
    <svg role="img" aria-label="수동 배정" viewBox="0 0 16 16" fill="currentColor"
      className="inline-block size-3 align-[-1px] text-[var(--support-text)]">
      <path d="M9 1 15 7l-1.5 1.5-1-1-3.2 3.2.5 2.1-.9.9L6 10.8 2 14.8l-.8-.8 4-4-2.9-2.9.9-.9 2.1.5 3.2-3.2-1-1z" />
    </svg>
  );
}

function RaidRewardChip({ raid, reward, cleared, assigned }: {
  raid: RaidDefinition; reward: RaidGoldOption; cleared: boolean; assigned: boolean;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!anchor) return;
    const hide = () => setAnchor(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [anchor]);

  return (
    <span onMouseEnter={e => setAnchor(e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => setAnchor(null)} onClick={() => setAnchor(null)}
      className={`rounded px-1 py-px font-medium break-all @md:px-1.5 @md:py-1 ${cleared ? "bg-success-surface text-success-text" : "bg-surface-muted"}`}>
      {cleared ? "✓ " : assigned && <AssignmentPin />}{raid.group} <b className={cleared ? "" : difficultyColor[raid.difficulty]}>{raid.difficulty}</b>
      {anchor && createPortal(
        <span role="tooltip" className="pointer-events-none fixed z-50 grid w-48 gap-1 rounded-xl border border-border-strong bg-card p-3 text-xs text-foreground shadow-xl tabular-nums"
          style={{
            left: Math.max(8, Math.min(anchor.left + anchor.width / 2 - 96, window.innerWidth - 208)),
            ...(anchor.top > 130 ? { bottom: window.innerHeight - anchor.top + 6 } : { top: anchor.bottom + 6 }),
          }}>
          <b className="break-all">{raid.group} {raid.difficulty}</b>
          <span className="flex justify-between border-t border-border pt-1">총 보상 <b>{formatGold(reward.total)}</b></span>
          <span className="flex justify-between text-accent-soft">유통 <b>{formatGold(reward.normal)}</b></span>
          <span className="flex justify-between text-muted">귀속 <b>{formatGold(reward.bound)}</b></span>
        </span>, document.body)}
    </span>
  );
}

function MemberCard(props: CardProps & { user: User; preview?: boolean; grip?: React.ReactNode }) {
  const { user, columns, preview, index, grip, raids, overrides, onImport, onEditUser } = props;
  const [selected, setSelected] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const plans = user.characters.map(c => planFor(c, user, raids, overrides));
  const total = sumGold(plans.map(p => p.reward));
  const earned = getUserWeeklyGold(user, overrides, raids);
  const count = plans.filter(p => p.c.goldIncluded).length;
  const missing = plans.filter(p => p.missing).length;
  const pending = missing > 0 && plans.every(p => !p.picks.length);
  const pageSize = columns ? 5 : 3;
  const pages = Math.max(1, Math.ceil(plans.length / pageSize));
  const page = Math.min(pages - 1, Math.floor(offset / pageSize));
  const selectedPlan = plans.find(p => p.c.id === selected);

  return (
    <section aria-label={user.nickname} className="@container flex h-full min-w-0 flex-col rounded-xl border border-border bg-surface">
      <div className={`space-y-1 px-2 py-2 @md:px-4 ${columns ? "min-h-32 @min-[220px]:min-h-24 @min-[325px]:min-h-20" : ""}`}>
        <div className="flex flex-col items-start justify-between gap-1 @min-[220px]:flex-row @min-[220px]:items-center">
          <div className="flex min-w-0 max-w-full items-center gap-1.5">
            {grip}
            <span className={`size-2 shrink-0 rounded-full ${dots[index % dots.length]}`} />
            <h2 title={user.nickname} className="truncate text-xs font-bold tracking-tight @min-[220px]:text-sm @md:text-base">{user.nickname}</h2>
            <span className="hidden shrink-0 text-[11px] text-muted @min-[220px]:inline">{plans.length}명</span>
          </div>
          {(preview || onEditUser) && (
            <button type="button" onClick={() => preview ? onImport(user.nickname) : onEditUser?.(user.id)}
              className="shrink-0 rounded-md border border-border px-2 py-1 text-[11px] text-muted hover:bg-card-hover hover:text-foreground">
              {preview ? "선택 등록" : "계정 관리"}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-muted @sm:gap-x-3 @sm:text-xs">
          <span className={columns ? "w-full @min-[325px]:w-auto" : ""}>{missing && !pending ? "확인분 예상" : "예상"} <b className={columns ? "text-base font-bold text-foreground" : "text-sm font-bold text-foreground @sm:text-base"}>{pending ? "집계 대기" : formatGold(total.total)}</b></span>
          {!pending && <>
            <span>유통 <b className="text-xs font-semibold text-accent-soft @sm:text-sm">{formatGold(total.normal)}</b></span>
            <span>귀속 <b className="font-medium text-foreground">{formatGold(total.bound)}</b></span>
          </>}
          {!!missing && <span>스펙 미확인 {missing}명</span>}
        </div>
      </div>
      {!columns && <div className={`${cells} border-y border-border bg-surface-muted py-1 text-[11px] text-muted`}>
        <span>캐릭터<span className="block text-[10px] @sm:hidden">레벨 · 최고 전투력</span></span><span>추천 레이드</span><span className="text-right">예상 골드</span>
      </div>}
      <div className={`flex-1 divide-y divide-border ${columns ? "border-t border-border" : ""}`}>
        {plans.slice(page * pageSize, (page + 1) * pageSize).map(({ c, picks, reward, missing }) => (
          <button key={c.id} type="button" aria-haspopup="dialog" onClick={() => setSelected(c.id)}
            className={`w-full text-left hover:bg-card-hover ${columns ? "grid grid-cols-1 gap-1 px-2 py-2 @min-[225px]:grid-cols-[minmax(0,1fr)_auto] @sm:px-3" : cells + " py-1 @sm:py-1.5"}`}>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold" title={c.name}>
                {c.goldIncluded && <span className="text-accent-soft">★ </span>}{c.role === "support" && <SupportMark />} {c.name}
              </span>
              <span className={`hidden text-[11px] text-muted ${columns ? "@min-[255px]:block" : "@sm:block"}`}>{stats(c)}</span>
              <span className={`block text-[11px] text-muted ${columns ? "@min-[255px]:hidden" : "@sm:hidden"}`} title={stats(c)}>
                {columns && "Lv. "}{c.itemLevel == null ? "—" : stat.format(c.itemLevel)} · {c.combatPower == null ? "—" : stat.format(c.combatPower)}
              </span>
            </span>
            <span className={`flex flex-wrap items-center gap-0.5 text-[11px] @sm:gap-1 ${columns ? "min-h-10 @min-[195px]:min-h-5 @min-[225px]:col-span-2 @min-[225px]:row-start-2" : "min-h-10 @sm:min-h-5"}`}>
              {picks.map(pick => {
                const r = raids.find(r => r.id === pick.raidId)!;
                const cleared = c.clearedRaids.includes(r.id);
                return <RaidRewardChip key={r.id} raid={r} reward={pick} cleared={cleared} assigned={c.assignedRaids.includes(r.id)} />;
              })}
              {!picks.length && <span className="text-muted">{missing?.reason ?? (raids.length ? "입장 조건 미달" : "레이드 없음")}</span>}
            </span>
            <span className="text-right text-[11px] font-semibold @sm:text-xs">
              {missing && !picks.length ? "—" : formatGold(reward.total)}
            </span>
          </button>
        ))}
        {!plans.length && <button type="button" onClick={() => onImport(user.nickname)}
          className="w-full p-6 text-xs text-muted hover:text-foreground">+ 캐릭터 불러오기</button>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-1 border-t border-border px-2 py-0.5 text-[11px] text-muted @md:px-4">
        {preview ? <span>미리보기 · 미등록</span> : (
          <span>획득 <b className="font-semibold text-foreground">{formatGold(earned.total)}</b> · 유통 <b className="font-semibold text-accent-soft">{formatGold(earned.normal)}</b></span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {([-1, 1] as const).map(dir => (
            <span key={dir} className="flex items-center gap-1">
              {dir === 1 && <span aria-live="polite">{page + 1} / {pages}</span>}
              <button type="button" aria-label={`${user.nickname} ${dir < 0 ? "이전" : "다음"} 캐릭터`}
                disabled={page + dir < 0 || page + dir >= pages} onClick={() => setOffset((page + dir) * pageSize)}
                className="grid size-7 place-items-center rounded-md hover:bg-card-hover hover:text-foreground disabled:opacity-30">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d={dir < 0 ? "m10 3-5 5 5 5" : "m6 3 5 5-5 5"} />
                </svg>
              </button>
            </span>
          ))}
        </div>
      </div>
      {selectedPlan && <CharacterDetails {...props} plan={selectedPlan} count={count} close={() => setSelected(null)} />}
    </section>
  );
}

function CharacterDetails({
  plan, user, raids, overrides, preview, count, close, onToggleGold, onToggleRaid, onEditCharacter, onPriority, onImport,
}: Props & { user: User; plan: Plan; preview?: boolean; count: number; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  const { c, reward, picks, missing } = plan;
  const groups = getRaidGroups(raids).map(name => ({ name, entries: raidsByGroup(name, raids) }));
  const recommended = new Set(picks.map(r => r.raidId));
  const cleared = new Set(c.clearedRaids);
  return (
    <dialog ref={dialog} onCancel={close} aria-label={`${c.name} 레이드 상세`}
      onClick={e => {
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
      }}
      className="daengmang-scroll fixed inset-0 m-auto max-h-[90dvh] w-[min(64rem,94vw)] max-w-none overflow-y-auto overscroll-contain rounded-2xl border border-border-strong bg-surface text-foreground shadow-xl backdrop:bg-black/55">
      <div className="sticky top-0 flex items-center justify-between gap-2 border-b border-border bg-surface px-5 py-3">
        <div>
          <p className="text-xs text-muted">{user.nickname} · {preview ? "미리보기" : "주간 레이드 추천"}</p>
          <h2 className="text-lg font-bold break-all">{c.role === "support" && <SupportMark />} {c.name}</h2>
          <p className="text-xs text-muted">{stats(c)}</p>
        </div>
        <button type="button" aria-label="닫기" onClick={close} className="size-9 rounded-lg text-xl text-muted hover:bg-card-hover">×</button>
      </div>
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <p className="text-sm font-semibold">{missing && !picks.length ? "집계 대기" :
              `주간 예상 ${formatGold(reward.total)} · 유통 ${formatGold(reward.normal)} · 귀속 ${formatGold(reward.bound)}`}</p>
            <p className="mt-1 text-muted">{missing ? "스펙 미확인 난이도는 추천에서 제외했어요." :
              "수동 배정을 우선하고 남은 자리는 자동 추천해요. 주 2종까지"}</p>
            {saveError && <p role="alert" className="mt-1 text-danger-text">{saveError}</p>}
          </div>
          {preview ? <button type="button" className={action} onClick={() => { close(); onImport(user.nickname); }}>캐릭터 선택 등록</button> :
            <div className="flex flex-wrap items-center gap-2">
              <select className={action} aria-label="추천 기준" value={user.goldPriority}
                onChange={e => onPriority(user.id, e.target.value === "normal" ? "normal" : "total")}>
                <option value="total">총 골드 우선</option><option value="normal">유통 우선</option>
              </select>
              <button type="button" disabled={!c.goldIncluded && count >= 6} onClick={() => onToggleGold(user.id, c.id)}
                className={`${action} disabled:text-muted`}>
                {c.goldIncluded ? "유통 수급 해제" : count >= 6 ? "유통 수급 6명 지정됨" : "유통 수급 지정"} ({count}/6)
              </button>
              {onEditCharacter && (
                <button type="button" className={action} onClick={() => { close(); onEditCharacter(user.id, c.id); }}>캐릭터 관리</button>
              )}
            </div>}
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          {groups.map(({ name, entries }) => (
            <section key={name} className="divide-y divide-border rounded-xl border border-border bg-card px-3">
              <h3 className="py-2.5 text-sm font-semibold">{name}</h3>
              {entries.map((r) => {
                const access = raidAccess(c, r);
                const gold = picks.find(p => p.raidId === r.id) ?? characterReward(c, r, overrides);
                const assigned = c.assignedRaids.includes(r.id);
                const blocked = assignmentBlockReason(c, r, raids);
                return (
                  <div key={r.id} className="space-y-1 py-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <b className={recommended.has(r.id) ? "text-success-text" : ""}>
                        {assigned ? <AssignmentPin /> : recommended.has(r.id) && !cleared.has(r.id) && "★ "}{r.difficulty || r.label}
                        {recommended.has(r.id) && !cleared.has(r.id) && (
                          <span className="ml-1.5 text-[11px] font-medium">{assigned ? "수동 배정" : "자동 추천"}</span>
                        )}
                      </b>
                      {cleared.has(r.id) ? <span className="text-success-text">클리어 완료</span>
                        : preview ? <span className="text-muted">{access.reason}</span>
                        : !assigned && blocked ? <span className="text-muted">{blocked}</span>
                        : <button type="button" disabled={saving !== null}
                          aria-label={`${r.group} ${r.difficulty} ${assigned ? "배정 해제" : "배정"}`}
                          className="rounded-md border border-border-strong px-2 py-1 hover:bg-surface-muted disabled:opacity-60"
                          onClick={async () => {
                            setSaving(r.id);
                            setSaveError(null);
                            try {
                              setSaveError(await onToggleRaid(user.id, c.id, r.id));
                            } finally {
                              setSaving(null);
                            }
                          }}>{saving === r.id ? "저장 중…" : assigned ? "배정 해제" : "+ 배정"}</button>}
                    </div>
                    <p className="text-muted">Lv. {r.requiredLevel} · 전투력 {r.requiredCombatPower.toLocaleString("ko-KR")}</p>
                    {assigned && !cleared.has(r.id) && access.status !== "open" && <p className="text-danger-text">{access.reason}</p>}
                    <p>{formatGold(gold.total)} · 유통 {formatGold(gold.normal)} / 귀속 {formatGold(gold.bound)}</p>
                    {r.itemRewards && <p className="whitespace-pre-line break-all text-muted">{r.itemRewards}</p>}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
