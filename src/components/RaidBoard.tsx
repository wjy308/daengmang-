"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import AmajdaChecklist from "@/components/AmajdaChecklist";
import AmajdaNotifyModal from "@/components/AmajdaNotifyModal";
// import PartyPlanner from "@/components/PartyPlanner";
import CustomClearPanel, {
  type PartyClearSubmitPayload,
} from "@/components/CustomClearPanel";
// import RaidManager from "@/components/RaidManager";
import LostArkImport from "@/components/LostArkImport";
import RaidEligibility from "@/components/RaidEligibility";
import CraftProfitDialog, { CraftIcon } from "@/components/CraftProfitDialog";
// import RiceCalculator from "@/components/RiceCalculator";
import ThemeToggle from "@/components/ThemeToggle";
import {
  filterUsersNeedingAmajdaNotify,
  getMatchingBrowserUserIds,
} from "@/lib/amajda-notify";
import { useAmajdaIntervalNotify } from "@/hooks/useAmajdaIntervalNotify";
import { useBrowserProfile } from "@/hooks/useBrowserProfile";
import { useGoldOverrides } from "@/hooks/useGoldOverrides";
import { useRaidStore } from "@/hooks/useRaidStore";
import GoldTableModal from "@/components/GoldTableModal";
import LeaderTools from "@/components/LeaderTools";
import RaidDefinitionModal from "@/components/RaidDefinitionModal";
import AnnouncementModal from "@/components/AnnouncementModal";
import { DEFAULT_RAID_DEFINITIONS } from "@/lib/raids";
import type { User } from "@/lib/types";

type BoardTab = "raid" | "leader";

const BOARD_TABS: { id: BoardTab; label: string }[] = [
  { id: "raid", label: "레이드 정리" },
  { id: "leader", label: "공대장 도구" },
];

