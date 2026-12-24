"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as raidApi from "@/lib/api/raid-api";
import { syncCharacterNoGoldRaids, userGoldPlan } from "@/lib/gold";
import type { GoldOverrides } from "@/lib/gold-overrides";
import { DEFAULT_RAID_DEFINITIONS, type RaidDefinition, type RaidId } from "@/lib/raids";
import {
  EMPTY_DATA,
  SELECTED_USER_KEY,
  type AppData,
  type CharacterRole,
  type GoldPriority,
  type User,
} from "@/lib/types";

const POLL_INTERVAL_MS = 5000;
const MAX_GOLD_CHARACTERS = 6;

function createPendingAmajdaId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `pending-amajda-${crypto.randomUUID()}`;
  }
  return `pending-amajda-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function loadSelectedUserId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(SELECTED_USER_KEY);
  } catch {
    return null;
  }
}

function saveSelectedUserId(id: string | null) {
  if (typeof window === "undefined") return;
  if (id) {
    localStorage.setItem(SELECTED_USER_KEY, id);
  } else {
    localStorage.removeItem(SELECTED_USER_KEY);
  }
}

function resolveSelectedUserId(
  users: User[],
  selectedUserId: string | null,
): string | null {
  if (selectedUserId && users.some((u) => u.id === selectedUserId)) {
    return selectedUserId;
  }
  return users[0]?.id ?? null;
}

export function useRaidStore() {
  const [data, setData] = useState<AppData>(EMPTY_DATA);
  const [raids, setRaids] = useState<RaidDefinition[]>(DEFAULT_RAID_DEFINITIONS);
  const [dismissedPreviews, setDismissedPreviews] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 같은 브라우저의 연속 수정은 순서대로 저장한다. 이전 폴링 응답은 새 배정을 덮지 못한다.
  const writeQueue = useRef(Promise.resolve());
  const pendingWrites = useRef(0);
  const queueWrite = useCallback(<T,>(action: () => Promise<T>) => {
    pendingWrites.current++;
    const result = writeQueue.current.then(action).finally(() => { pendingWrites.current--; });
    writeQueue.current = result.then(() => {}, () => {});
    return result;
  }, []);

  const applyBoard = useCallback(({ users, raids, dismissedPreviews }: Awaited<ReturnType<typeof raidApi.fetchRaidBoard>>) => {
    setRaids(raids);
    setDismissedPreviews(dismissedPreviews);
    setData((prev) => {
      const selectedUserId = resolveSelectedUserId(users, prev.selectedUserId);
      if (selectedUserId !== prev.selectedUserId) {
        saveSelectedUserId(selectedUserId);
      }
      return { users, selectedUserId };
    });
  }, []);

  const refresh = useCallback(async () => {
    const version = writeQueue.current;
    const board = await raidApi.fetchRaidBoard();
    if (version !== writeQueue.current) return;
    applyBoard(board);
  }, [applyBoard]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      const selectedUserId = loadSelectedUserId();
      setData((prev) => ({ ...prev, selectedUserId }));
      try {
        const board = await raidApi.fetchRaidBoard();
        if (cancelled) return;
        applyBoard(board);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(
          e instanceof Error ? e.message : "데이터를 불러오지 못했습니다.",
        );
      } finally {
        if (!cancelled) setHydrated(true);
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [applyBoard]);

  useEffect(() => {
    if (!hydrated) return;

    const id = window.setInterval(() => {
      if (pendingWrites.current) return;
      void refresh().catch(() => {
        /* polling errors are silent */
      });
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(id);
  }, [hydrated, refresh]);

  const runMutation = useCallback(
    async (update: (prev: AppData) => AppData, action: () => Promise<void>) => {
      setError(null);
      setData((prev) => {
        const next = update(prev);
        if (next.selectedUserId !== prev.selectedUserId) {
          saveSelectedUserId(next.selectedUserId);
        }
        return next;
      });

      return queueWrite(async () => {
        let error: string | null = null;
        try {
          await action();
        } catch (e) {
          error = e instanceof Error ? e.message : "저장에 실패했습니다.";
        }
        // 마지막 요청 뒤에만 서버 상태로 동기화해야 다음 요청의 화면 반영이 유지된다.
        if (pendingWrites.current === 1) {
          try {
            await refresh();
          } catch {
            error ??= "저장 결과를 확인할 수 없어요. 연결 상태를 확인해 주세요.";
          }
        }
        if (error) setError(error);
        return error;
      });
    },
    [queueWrite, refresh],
  );

  const addUser = useCallback(async (nickname: string, names: string[]) => {
    return queueWrite(async () => {
      const user = await raidApi.createUser(nickname, names);
      setData((prev) => ({
        users: prev.users.some((u) => u.id === user.id)
          ? prev.users.map((u) => u.id === user.id ? user : u)
          : [...prev.users, user],
        selectedUserId: user.id,
      }));
      saveSelectedUserId(user.id);
      setError(null);
    });
  }, [queueWrite]);

  const removeUser = useCallback((userId: string) => queueWrite(async () => {
    await raidApi.deleteUser(userId);
    await refresh();
    setError(null);
  }), [queueWrite, refresh]);

  const refreshUserCharacters = useCallback((userId: string) => queueWrite(async () => {
    const { user, missing } = await raidApi.refreshUserCharacters(userId);
    const stats = new Map(user.characters.map(c => [c.id, c]));
    // 이미 화면에 반영된 다음 저장 요청의 체크 상태는 건드리지 않는다.
    setData(prev => ({
      ...prev,
      users: prev.users.map(u => u.id !== userId ? u : {
        ...u,
        characters: u.characters.map(c => {
          const updated = stats.get(c.id);
          return updated ? { ...c, itemLevel: updated.itemLevel, combatPower: updated.combatPower } : c;
        }),
      }),
    }));
    return missing;
  }), [queueWrite]);

  const selectUser = useCallback((userId: string) => {
    setData((prev) => {
      saveSelectedUserId(userId);
      return { ...prev, selectedUserId: userId };
    });
  }, []);

  const addCharacter = useCallback(
    (userId: string, name: string, role: CharacterRole) => {
      const trimmed = name.trim();
      if (!trimmed) return;

      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) =>
            u.id === userId
              ? {
                  ...u,
                  characters: [
                    ...u.characters,
                    {
                      id: "pending-character",
                      name: trimmed,
                      role,
                      goldIncluded:
                        u.characters.filter((c) => c.goldIncluded).length <
                        MAX_GOLD_CHARACTERS,
                      assignedRaids: [],
                      noGoldRaids: [],
                      bonusRaids: [],
                      clearedRaids: [],
                      amajdaItems: [],
                      amajdaChecked: [],
                    },
                  ],
                }
              : u,
          ),
        }),
        async () => {
          await raidApi.createCharacter(userId, trimmed, role);
        },
      );
    },
    [runMutation],
  );

  const setCharacterRole = useCallback(
    (userId: string, characterId: string, role: CharacterRole) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) => {
            if (u.id !== userId) return u;
            return {
              ...u,
              characters: u.characters.map((c) =>
                c.id === characterId ? { ...c, role } : c,
              ),
            };
          }),
        }),
        () => raidApi.updateCharacterRole(userId, characterId, role),
      );
    },
    [runMutation],
  );

  const removeCharacter = useCallback(
    (userId: string, characterId: string) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) =>
            u.id === userId
              ? {
                  ...u,
                  characters: u.characters.filter((c) => c.id !== characterId),
                }
              : u,
          ),
        }),
        () => raidApi.deleteCharacter(userId, characterId),
      );
    },
    [runMutation],
  );

  const toggleCharacterRaid = useCallback(
    (userId: string, characterId: string, raidId: RaidId) => {
      const character = data.users.find(u => u.id === userId)?.characters.find(c => c.id === characterId);
      const nextAssigned = !character?.assignedRaids.includes(raidId);
      return runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) => {
            if (u.id !== userId) return u;
            return {
              ...u,
              characters: u.characters.map((c) => {
                if (c.id !== characterId) return c;
                if (c.assignedRaids.includes(raidId) === nextAssigned) return c;
                if (!nextAssigned) {
                  return {
                    ...c,
                    assignedRaids: c.assignedRaids.filter((r) => r !== raidId),
                    noGoldRaids: c.noGoldRaids.filter((r) => r !== raidId),
                    bonusRaids: c.bonusRaids.filter((r) => r !== raidId),
                    clearedRaids: c.clearedRaids.filter((r) => r !== raidId),
                  };
                }
                return {
                  ...c,
                  assignedRaids: [...c.assignedRaids, raidId],
                };
              }),
            };
          }),
        }),
        () => raidApi.toggleCharacterRaid(userId, characterId, raidId, nextAssigned),
      );
    },
    [data.users, runMutation],
  );

  const toggleCharacterNoGold = useCallback(
    (userId: string, characterId: string, raidId: RaidId) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) => {
            if (u.id !== userId) return u;
            return {
              ...u,
              characters: u.characters.map((c) => {
                if (c.id !== characterId) return c;
                if (!c.assignedRaids.includes(raidId)) return c;
                const noGold = c.noGoldRaids.includes(raidId);
                if (noGold) {
                  return {
                    ...c,
                    noGoldRaids: c.noGoldRaids.filter((r) => r !== raidId),
                  };
                }
                return {
                  ...c,
                  noGoldRaids: [...c.noGoldRaids, raidId],
                  bonusRaids: c.bonusRaids.filter((r) => r !== raidId),
                };
              }),
            };
          }),
        }),
        () => raidApi.toggleCharacterNoGold(userId, characterId, raidId),
      );
    },
    [runMutation],
  );

  const toggleCharacterBonus = useCallback(
    (userId: string, characterId: string, raidId: RaidId) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) => {
            if (u.id !== userId) return u;
            return {
              ...u,
              characters: u.characters.map((c) => {
                if (c.id !== characterId) return c;
                if (!c.assignedRaids.includes(raidId)) return c;
                const bonus = c.bonusRaids.includes(raidId);
                return {
                  ...c,
                  bonusRaids: bonus
                    ? c.bonusRaids.filter((r) => r !== raidId)
                    : [...c.bonusRaids, raidId],
                };
              }),
            };
          }),
        }),
        () => raidApi.toggleCharacterBonus(userId, characterId, raidId),
      );
    },
    [runMutation],
  );

  const toggleCharacterGoldIncluded = useCallback(
    (userId: string, characterId: string) => {
      const targetUser = data.users.find((u) => u.id === userId);
      const targetCharacter = targetUser?.characters.find((c) => c.id === characterId);
      if (!targetUser || !targetCharacter) return;

      if (
        !targetCharacter.goldIncluded &&
        targetUser.characters.filter((c) => c.goldIncluded).length >=
          MAX_GOLD_CHARACTERS
      ) {
        setError("유통 골드 수급은 유저당 최대 6명까지 선택할 수 있습니다.");
        return;
      }

      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((u) => {
            if (u.id !== userId) return u;
            return {
              ...u,
              characters: u.characters.map((c) =>
                c.id === characterId ? { ...c, goldIncluded: !c.goldIncluded } : c,
              ),
            };
          }),
        }),
        () => raidApi.toggleCharacterGoldIncluded(userId, characterId),
      );
    },
    [data.users, runMutation],
  );

  const updatePartyClears = useCallback(
    (raidId: RaidId, toMark: raidApi.PartyClearMember[], toCancel: raidApi.PartyClearMember[]) => {
      const members = [
        ...toMark.map(m => ({ ...m, cancel: false })),
        ...toCancel.map(m => ({ ...m, cancel: true })),
      ];
      if (!members.length) return;
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map(user => ({
            ...user,
            characters: user.characters.map(c => {
              const change = members.find(m => m.userId === user.id && m.characterId === c.id);
              if (!change || c.clearedRaids.includes(raidId) !== change.cancel) return c;
              return {
                ...c,
                clearedRaids: change.cancel
                  ? c.clearedRaids.filter(id => id !== raidId)
                  : [...c.clearedRaids, raidId],
              };
            }),
          })),
        }),
        () => raidApi.updatePartyClears(raidId, members),
      );
    },
    [runMutation],
  );

  const reorderCharacters = useCallback(
    (userId: string, characterIds: string[]) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            const byId = new Map(user.characters.map((c) => [c.id, c]));
            return {
              ...user,
              characters: characterIds
                .map((id) => byId.get(id))
                .filter((c): c is NonNullable<typeof c> => !!c),
            };
          }),
        }),
        () => raidApi.reorderCharacters(userId, characterIds),
      );
    },
    [runMutation],
  );

  const reorderCharacterRaids = useCallback(
    (userId: string, characterId: string, raidIds: RaidId[]) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              characters: user.characters.map((character) =>
                character.id === characterId
                  ? { ...character, assignedRaids: [...raidIds] }
                  : character,
              ),
            };
          }),
        }),
        () => raidApi.reorderCharacterRaids(userId, characterId, raidIds),
      );
    },
    [runMutation],
  );

  const addUserAmajdaItem = useCallback(
    (userId: string, label: string, period?: string) => {
      const trimmed = label.trim();
      if (!trimmed) return;

      const pendingId = createPendingAmajdaId();

      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              amajdaItems: [
                ...user.amajdaItems,
                {
                  id: pendingId,
                  label: trimmed,
                  period: period?.trim() || undefined,
                  resetWeekly: true,
                },
              ],
            };
          }),
        }),
        () => raidApi.addUserAmajdaItem(userId, trimmed, period),
      );
    },
    [runMutation],
  );

  const removeUserAmajdaItem = useCallback(
    (userId: string, itemId: string) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              amajdaItems: user.amajdaItems.filter((item) => item.id !== itemId),
              amajdaChecked: user.amajdaChecked.filter((id) => id !== itemId),
            };
          }),
        }),
        () => raidApi.removeUserAmajdaItem(userId, itemId),
      );
    },
    [runMutation],
  );

  const toggleUserAmajdaChecked = useCallback(
    (userId: string, itemId: string) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            const checked = user.amajdaChecked.includes(itemId);
            return {
              ...user,
              amajdaChecked: checked
                ? user.amajdaChecked.filter((id) => id !== itemId)
                : [...user.amajdaChecked, itemId],
            };
          }),
        }),
        () => raidApi.toggleUserAmajdaChecked(userId, itemId),
      );
    },
    [runMutation],
  );

  /** 골드 설정이 바뀐 유저의 무골 표시를 즉시 맞춰 보여준다 (서버도 같은 계산을 한다) */
  const applyGoldSettings = useCallback(
    (
      prev: AppData,
      userId: string,
      change: Partial<Pick<User, "goldPriority" | "goldTiePreference">>,
      goldOverrides?: GoldOverrides,
    ): AppData => ({
      ...prev,
      users: prev.users.map((user) => {
        if (user.id !== userId) return user;
        const next = { ...user, ...change };
        const plan = userGoldPlan(next);
        return {
          ...next,
          characters: next.characters.map((character) => ({
            ...character,
            noGoldRaids: syncCharacterNoGoldRaids(
              character,
              plan,
              goldOverrides,
              raids,
            ),
          })),
        };
      }),
    }),
    [raids],
  );

  const setUserGoldPriority = useCallback(
    (
      userId: string,
      goldPriority: GoldPriority,
      goldOverrides?: GoldOverrides,
    ) => {
      void runMutation(
        (prev) =>
          applyGoldSettings(prev, userId, { goldPriority }, goldOverrides),
        () => raidApi.setUserGoldPriority(userId, goldPriority, goldOverrides),
      );
    },
    [runMutation, applyGoldSettings],
  );

  const setUserGoldTiePreference = useCallback(
    (
      userId: string,
      goldTiePreference: RaidId[],
      goldOverrides?: GoldOverrides,
    ) => {
      void runMutation(
        (prev) =>
          applyGoldSettings(prev, userId, { goldTiePreference }, goldOverrides),
        () =>
          raidApi.setUserGoldTiePreference(
            userId,
            goldTiePreference,
            goldOverrides,
          ),
      );
    },
    [runMutation, applyGoldSettings],
  );

  const addCharacterAmajdaItem = useCallback(
    (
      userId: string,
      characterId: string,
      label: string,
      period?: string,
    ) => {
      const trimmed = label.trim();
      if (!trimmed) return;

      const pendingId = createPendingAmajdaId();

      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              characters: user.characters.map((character) => {
                if (character.id !== characterId) return character;
                return {
                  ...character,
                  amajdaItems: [
                    ...character.amajdaItems,
                    {
                      id: pendingId,
                      label: trimmed,
                      period: period?.trim() || undefined,
                      resetWeekly: true,
                    },
                  ],
                };
              }),
            };
          }),
        }),
        () =>
          raidApi.addCharacterAmajdaItem(
            userId,
            characterId,
            trimmed,
            period,
          ),
      );
    },
    [runMutation],
  );

  const removeCharacterAmajdaItem = useCallback(
    (userId: string, characterId: string, itemId: string) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              characters: user.characters.map((character) => {
                if (character.id !== characterId) return character;
                return {
                  ...character,
                  amajdaItems: character.amajdaItems.filter(
                    (item) => item.id !== itemId,
                  ),
                  amajdaChecked: character.amajdaChecked.filter(
                    (id) => id !== itemId,
                  ),
                };
              }),
            };
          }),
        }),
        () =>
          raidApi.removeCharacterAmajdaItem(userId, characterId, itemId),
      );
    },
    [runMutation],
  );

  const toggleCharacterAmajdaChecked = useCallback(
    (userId: string, characterId: string, itemId: string) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              characters: user.characters.map((character) => {
                if (character.id !== characterId) return character;
                const checked = character.amajdaChecked.includes(itemId);
                return {
                  ...character,
                  amajdaChecked: checked
                    ? character.amajdaChecked.filter((id) => id !== itemId)
                    : [...character.amajdaChecked, itemId],
                };
              }),
            };
          }),
        }),
        () =>
          raidApi.toggleCharacterAmajdaChecked(userId, characterId, itemId),
      );
    },
    [runMutation],
  );

  const setUserAmajdaItemResetWeekly = useCallback(
    (userId: string, itemId: string, resetWeekly: boolean) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              amajdaItems: user.amajdaItems.map((item) =>
                item.id === itemId ? { ...item, resetWeekly } : item,
              ),
            };
          }),
        }),
        () => raidApi.setUserAmajdaItemResetWeekly(userId, itemId, resetWeekly),
      );
    },
    [runMutation],
  );

  const setCharacterAmajdaItemResetWeekly = useCallback(
    (
      userId: string,
      characterId: string,
      itemId: string,
      resetWeekly: boolean,
    ) => {
      void runMutation(
        (prev) => ({
          ...prev,
          users: prev.users.map((user) => {
            if (user.id !== userId) return user;
            return {
              ...user,
              characters: user.characters.map((character) => {
                if (character.id !== characterId) return character;
                return {
                  ...character,
                  amajdaItems: character.amajdaItems.map((item) =>
                    item.id === itemId ? { ...item, resetWeekly } : item,
                  ),
                };
              }),
            };
          }),
        }),
        () =>
          raidApi.setCharacterAmajdaItemResetWeekly(
            userId,
            characterId,
            itemId,
            resetWeekly,
          ),
      );
    },
    [runMutation],
  );

  const selectedUser =
    data.users.find((u) => u.id === data.selectedUserId) ?? null;

  // ─── 레이드 정의 CRUD ──────────────────────────────────────────────────────

  const upsertRaid = useCallback((def: RaidDefinition) =>
    queueWrite(async () => setRaids(await raidApi.upsertRaid(def))), [queueWrite]);

  const deleteRaid = useCallback((raidId: string) =>
    queueWrite(async () => setRaids(await raidApi.deleteRaid(raidId))), [queueWrite]);

  const resetRaids = useCallback(() =>
    queueWrite(async () => setRaids(await raidApi.resetRaids())), [queueWrite]);

  return {
    hydrated,
    error,
    raids,
    dismissedPreviews,
    users: data.users,
    selectedUser,
    upsertRaid,
    deleteRaid,
    resetRaids,
    addUser,
    removeUser,
    refreshUserCharacters,
    selectUser,
    addCharacter,
    setCharacterRole,
    removeCharacter,
    toggleCharacterRaid,
    toggleCharacterNoGold,
    toggleCharacterBonus,
    toggleCharacterGoldIncluded,
    updatePartyClears,
    reorderCharacters,
    reorderCharacterRaids,
    setUserGoldPriority,
    setUserGoldTiePreference,
    addUserAmajdaItem,
    removeUserAmajdaItem,
    toggleUserAmajdaChecked,
    addCharacterAmajdaItem,
    removeCharacterAmajdaItem,
    toggleCharacterAmajdaChecked,
    setUserAmajdaItemResetWeekly,
    setCharacterAmajdaItemResetWeekly,
  };
}
