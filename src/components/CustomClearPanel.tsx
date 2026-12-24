"use client";

import { useCallback, useMemo, useState, type CSSProperties } from "react";
import { useClearPanelOrder } from "@/hooks/useClearPanelOrder";
import { useDragReorder } from "@/hooks/useDragReorder";
import { applySavedOrder, reorderSubset } from "@/lib/reorder";
import { buildRoster } from "@/lib/roster";
import { DEFAULT_RAID_DEFINITIONS, type RaidDefinition, type RaidId } from "@/lib/raids";
import type { User } from "@/lib/types";
import { getWeeklyRecommendations, userGoldPlan } from "@/lib/gold";
import type { GoldOverrides } from "@/lib/gold-overrides";
import RoleBadge from "@/components/ui/RoleBadge";
import MascotCursor from "@/components/ui/MascotCursor";
import ReorderGrip from "@/components/ui/ReorderGrip";

/** 드래그 중인 항목·놓일 자리 표시 (Dashboard 순서 변경과 같은 모양) */
function dragStateClass(isDragging: boolean, isOver: boolean): string {
  if (isDragging) return "scale-[0.98] opacity-35";
  if (isOver) return "ring-2 ring-accent/35 ring-offset-1 ring-offset-background";
  return "";
}

export interface PartyClearMember {
  userId: string;
  characterId: string;
}

type SelectedMember = PartyClearMember;

/**
 * 골드 수급 대상은 ★ 마커와 이름 글자색으로만 구분한다.
 * 배경·테두리까지 물들이면 명단이 번쩍여서 선택·클리어 상태가 오히려 안 보인다.
 */
function charButtonStyle(
  isSelected: boolean,
  alreadyCleared: boolean,
  blockedByUser: boolean,
): CSSProperties {
  if (blockedByUser) {
    return { borderColor: "var(--border)", background: "var(--card)", opacity: 0.35 };
  }
  if (alreadyCleared && isSelected) {
    return {
      borderColor: "var(--danger-border)",
      background: "var(--danger-surface)",
      color: "var(--danger-text)",
    };
  }
  if (alreadyCleared) {
    return {
      borderColor: "var(--success-border)",
      background: "var(--chip-cleared-bg)",
      color: "var(--chip-cleared-text)",
      opacity: 0.85,
    };
  }
  if (isSelected) {
    return {
      borderColor: "var(--accent)",
      background: "var(--chip-gold-bg)",
      color: "var(--accent-soft)",
    };
  }
  return {
    borderColor: "var(--border)",
    background: "var(--card)",
  };
}

export interface PartyClearSubmitPayload {
  raidId: RaidId;
  toMark: PartyClearMember[];
  toCancel: PartyClearMember[];
}

