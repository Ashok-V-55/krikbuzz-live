import { useCallback, useState } from "react";
import { AskMatch } from "./components/AskMatch.jsx";
import { AuthModal } from "./components/AuthModal.jsx";
import { BallFeed } from "./components/BallFeed.jsx";
import { FanChat } from "./components/FanChat.jsx";
import { Header } from "./components/Header.jsx";
import { InningsSummaryCard } from "./components/InningsSummaryCard.jsx";
import { LeaderboardPanel } from "./components/LeaderboardPanel.jsx";
import { PredictionsPanel } from "./components/PredictionsPanel.jsx";
import { Scorecard } from "./components/Scorecard.jsx";
import { Scoreboard } from "./components/Scoreboard.jsx";
import { useAuth } from "./hooks/useAuth.jsx";
import { useMatchSocket } from "./hooks/useMatchSocket.js";
import { usePushNotifications } from "./hooks/usePushNotifications.js";
import { usePwa } from "./hooks/usePwa.js";
import { formatTime } from "./lib/format.js";

const MOBILE_TABS = [
  { id: "live", label: "Live" },
  { id: "scorecard", label: "Card" },
  { id: "predict", label: "Predict" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask" },
];

export default function App() {
  const { user, token, isAdmin, logout } = useAuth();
  const { updateAvailable, applyUpdate, canInstall, promptInstall } = usePwa();
  const {
    match,
    scorecard,
    balls,
    chatMessages,
    leaderboard,
    inningsSummaries,
    connectionState,
    reconnectAttempt,
    initialLoading,
    loadError,
    lastSeq,
    lastSyncedAt,
    isOffline,
    freshEventSeq,
    aiStatus,
    scoreAnnouncement,
    wicketAnnouncement,
    manualCatchUp,
    refreshMatchDetail,
    refreshLeaderboard,
    appendChatMessage,
  } = useMatchSocket("demo");

  const push = usePushNotifications({ matchId: "demo", token, isOffline });
  const [authOpen, setAuthOpen] = useState(false);
  const openAuth = useCallback(() => setAuthOpen(true), []);
  const closeAuth = useCallback(() => setAuthOpen(false), []);
  const [mobileTab, setMobileTab] = useState("live");
  const [mainTab, setMainTab] = useState("commentary");
  const [railTab, setRailTab] = useState("predict");

  return (
    <div className="min-h-screen bg-pavilion-base text-pavilion-chalk pb-16 lg:pb-8">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-pavilion-emerald focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-pavilion-base"
      >
        Skip to match centre
      </a>

      {/* Screen-reader live regions */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {scoreAnnouncement}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {wicketAnnouncement}
      </div>

      <Header
        connectionState={connectionState}
        reconnectAttempt={reconnectAttempt}
        lastSeq={lastSeq}
        aiStatus={aiStatus}
        canInstall={canInstall}
        onInstall={promptInstall}
        push={push}
        user={user}
        onOpenAuth={openAuth}
        onLogout={logout}
      />

      {/* Accessible push notification status toast/banner */}
      {push.statusMessage && (
        <div
          className="flex flex-wrap items-center justify-center gap-3 border-b border-pavilion-border bg-pavilion-elevated/70 px-4 py-1.5 text-center text-xs text-pavilion-chalk"
          role="status"
          aria-live="polite"
        >
          <span>{push.statusMessage}</span>
          <button
            type="button"
            onClick={push.clearStatusMessage}
            className="text-[11px] font-semibold text-pavilion-emerald hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Safe service worker update banner */}
      {updateAvailable && (
        <div
          className="flex flex-wrap items-center justify-center gap-3 border-b border-pavilion-emerald/40 bg-pavilion-emerald/10 px-4 py-1.5 text-center text-xs font-medium text-pavilion-emerald"
          role="status"
        >
          <span>A new version of Krikbuzz Live is ready.</span>
          <button
            type="button"
            onClick={applyUpdate}
            className="rounded border border-pavilion-emerald/50 bg-pavilion-emerald/15 px-2.5 py-0.5 text-[11px] font-bold hover:bg-pavilion-emerald/25"
          >
            Refresh to update
          </button>
        </div>
      )}

      {/* Offline / reconnecting notice banner */}
      {(connectionState === "offline" || connectionState === "reconnecting") && (
        <div
          className="flex flex-wrap items-center justify-center gap-3 border-b border-pavilion-amber/40 bg-pavilion-amber/10 px-4 py-1.5 text-center text-xs font-medium text-pavilion-amber"
          role="status"
        >
          <span>
            {connectionState === "offline"
              ? `You are offline · viewing cached scorecard (last synced #${lastSeq}${
                  lastSyncedAt ? ` at ${formatTime(lastSyncedAt)}` : ""
                }). Predictions, chat & AI are disabled until online.`
              : `Reconnecting (attempt ${reconnectAttempt || 1}, last synced #${lastSeq})… missed balls will replay automatically in order.`}
          </span>
          {connectionState !== "offline" && (
            <button
              type="button"
              onClick={manualCatchUp}
              className="rounded border border-pavilion-amber/50 bg-pavilion-amber/15 px-2 py-0.5 text-[11px] font-bold hover:bg-pavilion-amber/25"
            >
              Catch up
            </button>
          )}
        </div>
      )}

      <main id="main-content" className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:px-5">
        {loadError && !match && (
          <div
            className="rounded-xl border border-pavilion-crimson/40 bg-pavilion-crimson/10 p-4 text-sm text-pavilion-crimson"
            role="alert"
          >
            {loadError}
          </div>
        )}

        <Scoreboard
          match={match}
          isAdmin={isAdmin}
          token={token}
          isOffline={isOffline}
          onAdminAction={refreshMatchDetail}
        />

        <InningsSummaryCard summaries={inningsSummaries} />

        {/* DESKTOP (>=1024px): Broadcast 2-column desk */}
        <div className="hidden gap-4 lg:grid lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <section className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
              <div
                className="flex border-b border-pavilion-border bg-pavilion-elevated/40 px-2 pt-2"
                role="tablist"
                aria-label="Match feed view"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mainTab === "commentary"}
                  onClick={() => setMainTab("commentary")}
                  className={`border-b-2 px-4 py-2 text-xs font-bold uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald ${
                    mainTab === "commentary"
                      ? "border-pavilion-emerald text-pavilion-emerald"
                      : "border-transparent text-pavilion-muted hover:text-pavilion-chalk"
                  }`}
                >
                  Ball-by-Ball
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mainTab === "scorecard"}
                  onClick={() => setMainTab("scorecard")}
                  className={`border-b-2 px-4 py-2 text-xs font-bold uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald ${
                    mainTab === "scorecard"
                      ? "border-pavilion-emerald text-pavilion-emerald"
                      : "border-transparent text-pavilion-muted hover:text-pavilion-chalk"
                  }`}
                >
                  Full Scorecard
                </button>
              </div>
              {mainTab === "commentary" ? (
                <BallFeed
                balls={balls}
                loading={initialLoading}
                freshEventSeq={freshEventSeq}
                aiStatus={aiStatus}
              />
              ) : (
                <Scorecard scorecard={scorecard} />
              )}
            </section>

            <AskMatch matchId="demo" isOffline={isOffline} />
          </div>

          <aside className="lg:col-span-4">
            <div className="sticky top-16 overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
              <div
                className="grid grid-cols-3 border-b border-pavilion-border bg-pavilion-elevated/40"
                role="tablist"
                aria-label="Fan engagement panel"
              >
                {[
                  { id: "predict", label: "Predict" },
                  { id: "board", label: "Board" },
                  { id: "chat", label: "Chat" },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={railTab === tab.id}
                    onClick={() => setRailTab(tab.id)}
                    className={`border-b-2 py-2.5 text-xs font-bold uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald ${
                      railTab === tab.id
                        ? "border-pavilion-emerald text-pavilion-emerald"
                        : "border-transparent text-pavilion-muted hover:text-pavilion-chalk"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {railTab === "predict" && (
                <PredictionsPanel
                  match={match}
                  isOffline={isOffline}
                  onOpenAuth={openAuth}
                />
              )}
              {railTab === "board" && (
                <LeaderboardPanel
                  leaderboard={leaderboard}
                  onRefresh={refreshLeaderboard}
                  onGoPredict={() => setRailTab("predict")}
                />
              )}
              {railTab === "chat" && (
                <FanChat
                  matchId="demo"
                  messages={chatMessages}
                  aiStatus={aiStatus}
                  isOffline={isOffline}
                  onMessagePosted={appendChatMessage}
                  onOpenAuth={openAuth}
                />
              )}
            </div>
          </aside>
        </div>

        {/* MOBILE & TABLET (<1024px): Tab-switched single column */}
        <div className="space-y-4 lg:hidden">
          {mobileTab === "live" && (
            <section className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
              <div className="flex items-center justify-between border-b border-pavilion-border bg-pavilion-elevated/40 px-4 py-2.5">
                <span className="text-xs font-bold uppercase tracking-wider text-pavilion-chalk">
                  Ball-by-Ball Commentary
                </span>
                <span className="tabular-nums font-mono text-[10px] text-pavilion-muted">
                  Synced #{lastSeq}
                </span>
              </div>
              <BallFeed
                balls={balls}
                loading={initialLoading}
                freshEventSeq={freshEventSeq}
                aiStatus={aiStatus}
              />
            </section>
          )}
          {mobileTab === "scorecard" && (
            <section className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
              <Scorecard scorecard={scorecard} />
            </section>
          )}
          {mobileTab === "predict" && (
            <div className="space-y-4">
              <section className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
                <PredictionsPanel
                  match={match}
                  isOffline={isOffline}
                  onOpenAuth={openAuth}
                />
              </section>
              <section className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
                <LeaderboardPanel
                  leaderboard={leaderboard}
                  onRefresh={refreshLeaderboard}
                  onGoPredict={() => setMobileTab("predict")}
                />
              </section>
            </div>
          )}
          {mobileTab === "chat" && (
            <section className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface">
              <FanChat
                matchId="demo"
                messages={chatMessages}
                aiStatus={aiStatus}
                isOffline={isOffline}
                onMessagePosted={appendChatMessage}
                onOpenAuth={openAuth}
              />
            </section>
          )}
          {mobileTab === "ask" && <AskMatch matchId="demo" isOffline={isOffline} />}
        </div>
      </main>

      {/* Mobile bottom navigation bar */}
      <nav
        className="fixed bottom-0 left-0 right-0 z-30 border-t border-pavilion-border bg-pavilion-surface/95 backdrop-blur-sm lg:hidden"
        aria-label="Primary navigation"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {MOBILE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMobileTab(t.id)}
              aria-current={mobileTab === t.id ? "page" : undefined}
              className={`py-3 text-[11px] font-bold uppercase tracking-wider transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-pavilion-emerald ${
                mobileTab === t.id
                  ? "border-t-2 border-pavilion-emerald text-pavilion-emerald"
                  : "border-t-2 border-transparent text-pavilion-muted"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      <AuthModal open={authOpen} onClose={closeAuth} />
    </div>
  );
}
