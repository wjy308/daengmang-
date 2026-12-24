"use client";

import { useEffect, useRef, useState } from "react";
import { fetchRoster } from "@/lib/api/raid-api";
import { SupportMark } from "@/components/ui/RoleBadge";
import { getRaidGroups, raidAccess, raidsByGroup, type RaidDefinition } from "@/lib/raids";
import type { LostArkCharacter, User } from "@/lib/types";

export const MEMBERS = ["김웨지감자", "얌후이", "얌전한냥아치김댕댕", "호크뿔찌"];
const number = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const columns = "grid grid-cols-[1rem_minmax(0,1fr)_4.3rem_4.7rem] items-center gap-2 px-3 sm:grid-cols-[1rem_minmax(0,1fr)_6rem_6rem] sm:gap-3 sm:px-5";

export default function LostArkImport({ users, raids, initialName = MEMBERS[0], onRegister, onClose }: {
  initialName?: string;
  users: User[];
  raids: RaidDefinition[];
  onRegister: (nickname: string, names: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, setInput] = useState(initialName);
  const [query, setQuery] = useState({ name: initialName });
  const [rows, setRows] = useState<LostArkCharacter[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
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
    setSelected([]);
    setError("");
    setLoading(true);
    setQuery({ name: name.trim() });
  }

  const current = users.find((user) => user.nickname.toLowerCase() === query.name.toLowerCase());
  const owners = new Map(users.flatMap((u) => u.characters.map((c) => [c.name, u] as const)));
  const available = rows.filter((c) => !owners.has(c.name) || owners.get(c.name) === current);
  const all = available.length > 0 && available.every((c) => selected.includes(c.name));
  const changed = input.trim() !== query.name;
  const groups = getRaidGroups(raids);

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
      className="fixed inset-0 m-auto w-[min(36rem,94vw)] max-w-none rounded-2xl border border-border-strong bg-surface text-foreground shadow-xl backdrop:bg-black/55"
    >
      <div className="flex max-h-[90dvh] flex-col">
        <header className="space-y-3 p-4 sm:p-5">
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
              onChange={(e) => setInput(e.target.value)}
              onFocus={(e) => e.target.select()}
              className="min-w-0 flex-1 rounded-lg border border-border-strong bg-input px-3 py-2 text-sm focus:border-muted focus:outline-none"
            />
            <button type="submit" disabled={saving || !input.trim() || (loading && !changed)}
              className="rounded-lg border border-border-strong px-4 text-sm font-semibold hover:bg-card-hover disabled:opacity-50">조회</button>
          </form>
          <div className="flex flex-wrap gap-1.5">
            {MEMBERS.map((name) => (
              <button key={name} type="button" onClick={() => search(name)} disabled={saving}
                aria-pressed={!changed && name === query.name}
                className="rounded-full border border-border px-2.5 py-1.5 text-xs text-muted hover:text-foreground aria-pressed:border-foreground aria-pressed:font-semibold aria-pressed:text-foreground">
                {name}
              </button>
            ))}
          </div>
        </header>

        {error && <p role="alert" className="bg-danger-surface px-5 py-3 text-sm text-danger-text">{error}</p>}
        {changed || loading || !rows.length ? (
          <div role="status" className="border-t border-border px-4 py-12 text-center text-sm text-muted">
            {changed ? "대표 캐릭터 닉네임을 입력하고 조회해 주세요."
              : loading ? `${query.name}의 실리안 캐릭터를 불러오는 중…`
              : error ? "닉네임을 확인하고 다시 조회해 주세요." : "실리안 서버에 등록할 수 있는 캐릭터가 없어요."}
          </div>
        ) : (
          <>
            <div className={`${columns} border-y border-border bg-surface-muted py-2.5 text-right text-xs text-muted`}>
              <input type="checkbox" aria-label="전체 선택" checked={all}
                disabled={saving || !available.length} className="size-4 accent-foreground"
                onChange={() => setSelected(all ? [] : available.map((c) => c.name))} />
              <span className="text-left">닉네임 · {rows.length}명</span>
              <span>아이템 레벨</span><span>최고 전투력</span>
            </div>
            <div key={query.name} className="daengmang-scroll min-h-0 divide-y divide-border overflow-y-auto overscroll-contain">
              {rows.map((c) => {
                const owner = owners.get(c.name);
                const checked = selected.includes(c.name);
                const eligible = raids.filter((r) => raidAccess(c, r).status === "open");
                const availableRaids = groups.flatMap((name) => {
                  const levels = raidsByGroup(name, eligible);
                  return levels.length ? [`${name} ${levels.map((r) => r.difficulty).filter(Boolean).join("/")}`] : [];
                });
                return (
                  <label key={c.name}
                    className={`${columns} cursor-pointer py-3 text-right text-xs tabular-nums hover:bg-card-hover sm:text-sm ${checked ? "bg-surface-muted font-semibold" : ""}`}>
                    <input type="checkbox" aria-label={c.name} className="size-4 accent-foreground"
                      checked={checked} disabled={saving || (!!owner && owner !== current)}
                      onChange={() => setSelected((prev) => checked ? prev.filter((n) => n !== c.name) : [...prev, c.name])} />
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
          </>
        )}
        <footer className="flex items-center justify-between gap-3 border-t border-border p-4 sm:px-5">
          <p className="text-xs leading-relaxed text-muted">
            {current ? "기존 캐릭터는 유지하고 선택한 캐릭터만 추가·갱신해요." : "등록할 캐릭터를 선택해 주세요."}
            {!changed && rows.some((c) => c.combatPower === null) && (
              <span className="block">전투력 정보가 없으면 — 로 표시해요.</span>
            )}
          </p>
          <button type="button" onClick={register} disabled={saving || changed || !selected.length}
            className="shrink-0 rounded-lg bg-foreground px-4 py-2.5 text-sm font-semibold text-background disabled:opacity-40">
            {saving ? "저장 중…" : `${changed ? 0 : selected.length}명 ${current ? "반영" : "등록"}`}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
