import React, { useCallback, useEffect, useState } from "react";
import { getBrandName } from "./config/brand";
import { useWorkbench } from "./state/store";
import { AuthGate } from "./components/AuthGate";
import { CommandPalette } from "./components/CommandPalette";
import { FeedbackCaptureModal } from "./components/FeedbackCaptureModal";
import { RunnerWorkspaceModal } from "./components/RunnerWorkspaceModal";
import { WorkbenchShell } from "./components/shell/WorkbenchShell";
import { SwarmSuiteView } from "./components/swarm/SwarmSuiteView";
import { AgentChatPanel } from "./components/chat/AgentChatPanel";
import { SourceIdeView } from "./components/editor/SourceIdeView";
import { DiffsReviewView } from "./components/diffs/DiffsReviewView";
import { LivePreviewView } from "./components/preview/LivePreviewView";
import { TerminalDrawer } from "./components/terminal/TerminalDrawer";
import { AdminConsoleView } from "./components/admin/AdminConsoleView";

export const App: React.FC = () => {
  const {
    api,
    isAuthenticated,
    me,
    activeView,
    setActiveView,
    activeWorkspace,
    activeThread,
  } = useWorkbench();

  const [diffCount, setDiffCount] = useState<number>(0);
  const [launchSwarmOpen, setLaunchSwarmOpen] = useState(false);

  // Keep document.title synchronized with brand configuration / authenticated tenant
  useEffect(() => {
    const brand = getBrandName(me?.tenant.name);
    document.title = `${brand} — Agentic Development Environment`;
  }, [me?.tenant.name]);

  // Keep top-bar diff badge current across views
  useEffect(() => {
    if (!api || !activeWorkspace) {
      setDiffCount(0);
      return;
    }
    let cancelled = false;
    void api
      .getGitDiffStat(activeWorkspace.id, activeThread?.id)
      .then((stat) => {
        if (!cancelled) setDiffCount(stat.files.length);
      })
      .catch(() => {
        // Runner offline or non-git directory; keep calm
      });
    return () => {
      cancelled = true;
    };
  }, [api, activeWorkspace, activeThread?.id, activeThread?.updated_at]);

  const handleLaunchSwarm = useCallback(() => {
    setActiveView("swarm");
    setLaunchSwarmOpen(true);
  }, [setActiveView]);

  const handleExternalCreateHandled = useCallback(() => {
    setLaunchSwarmOpen(false);
  }, []);

  if (!isAuthenticated) {
    return <AuthGate />;
  }

  let mainStage: React.ReactNode;
  switch (activeView) {
    case "swarm":
      mainStage = (
        <SwarmSuiteView
          externalCreateOpen={launchSwarmOpen}
          onExternalCreateHandled={handleExternalCreateHandled}
        />
      );
      break;
    case "source":
      mainStage = <SourceIdeView />;
      break;
    case "diffs":
      mainStage = <DiffsReviewView onDiffCountChange={setDiffCount} />;
      break;
    case "preview":
      mainStage = <LivePreviewView />;
      break;
    case "admin":
      mainStage = <AdminConsoleView />;
      break;
    default:
      mainStage = <LivePreviewView />;
  }

  return (
    <>
      <WorkbenchShell
        chatPane={<AgentChatPanel diffCount={diffCount} onLaunchSwarm={handleLaunchSwarm} />}
        mainStage={mainStage}
        terminalDrawer={<TerminalDrawer />}
        diffCount={diffCount}
        onLaunchSwarm={handleLaunchSwarm}
      />
      <CommandPalette onLaunchSwarm={handleLaunchSwarm} />
      <RunnerWorkspaceModal />
      <FeedbackCaptureModal />
    </>
  );
};