export default function CustomClearPanel({
  users,
  previews,
  onImport,
  goldOverrides,
  raids = DEFAULT_RAID_DEFINITIONS,
  onPartyClearSubmit,
}: {
  users: User[];
  previews: User[];
  onImport: (name: string) => void;
  goldOverrides?: GoldOverrides;
  raids?: RaidDefinition[];
  onPartyClearSubmit: (payload: PartyClearSubmitPayload) => void;
}) {
  const [raidId, setRaidId] = useState<RaidId | null>(null);
  const [selection, setSelected] = useState<SelectedMember[]>([]);
  const [clearing, setClearing] = useState(false);
  const [mascotPos, setMascotPos] = useState<{ x: number; y: number } | null>(
    null,
  );

  const roster = useMemo(() => buildRoster(users), [users]);
  const hasCharacters = roster.length > 0 || previews.length > 0;

  const { order, saveRaidOrder, saveUserOrder, error: orderError } =
    useClearPanelOrder();
  const raidDrag = useDragReorder<string>();
  const userDrag = useDragReorder<string>();

  const orderedRaids = useMemo(() => {
    const byId = new Map(raids.map((raid) => [raid.id, raid]));
    return applySavedOrder(order.raidIds, raids.map((raid) => raid.id)).map(
      (id) => byId.get(id)!,
    );
  }, [raids, order.raidIds]);
  const orderedRaidIds = orderedRaids.map((raid) => raid.id);

  /** 표시 중인 등록 유저만 이동하고 저장은 전체 등록 순서로 한다. */
  const fullUserOrder = useMemo(
    () => applySavedOrder(order.userIds, users.map((u) => u.id)),
    [users, order.userIds],
  );

  const usersWithChars = useMemo(() => {
    const rank = new Map(fullUserOrder.map((id, i) => [id, i]));
    return users
      .filter((u) => u.characters.length > 0)
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  }, [users, fullUserOrder]);

  // 추천표와 완전히 같은 주간 목록을 사용한다. 이미 깬 난이도도 취소할 수 있다.
  const byRaid = useMemo(() => {
    const result = new Map<string, User[]>();
    for (const user of [...usersWithChars, ...previews]) {
      const grouped = new Map<string, User["characters"]>();
      for (const c of user.characters) {
        const picks = getWeeklyRecommendations(c, userGoldPlan(user), goldOverrides, raids);
        for (const { raidId: id } of picks) {
          const characters = grouped.get(id) ?? [];
          characters.push(c);
          grouped.set(id, characters);
        }
      }
      for (const [id, characters] of grouped) {
        const list = result.get(id) ?? [];
        list.push({ ...user, characters });
        result.set(id, list);
      }
    }
    return result;
  }, [usersWithChars, previews, raids, goldOverrides]);

  const usersForRaid = raidId ? byRaid.get(raidId) ?? [] : [];
  const previewIds = new Set(previews.map(u => u.id));
  const visibleUserIds = usersForRaid.map(u => u.id).filter(id => !previewIds.has(id));
  const selected = selection.filter(m => usersForRaid.some(u =>
    u.id === m.userId && !previewIds.has(u.id) && u.characters.some(c => c.id === m.characterId)
  ));
  const selectedCharacterIds = new Set(selected.map(s => s.characterId));
  const selectedUserIds = new Set(selected.map(s => s.userId));

  const isAlreadyCleared = useCallback(
    (m: SelectedMember) => {
      if (!raidId) return false;
      const entry = roster.find((e) => e.character.id === m.characterId);
      return entry?.character.clearedRaids.includes(raidId) ?? false;
    },
    [raidId, roster],
  );

  const toggleCharacter = (userId: string, characterId: string) => {
    if (selectedCharacterIds.has(characterId)) {
      setSelected((prev) => prev.filter((s) => s.characterId !== characterId));
      return;
    }
    setSelected((prev) => [
      ...prev.filter((s) => s.userId !== userId),
      { userId, characterId },
    ]);
  };

  const handleRaidChange = (nextRaidId: RaidId) => {
    setRaidId(nextRaidId);
    setSelected([]);
  };

  const handleSubmit = () => {
    if (!raidId || selected.length === 0) return;
    setClearing(true);

    const toCancel = selected.filter(isAlreadyCleared);
    const toMark = selected.filter((m) => !isAlreadyCleared(m));

    try {
      onPartyClearSubmit({ raidId, toMark, toCancel });
      setSelected([]);
    } finally {
      setClearing(false);
    }
  };

  const toCancelCount = raidId
    ? selected.filter(isAlreadyCleared).length
    : 0;
  const toMarkCount = selected.length - toCancelCount;
  const submitDisabled = !raidId || selected.length === 0 || clearing;
  /** 취소만 하는 경우 — 버튼 색과 커서가 취소 톤으로 바뀐다 */
  const cancelOnly = toCancelCount > 0 && toMarkCount === 0;

  if (!hasCharacters) return null;

  return (
    <section className="rounded-xl border border-border bg-surface-muted p-4 lg:p-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h3 className="font-semibold tracking-tight">직접 클리어 체크</h3>
          <p className="mt-0.5 text-sm text-muted lg:text-xs">
            주간 추천과 직접 배정한 레이드에서 같이 간 캐릭터를 선택하세요.
          </p>
          {orderError && (
            <p className="mt-1 text-xs text-[var(--danger-text)]">{orderError}</p>
          )}
        </div>
        {raidId && selected.length > 0 && (
          <div className="rounded-lg border border-border bg-card px-3 py-2 lg:max-w-md lg:shrink-0">
            <p className="text-[10px] text-muted">선택</p>
            <p className="mt-0.5 text-xs lg:text-sm">
              {selected
                .map((member) => {
                  const entry = roster.find(
                    (e) => e.character.id === member.characterId,
                  );
                  return entry
                    ? `${entry.userNickname}/${entry.character.name}`
                    : "";
                })
                .filter(Boolean)
                .join(" · ")}
              <span className="ml-1 text-muted">({selected.length}명)</span>
            </p>
          </div>
        )}
      </div>

      <div className="mt-4 space-y-4 lg:grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)] lg:items-start lg:gap-6 lg:space-y-0">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-muted">
            1. 레이드
            <span className="ml-2 font-normal text-muted-subtle">
              끌어서 순서 변경
            </span>
          </p>
          <div className="flex flex-wrap gap-1.5 lg:gap-1.5">
            {orderedRaids.map((raid, index) => (
              <button
                key={raid.id}
                type="button"
                draggable
                onClick={() => handleRaidChange(raid.id)}
                onDragStart={(e) => raidDrag.handleDragStart(index, e.currentTarget)(e)}
                onDragEnd={raidDrag.handleDragEnd}
                // 유저 카드를 끄는 중에는 반응하지 않는다
                onDragOver={(e) => {
                  if (raidDrag.dragIndex !== null) raidDrag.handleDragOver(e, index);
                }}
                onDrop={(e) => {
                  if (raidDrag.dragIndex !== null) {
                    raidDrag.createDropHandler(index, orderedRaidIds, saveRaidOrder)(e);
                  }
                }}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition lg:text-[10px] ${
                  raidId === raid.id
                    ? "border-accent bg-[var(--chip-gold-bg)] text-accent-soft"
                    : "border-border bg-card text-muted hover:border-border-strong"
                } ${dragStateClass(
                  raidDrag.dragIndex === index,
                  raidDrag.overIndex === index && raidDrag.dragIndex !== index,
                )}`}
              >
                {raid.label} · {byRaid.get(raid.id)?.reduce((n, u) => n + u.characters.length, 0) ?? 0}명
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-muted">
            2. 같이 간 캐릭
            {raidId && (
              <span className="ml-2 font-normal text-muted-subtle">
                (인원당 1캐릭)
              </span>
            )}
            {raidId && usersForRaid.length > 0 && (
              <span className="ml-2 font-normal text-accent-soft">
                ★ 유통 수급 캐릭터
              </span>
            )}
          </p>

          {!raidId ? (
            <p className="rounded-lg border border-dashed border-dashed-border px-4 py-5 text-center text-sm text-muted lg:py-4 lg:text-xs">
              먼저 레이드를 선택해 주세요.
            </p>
          ) : usersForRaid.length === 0 ? (
            <p className="rounded-lg border border-dashed border-dashed-border px-4 py-5 text-center text-sm text-muted lg:py-4 lg:text-xs">
              이 난이도에 추천되거나 배정된 캐릭터가 없어요.
            </p>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
              {usersForRaid.map((user, index) => (
                <div
                  key={user.id}
                  data-clear-user-card
                  onDragOver={(e) => {
                    if (!previewIds.has(user.id) && userDrag.dragIndex !== null) userDrag.handleDragOver(e, index);
                  }}
                  onDrop={(e) => {
                    if (previewIds.has(user.id) || userDrag.dragIndex === null) return;
                    userDrag.createDropHandler(index, visibleUserIds, (next) =>
                      saveUserOrder(reorderSubset(fullUserOrder, next)),
                    )(e);
                  }}
                  className={`rounded-lg border border-border bg-card p-2.5 transition-all duration-150 lg:p-2 ${dragStateClass(
                    userDrag.dragIndex === index,
                    userDrag.overIndex === index && userDrag.dragIndex !== index,
                  )}`}
                >
                  <div className="mb-1.5 flex items-center gap-1">
                    {!previewIds.has(user.id) && <ReorderGrip
                      label="유저 순서 변경"
                      onDragStart={(e) =>
                        userDrag.handleDragStart(
                          index,
                          (e.currentTarget as HTMLElement).closest<HTMLElement>(
                            "[data-clear-user-card]",
                          ),
                        )(e)
                      }
                      onDragEnd={userDrag.handleDragEnd}
                    />}
                    <p className="truncate text-[13px] font-medium lg:text-xs">
                      {user.nickname}
                    </p>
                  </div>
                  {previewIds.has(user.id) && (
                    <button type="button" onClick={() => onImport(user.nickname)}
                      className="mb-2 text-[11px] text-muted underline underline-offset-2 hover:text-foreground">
                      미등록 · 선택 등록 후 체크
                    </button>
                  )}
                  <div className="flex flex-col gap-1.5">
                    {user.characters.map((character) => {
                      const isSelected = selectedCharacterIds.has(character.id);
                      const alreadyCleared =
                        character.clearedRaids.includes(raidId);
                      const blockedByUser =
                        selectedUserIds.has(user.id) && !isSelected;
                      const isGoldTarget = character.goldIncluded && !character.noGoldRaids.includes(raidId);

                      return (
                        <button
                          key={character.id}
                          type="button"
                          disabled={blockedByUser || previewIds.has(user.id)}
                          onClick={() =>
                            toggleCharacter(user.id, character.id)
                          }
                          style={charButtonStyle(
                            isSelected,
                            alreadyCleared,
                            blockedByUser,
                          )}
                          title={previewIds.has(user.id) ? "등록 후 체크할 수 있어요" : character.name}
                          className="flex items-center gap-1 rounded-md border px-2 py-1.5 text-left text-xs transition hover:border-border-strong disabled:cursor-not-allowed lg:py-1 lg:text-[11px]"
                        >
                          <RoleBadge role={character.role} />
                          {isGoldTarget && (
                            <span className="shrink-0 text-accent">★</span>
                          )}
                          <span
                            className={`truncate ${
                              isGoldTarget
                                ? "font-semibold text-accent-soft"
                                : ""
                            }`}
                          >
                            {character.name}
                          </span>
                          {alreadyCleared && (
                            <span
                              className="ml-auto text-[10px]"
                              style={{
                                color: isSelected
                                  ? "var(--danger-text)"
                                  : "var(--success-text)",
                              }}
                            >
                              {isSelected ? "취소" : "✓"}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex justify-end lg:mt-3">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitDisabled}
          onMouseEnter={(e) => {
            if (submitDisabled) return;
            setMascotPos({ x: e.clientX, y: e.clientY });
          }}
          onMouseLeave={() => setMascotPos(null)}
          className={`w-full rounded-xl border px-4 py-2.5 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:px-8 lg:py-2 lg:text-xs ${
            // 누를 수 있을 때만 OS 커서를 감추고 마스코트로 대체 (비활성일 땐 not-allowed 유지)
            submitDisabled ? "" : "cursor-none"
          }`}
          style={{
            borderColor: cancelOnly
              ? "var(--danger-border)"
              : "var(--success-border)",
            background: cancelOnly
              ? "var(--danger-surface)"
              : "var(--success-surface)",
            color: cancelOnly ? "var(--danger-text)" : "var(--success-text)",
          }}
        >
          {clearing
            ? "저장 중…"
            : toMarkCount > 0 && toCancelCount > 0
              ? `${toMarkCount}명 클리어 · ${toCancelCount}명 취소`
              : toMarkCount > 0
                ? `${toMarkCount}명 클리어 체크`
                : toCancelCount > 0
                  ? `${toCancelCount}명 클리어 취소`
                  : "캐릭을 선택해 주세요"}
        </button>
      </div>

      <MascotCursor
        pos={submitDisabled ? null : mascotPos}
        variant={cancelOnly ? "mascot-cursor-run" : "mascot-cursor-lets-go"}
      />
    </section>
  );
}