export default function RaidBoard() {
  const store = useRaidStore();
  const { profile: browserProfile, updateProfile: updateBrowserProfile } =
    useBrowserProfile();
  const { overrides: goldOverrides, setOverride: setGoldOverride, resetOverride: resetGoldOverride, resetAll: resetAllGold } = useGoldOverrides();
  const [goldTableOpen, setGoldTableOpen] = useState(false);
  const [craftOpen, setCraftOpen] = useState(false);
  const [raidMgrOpen, setRaidMgrOpen] = useState(false);
  const [amajdaNotifyUserIds, setAmajdaNotifyUserIds] = useState<string[]>([]);
  const [pendingPartyClear, setPendingPartyClear] =
    useState<PartyClearSubmitPayload | null>(null);
  const pendingPartyClearRef = useRef(pendingPartyClear);
  pendingPartyClearRef.current = pendingPartyClear;

  const [importName, setImportName] = useState<string | null>(null);
  const [previews, setPreviews] = useState<User[]>([]);
  const onPreview = useCallback((name: string, user: User | null) => {
    setPreviews(previous => {
      const rest = previous.filter(u => u.nickname !== name);
      return user ? [...rest, user] : rest;
    });
  }, []);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const recommendationRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = recommendationRef.current;
    if (!panel) return;
    // 추천표를 보는 동안에는 고정 버튼이 캐릭터 이름과 보상을 가리지 않도록 한다.
    const observer = new IntersectionObserver(([entry]) => setShowShortcuts(!entry.isIntersecting));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [store.hydrated]);
  // const [highlightCharacterId, setHighlightCharacterId] = useState<string | null>(null);

  // const [riceOpen, setRiceOpen] = useState(false);
  const [tab, setTab] = useState<BoardTab>("raid");
  /** 탭마다 보던 스크롤 위치 — 돌아왔을 때 제자리로 */
  const tabScrollRef = useRef<Record<BoardTab, number>>({ raid: 0, leader: 0 });

  // 주소의 ?tab= 으로 첫 탭을 정한다. 서버 렌더와 맞추려고 마운트 후에 반영한다.
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("tab");
    if (initial === "leader") setTab("leader");
  }, []);

  // Next 메타데이터가 첫 로딩 중에 제목을 덮어쓰므로 데이터 로딩이 끝난 뒤에도 다시 건다
  useEffect(() => {
    document.title = `댕망 · ${BOARD_TABS.find((t) => t.id === tab)?.label}`;
  }, [tab, store.hydrated]);

  const switchTab = (next: BoardTab) => {
    if (next === tab) return;
    tabScrollRef.current[tab] = window.scrollY;
    setTab(next);
    // 라우터 이동 없이 주소만 바꿔서 새로고침·공유 시 같은 탭으로 열리게 한다
    const url = new URL(window.location.href);
    if (next === "raid") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
    requestAnimationFrame(() => window.scrollTo(0, tabScrollRef.current[next]));
  };

  const scrollToAmajda = () => {
    document.getElementById("amajda")?.scrollIntoView({ behavior: "smooth" });
  };

  /* 하단 관리 패널과 함께 임시 비활성화
  const scrollToManage = () => {
    document.getElementById("manage")?.scrollIntoView({ behavior: "smooth" });
  };

  const handleEditUser = (userId: string) => {
    store.selectUser(userId);
    setHighlightCharacterId(null);
    scrollToManage();
  };

  const handleEditCharacter = (userId: string, characterId: string) => {
    store.selectUser(userId);
    setHighlightCharacterId(characterId);
    scrollToManage();
  };
  */

  const openAmajdaModal = useCallback((userIds: string[]) => {
    if (userIds.length === 0) return;
    setAmajdaNotifyUserIds(userIds);
  }, []);

  const showAmajdaNotify = useCallback(
    (candidateUserIds: string[]) => {
      const needing = filterUsersNeedingAmajdaNotify(
        store.users,
        candidateUserIds,
      );
      openAmajdaModal(needing);
    },
    [store.users, openAmajdaModal],
  );

  const applyPartyClear = useCallback(
    (payload: PartyClearSubmitPayload) => {
      store.updatePartyClears(payload.raidId, payload.toMark, payload.toCancel);
    },
    [store],
  );

  const handlePartyClearSubmit = useCallback(
    (payload: PartyClearSubmitPayload) => {
      const { toMark } = payload;

      if (toMark.length === 0) {
        applyPartyClear(payload);
        return;
      }

      const canDefer =
        browserProfile.notify.onPartyClear &&
        browserProfile.browserUserIds.length > 0;

      if (!canDefer) {
        applyPartyClear(payload);
        return;
      }

      const matching = getMatchingBrowserUserIds(
        browserProfile,
        toMark.map((m) => m.userId),
      );

      if (matching.length === 0) {
        applyPartyClear(payload);
        return;
      }

      setPendingPartyClear(payload);
      openAmajdaModal(matching);
    },
    [browserProfile, applyPartyClear, openAmajdaModal],
  );

  const amajdaModalOpen = amajdaNotifyUserIds.length > 0;

  const handleAmajdaModalClose = useCallback(() => {
    const pending = pendingPartyClearRef.current;
    if (pending) {
      applyPartyClear(pending);
      setPendingPartyClear(null);
    }
    setAmajdaNotifyUserIds([]);
  }, [applyPartyClear]);

  useAmajdaIntervalNotify({
    enabled: browserProfile.notify.onInterval,
    intervalMinutes: browserProfile.intervalMinutes,
    browserUserIds: browserProfile.browserUserIds,
    users: store.users,
    modalOpen: amajdaModalOpen,
    onNotify: showAmajdaNotify,
  });

  const amajdaNotifyUsers = store.users.filter((user) =>
    amajdaNotifyUserIds.includes(user.id),
  );

  if (!store.hydrated) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        불러오는 중…
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-background">
      <header
        className="daengmang-scroll sticky top-0 z-10 overflow-x-auto border-b border-border backdrop-blur"
        style={{ background: "var(--header-bg)" }}
      >
        <div className="mx-auto flex min-w-max max-w-5xl items-center justify-between gap-3 whitespace-nowrap px-4 py-2 lg:max-w-[1600px] lg:px-8 lg:py-3.5">
          <div className="flex items-center gap-3">
            <div>
              <p className="text-[11px] font-semibold tracking-wide text-accent">
                daengmang
              </p>
              <div role="tablist" className="flex items-center gap-3">
                {BOARD_TABS.map((t) => {
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => switchTab(t.id)}
                      className={`border-b-2 text-lg font-semibold tracking-tight transition ${
                        active
                          ? "border-foreground text-foreground"
                          : "border-transparent text-muted-subtle hover:text-foreground"
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <button type="button" onClick={() => setCraftOpen(true)} aria-haspopup="dialog"
              className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold hover:border-border-strong hover:bg-card-hover">
              <CraftIcon />
              제작 수익<span className="hidden lg:inline">계산기</span>
            </button>
            {/* 우끼끼 임시 비활성화
            <button
              type="button"
              onClick={() => setRiceOpen((v) => !v)}
              aria-expanded={riceOpen}
              title="쌀산기"
              className={`flex items-center gap-1.5 rounded-xl border bg-surface py-1 pl-1 pr-3 text-sm font-semibold transition hover:border-border-strong hover:text-foreground ${
                riceOpen ? "border-border-strong text-foreground" : "border-border text-muted"
              }`}
            >
              <Image
                src="/rice-calculator-fab.webp"
                alt=""
                width={36}
                height={36}
                className="size-9 object-contain"
              />
              우끼끼
            </button>
            */}
            <Link
              href="/playground"
              className="flex items-center gap-1.5 rounded-xl border border-border bg-surface py-1 pl-1 pr-3 text-sm font-semibold text-muted transition hover:border-border-strong hover:text-foreground"
            >
              <Image src="/play.png" alt="" width={36} height={36} />
              놀이터
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {tab === "raid" && (
              <>
                <button
                  type="button"
                  onClick={() => setRaidMgrOpen(true)}
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-muted transition hover:border-border-strong hover:text-foreground"
                >
                  레이드 관리
                </button>
                <button
                  type="button"
                  onClick={() => setGoldTableOpen(true)}
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-muted transition hover:border-border-strong hover:text-foreground"
                >
                  골드표
                </button>
                <a
                  href="https://overlaid-six.vercel.app/#/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-accent/40 bg-[var(--chip-gold-bg)] px-3 py-1.5 text-xs font-semibold text-accent-soft transition hover:opacity-80"
                >
                  오버레이드 ↗
                </a>
                <button
                  type="button"
                  onClick={scrollToAmajda}
                  className="hidden rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-muted transition hover:border-border-strong hover:text-foreground sm:inline-block"
                >
                  아맞다 ↓
                </button>
                {/*
                <button
                  type="button"
                  onClick={scrollToManage}
                  className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-muted transition hover:border-border-strong hover:text-foreground"
                >
                  관리 ↓
                </button>
                */}
              </>
            )}
          </div>
        </div>
      </header>

      {/* 두 탭 모두 마운트해 두고 보이기만 바꾼다 — 즉시 전환, 상태 유지 */}
      <LeaderTools hidden={tab !== "leader"} />

      <main
        className={`mx-auto max-w-5xl space-y-8 px-2.5 pt-3 pb-24 md:px-4 lg:max-w-[1600px] lg:space-y-10 lg:px-8 lg:pt-6 ${
          tab === "raid" ? "" : "hidden"
        }`}
      >
        {store.error && (
          <div
            role="alert"
            className="rounded-lg border px-4 py-3 text-sm"
            style={{
              borderColor: "var(--danger-border)",
              background: "var(--danger-surface)",
              color: "var(--danger-text)",
            }}
          >
            {store.error}
          </div>
        )}

        <div ref={recommendationRef}>
          <RaidEligibility
            users={store.users}
            dismissedPreviews={store.dismissedPreviews}
            raids={store.raids}
            overrides={goldOverrides}
            onImport={setImportName}
            onPreview={onPreview}
            onRefreshUser={store.refreshUserCharacters}
            onManage={() => setRaidMgrOpen(true)}
            // onEditUser={handleEditUser}
            // onEditCharacter={handleEditCharacter}
            onPriority={(userId, priority) => store.setUserGoldPriority(userId, priority, goldOverrides)}
            onToggleGold={store.toggleCharacterGoldIncluded}
            onToggleRaid={store.toggleCharacterRaid}
          />
        </div>

        <CustomClearPanel
          users={store.users}
          previews={previews}
          onImport={setImportName}
          goldOverrides={goldOverrides}
          raids={store.raids}
          onPartyClearSubmit={handlePartyClearSubmit}
        />
        {/* <PartyPlanner users={store.users} raids={store.raids} /> */}

        {goldTableOpen && (
          <GoldTableModal
            overrides={goldOverrides}
            raids={store.raids}
            onSet={setGoldOverride}
            onReset={resetGoldOverride}
            onResetAll={resetAllGold}
            onClose={() => setGoldTableOpen(false)}
          />
        )}

        {raidMgrOpen && (
          <RaidDefinitionModal
            raids={store.raids}
            isDefault={store.raids.length === DEFAULT_RAID_DEFINITIONS.length && store.raids.every((raid, i) => {
              const original = DEFAULT_RAID_DEFINITIONS[i];
              return (Object.keys(original) as (keyof typeof original)[]).every((key) => original[key] === raid[key]) && !raid.soloRaid;
            })}
            onUpsert={store.upsertRaid}
            onDelete={store.deleteRaid}
            onReset={store.resetRaids}
            onClose={() => setRaidMgrOpen(false)}
          />
        )}

        <AmajdaChecklist
          users={store.users}
          browserProfile={browserProfile}
          onBrowserProfileChange={updateBrowserProfile}
          onAddUserAmajdaItem={store.addUserAmajdaItem}
          onRemoveUserAmajdaItem={store.removeUserAmajdaItem}
          onToggleUserAmajdaChecked={store.toggleUserAmajdaChecked}
          onSetUserAmajdaItemResetWeekly={store.setUserAmajdaItemResetWeekly}
          onAddCharacterAmajdaItem={store.addCharacterAmajdaItem}
          onRemoveCharacterAmajdaItem={store.removeCharacterAmajdaItem}
          onToggleCharacterAmajdaChecked={store.toggleCharacterAmajdaChecked}
          onSetCharacterAmajdaItemResetWeekly={
            store.setCharacterAmajdaItemResetWeekly
          }
        />

        {/* 하단 관리 임시 비활성화
        <RaidManager
          users={store.users}
          selectedUser={store.selectedUser}
          highlightCharacterId={highlightCharacterId}
          goldOverrides={goldOverrides}
          raids={store.raids}
          onSelectUser={(id) => {
            store.selectUser(id);
            setHighlightCharacterId(null);
          }}
          onAddUser={() => setImportName("")}
          onRemoveUser={store.removeUser}
          onSetUserGoldPriority={(userId, priority) =>
            store.setUserGoldPriority(userId, priority, goldOverrides)
          }
          onAddCharacter={store.addCharacter}
          onSetCharacterRole={store.setCharacterRole}
          onRemoveCharacter={store.removeCharacter}
          onToggleCharacterRaid={store.toggleCharacterRaid}
          onToggleCharacterNoGold={store.toggleCharacterNoGold}
          onToggleCharacterBonus={store.toggleCharacterBonus}
          onReorderCharacters={store.reorderCharacters}
          onReorderCharacterRaids={store.reorderCharacterRaids}
        />
        */}
        {showShortcuts && <button
          type="button"
          onClick={() => setImportName("")}
          className="fixed bottom-5 left-16 z-40 flex items-center gap-2 rounded-full border border-border-strong bg-surface px-4 py-3 text-sm font-semibold shadow-lg hover:bg-card-hover"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="9" cy="7" r="4" />
            <path d="M2 21v-2a7 6 0 0 1 13-3M19 10v8m-4-4h8" />
          </svg>
          실리안 유저 추가
        </button>}
      </main>
      <button type="button" onClick={() => setCraftOpen(true)} aria-label="제작 수익 계산기" aria-haspopup="dialog"
        className="fixed right-3 bottom-5 z-40 flex h-11 items-center gap-2 rounded-full border border-border-strong bg-surface px-3 text-sm font-semibold shadow-lg hover:bg-surface-muted sm:right-6 sm:px-4">
        <CraftIcon />
        <span className="hidden sm:inline">제작 수익 계산기</span>
      </button>
      {craftOpen && <CraftProfitDialog onClose={() => setCraftOpen(false)} />}
      {importName !== null && (
        <LostArkImport
          initialName={importName || undefined}
          users={store.users}
          raids={store.raids}
          onRegister={store.addUser}
          onRemove={store.removeUser}
          onClose={() => setImportName(null)}
        />
      )}

      {/* 어느 탭에 있든 떠야 하는 모달은 탭 본문 밖에 둔다 */}
      {store.raids.some((r) => r.id === "end-normal") && <AnnouncementModal />}
      <AmajdaNotifyModal
        users={amajdaNotifyUsers}
        open={amajdaModalOpen}
        onClose={handleAmajdaModalClose}
        awaitingPartyClear={pendingPartyClear !== null}
        onToggleUserAmajdaChecked={store.toggleUserAmajdaChecked}
        onToggleCharacterAmajdaChecked={store.toggleCharacterAmajdaChecked}
      />

      {/* 우끼끼 플로팅 버튼 및 계산기 임시 비활성화
      <div className={showShortcuts ? "" : "[&>button]:hidden"}>
        <RiceCalculator open={riceOpen} onOpenChange={setRiceOpen} />
      </div>
      */}
    </div>
  );
}
