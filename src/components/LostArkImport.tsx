"use client";

import { useEffect, useRef, useState } from "react";
import { fetchRoster } from "@/lib/api/raid-api";
import { MEMBERS } from "@/lib/members";
import { SupportMark } from "@/components/ui/RoleBadge";
import { getRaidGroups, raidAccess, raidsByGroup, type RaidDefinition } from "@/lib/raids";
import type { LostArkCharacter, User } from "@/lib/types";

const number = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const columns = "grid grid-cols-[1rem_minmax(0,1fr)_4.3rem_4.7rem] items-center gap-2 px-3 sm:grid-cols-[1rem_minmax(0,1fr)_6rem_6rem] sm:gap-3 sm:px-5";

function RosterSkeleton({ name, registered }: { name: string; registered: number }) {
  return (
    <div role="status" className="min-h-20 flex-1 overflow-hidden">
      <span className="sr-only">{name}의 실리안 캐릭터를 불러오는 중…</span>
      <div aria-hidden="true" className="divide-y divide-border">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className={`${columns} py-3`}>
            <span className="skeleton size-4" />
            <span className="flex min-w-0 flex-col justify-center gap-1.5 sm:min-h-5">
              <span className={`skeleton h-4 max-w-full ${["w-24", "w-32", "w-16"][i % 3]}`} />
              {i < registered && <span className="skeleton h-2.5 w-8 sm:my-1" />}
            </span>
            <span className="skeleton h-3 w-14 justify-self-end" />
            <span className="skeleton h-3 w-14 justify-self-end" />
            <span className={`skeleton col-span-3 col-start-2 my-1 h-2.5 ${i % 2 ? "w-2/3" : "w-5/6"}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function LostArkImport({ users, raids, initialName = MEMBERS[0], onRegister, onRemove, onClose }: {
  initialName?: string;
  users: User[];
  raids: RaidDefinition[];
  onRegister: (nickname: string, names: string[]) => Promise<void>;
  onRemove: (userId: string) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState(initialName);
  const [query, setQuery] = useState({ name: initialName });
  const [rows, setRows] = useState<LostArkCharacter[]>([]);
  const [choices, setChoices] = useState(new Map<string, boolean>());
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    let active = true;
    fetchRoster(query.name).then((list) => {
      if (active) setRows(list);
    }).catch((e) => {
      if (active) setError(e instanceof Error ? e.message : "조회에 실패했어요.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [query]);

  function search(name: string) {
    if (!name.trim() || saving) return;
    setInput(name.trim());
    setRows([]);
    setChoices(new Map());
    setConfirmId(null);
    setError("");
    setLoading(true);
    setQuery({ name: name.trim() });
  }

  const current = users.find((user) => user.nickname.toLowerCase() === query.name.toLowerCase());
  const owners = new Map(users.flatMap((u) => u.characters.map((c) => [c.name, u] as const)));
  const shortcuts = [...new Set([...MEMBERS, ...users.map(u => u.nickname)])];
  const available = rows.filter((c) => !owners.has(c.name) || owners.get(c.name) === current);
  // 서버 폴링이 돌아도 직접 바꾼 체크는 유지하고, 다른 유저의 캐릭터는 제출하지 않는다.
  const selected = available.filter(c => choices.get(c.name) ?? owners.has(c.name)).map(c => c.name);
  const all = available.length > 0 && selected.length === available.length;
  const changed = input.trim() !== query.name;
  const confirming = !changed && current && current.id === confirmId;
  const groups = getRaidGroups(raids);

  async function remove() {
    if (saving || !confirming || !current) return;
    setSaving(true);
    setError("");
    try {
      await onRemove(current.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "유저 삭제에 실패했어요.");
      setSaving(false);
      setConfirmId(null);
    }
  }

  async function register() {
    if (saving || changed || !selected.length) return;
    setSaving(true);
    setError("");
    try {
      await onRegister(query.name, selected);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "등록에 실패했어요.");
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="import-title"
      onCancel={(e) => { e.preventDefault(); if (!saving) onClose(); }}
      onClick={e => {
        if (saving || e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose();
      }}
      className="daengmang-scroll fixed inset-0 m-auto h-[min(48rem,90dvh)] max-h-none w-[min(36rem,94vw)] max-w-none overflow-y-auto overscroll-contain rounded-2xl border border-border-strong bg-surface text-foreground shadow-xl backdrop:bg-black/55"
    >
      <div className="flex h-full flex-col [&>footer]:shrink-0">
        <header className="shrink-0 space-y-3 p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <h2 id="import-title" className="text-lg font-semibold tracking-tight">실리안 유저 추가</h2>
            <button type="button" aria-label="닫기" disabled={saving} onClick={onClose}
              className="size-8 rounded-lg text-xl text-muted hover:bg-surface-muted hover:text-foreground">×</button>
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); search(input); }}>
            <input
              aria-label="대표 캐릭터 닉네임"
              placeholder="대표 캐릭터 닉네임"
              value={input}
              maxLength={24}
              disabled={saving}
              onChange={(e) => { setInput(e.target.value); setConfirmId(null); }}
              onFocus={(e) => e.target.select()}
              className="min-w-0 flex-1 rounded-lg border border-border-strong bg-input px-3 py-2 text-sm focus:border-muted focus:outline-none"
            />
            <button type="submit" disabled={saving || !input.trim() || (loading && !changed)}
              className="rounded-lg border border-border-strong px-4 text-sm font-semibold hover:bg-card-hover disabled:opacity-50">조회</button>
          </form>
          <div className="daengmang-scroll flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
            {shortcuts.map((name) => (
              <button key={name} type="button" onClick={() => search(name)} disabled={saving}
                aria-pressed={!changed && name === query.name}
                className="rounded-full border border-border px-2.5 py-1.5 text-xs text-muted hover:text-foreground aria-pressed:border-foreground aria-pressed:font-semibold aria-pressed:text-foreground">
                {name}
              </button>
            ))}
          </div>
        </header>

        {error && !changed && <p role="alert" className="shrink-0 bg-danger-surface px-5 py-3 text-sm text-danger-text">{error}</p>}
        {changed || (!loading && !rows.length) ? (
          <div role="status" className="content-enter grid min-h-20 flex-1 place-items-center border-t border-border px-4 text-center text-sm text-muted">
            {changed ? "대표 캐릭터 닉네임을 입력하고 조회해 주세요."
              : error ? "닉네임을 확인하고 다시 조회해 주세요." : "실리안 서버에 등록할 수 있는 캐릭터가 없어요."}
          </div>
        ) : (
          <>
            <div className={`${columns} shrink-0 border-y border-border bg-surface-muted py-2.5 text-right text-xs text-muted`}>
              <input type="checkbox" aria-label="전체 선택" checked={all}
                disabled={saving || !available.length} className="size-4 accent-foreground"
                onChange={() => setChoices(new Map(available.map(c => [c.name, !all])))} />
              <span className="text-left">닉네임{!loading && ` · ${rows.length}명`}</span>
              <span>아이템 레벨</span><span>최고 전투력</span>
            </div>
            {loading ? <RosterSkeleton name={query.name} registered={current?.characters.length ?? 0} /> : (
              <div key={query.name} className="content-enter daengmang-scroll min-h-20 flex-1 divide-y divide-border overflow-y-auto overscroll-contain">
                {rows.map((c) => {
                  const owner = owners.get(c.name);
                  const locked = !!owner && owner !== current;
                  const checked = locked || selected.includes(c.name);
                  const eligible = raids.filter((r) => raidAccess(c, r).status === "open");
                  const availableRaids = groups.flatMap((name) => {
                    const levels = raidsByGroup(name, eligible);
                    return levels.length ? [`${name} ${levels.map((r) => r.difficulty).filter(Boolean).join("/")}`] : [];
                  });
                  return (
                    <label key={c.name}
                      className={`${columns} cursor-pointer py-3 text-right text-xs tabular-nums hover:bg-card-hover sm:text-sm ${checked ? "bg-surface-muted font-semibold" : ""}`}>
                      <input type="checkbox" aria-label={c.name} className="size-4 accent-foreground"
                        checked={checked} disabled={saving || locked}
                        onChange={() => setChoices(prev => new Map(prev).set(c.name, !checked))} />
                      <span className="break-all text-left">
                        {c.role === "support" && <SupportMark />} {c.name}
                        {owner && <small className="block text-muted">{owner === current ? "등록됨" : `${owner.nickname}에 등록됨`}</small>}
                      </span>
                      <span>{number.format(c.itemLevel)}</span>
                      <span>{c.combatPower === null ? "—" : number.format(c.combatPower)}</span>
                      <span className="col-span-3 col-start-2 text-left text-[11px] leading-relaxed text-muted">
                        {availableRaids.join(" · ") || (raids.some((r) => raidAccess(c, r).status === "unknown")
                          ? "전투력 확인 필요" : "입장 가능한 레이드 없음")}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </>
        )}
        {confirming && current ? (
          <footer role="alert" className="space-y-3 border-t border-border p-4 text-sm sm:px-5">
            <p><b>{current.nickname}</b> 유저와 등록 캐릭터 {current.characters.length}개를 삭제할까요?</p>
            <p className="text-xs text-muted">선택 여부와 관계없이 이 유저의 레이드 배정, 클리어 기록, 아맞다 목록이 모두 삭제돼요.</p>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={saving} onClick={() => setConfirmId(null)}
                className="rounded-lg border border-border px-4 py-2 hover:bg-card-hover">취소</button>
              <button type="button" disabled={saving} onClick={remove}
                className="rounded-lg border border-danger-border bg-danger-surface px-4 py-2 font-semibold text-danger-text">
                {saving ? "삭제 중…" : "삭제 확정"}
              </button>
            </div>
          </footer>
        ) : (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border p-4 sm:px-5">
          <p className="w-full text-xs leading-relaxed text-muted">
            {current && !changed ? "선택한 캐릭터만 추가·갱신해요. 체크를 풀어도 기존 캐릭터는 유지돼요." : "등록할 캐릭터를 선택해 주세요."}
            {!changed && rows.some((c) => c.combatPower === null) && (
              <span className="block">전투력 정보가 없으면 — 로 표시해요.</span>
            )}
          </p>
          {current && !changed && (
            <button type="button" disabled={saving} onClick={() => setConfirmId(current.id)}
              className="rounded-lg px-2.5 py-2 text-xs font-semibold text-danger-text hover:bg-danger-surface">유저 삭제</button>
          )}
          <button type="button" onClick={register} disabled={saving || changed || !selected.length}
            className="ml-auto shrink-0 rounded-lg bg-foreground px-4 py-2.5 text-sm font-semibold text-background disabled:opacity-40">
            {saving ? "저장 중…" : loading && !changed ? "조회 중…" : `${changed ? 0 : selected.length}명 ${current ? "반영" : "등록"}`}
          </button>
        </footer>
        )}
      </div>
    </dialog>
  );
}
