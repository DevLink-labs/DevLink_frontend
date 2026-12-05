import { useTranslation, getLocale } from "@/lib/i18n";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "@/features/auth/types";
import { useSession } from "@/features/auth/hooks/useSession";
import { useWorkspace } from "@/features/workspace/hooks/useWorkspace";
import WorkspaceOverviewView from "@/features/workspace/components/WorkspaceOverviewView";
import WorkspaceSettingsView from "@/features/workspace/components/WorkspaceSettingsView";
import WorkspaceDesignView from "@/features/workspace/components/WorkspaceDesignView";
import TaskConversationView from "@/features/tasks/components/TaskConversationView";
import { useTeamTaskCounts, useTeamTasks } from "@/features/tasks/hooks/useTasks";
import type { TaskStatus } from "@/features/tasks/types";
import { useTaskRealtime } from "@/features/tasks/hooks/useTaskRealtime.js";
import TeamsPanel from "@/features/teams/components/TeamsPanel";
import AgentsPanel from "@/features/agents/components/AgentsPanel";
import { useDesktopUpdates } from "@/features/desktop-setup/hooks/useDesktopUpdates";
import ImmersiveTeamPreview from "@/features/team-preview/components/ImmersiveTeamPreview";
import type { PreviewMember } from "@/features/team-preview/data/previewData";
import { getAgentSessionConnections } from "@/features/team-preview/lib/agentSessionConnections.js";
import { getAgentTaskActivities } from "@/features/team-preview/lib/agentTaskActivities.js";
import { EmptyState, Icon } from "@/components/ui";
import DashboardLayout from "@/layouts/DashboardLayout";
import type { WorkspaceView } from "@/layouts/DashboardLayout";
import { useNotice } from "@/hooks/useNotice";
import { ApiError } from "@/lib/apiClient";
import { formatDate } from "@/utils";
import GuidePage from "./GuidePage";

const DependencyMapView = lazy(() => import("@/features/dependency-tree/components/DependencyMapView"));
const memberColors = ["sage", "blue", "peach", "lavender", "sand", "mint"];

export default function WorkspacePage({ user, initialTeamId, initialView = "workspace" }: { user: User; initialTeamId?: number; initialView?: WorkspaceView }) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState(initialView);
  const [conversation, setConversation] = useState<{ teamId: number; taskId: number } | null>(null);
  const [dashboardRequest, setDashboardRequest] = useState(0);
  const [taskStatus, setTaskStatus] = useState<TaskStatus | "all">("all");
  const [autoRefresh, setAutoRefresh] = useState(() => {
    try {
      return localStorage.getItem(`devlink:${user.userId}:auto-refresh`) !== "off";
    } catch {
      return true;
    }
  });
  const inviteButton = useRef<HTMLButtonElement>(null);
  const { onError, logout, loggingOut } = useSession()
  const notify = useNotice()
  const completedNotices = useRef<{ userId: number; tasks: Set<string> }>({ userId: user.userId, tasks: new Set() });
  function showCompletedNotice(teamId: number, taskId: number, summary?: string | null) {
    if (completedNotices.current.userId !== user.userId) {
      completedNotices.current = { userId: user.userId, tasks: new Set() };
    }
    const key = `${teamId}:${taskId}`;
    if (completedNotices.current.tasks.has(key)) return;
    completedNotices.current.tasks.add(key);
    notify(
      summary || `#${taskId}`,
      "success",
      { label: t("열기"), onClick: () => openTask(teamId, taskId) },
      { title: t("작업 완료") },
    );
  }
  const realtime = useTaskRealtime({
    userId: user.userId, autoRefresh, onError,
    onCompleted: (task) => showCompletedNotice(task.teamId, task.taskId, task.taskSummary),
  });
  const workspace = useWorkspace(user.userId, initialTeamId, !realtime.connected)
  const { teams, selectedTeamId, selectedTeam, members, agents, teamsLoading, teamsPending, teamsError,
    workspaceLoading, workspaceError, sceneStatus, selectTeam, refreshAll, refreshWorkspace } = workspace;
  const tasksQuery = useTeamTasks(user.userId, selectedTeamId, autoRefresh);
  const taskAccessDenied = tasksQuery.error instanceof ApiError
    && [401, 403, 404].includes(tasksQuery.error.status);
  const tasks = useMemo(
    () => taskAccessDenied ? [] : tasksQuery.data ?? [],
    [taskAccessDenied, tasksQuery.data],
  );
  const tasksLoading = selectedTeamId !== null && tasksQuery.isPending;
  const tasksError = tasksQuery.error instanceof Error ? tasksQuery.error.message : null;
  // 팀 스페이스에 표시할 수락 대기·진행 중 작업은 전체 목록과 별도로 조회
  const pendingQuery = useTeamTasks(user.userId, selectedTeamId, autoRefresh, "PENDING");
  const progressQuery = useTeamTasks(user.userId, selectedTeamId, autoRefresh, "IN_PROGRESS");
  const activeTasks = useMemo(
    () => taskAccessDenied ? [] : [...(pendingQuery.data ?? []), ...(progressQuery.data ?? [])],
    [taskAccessDenied, pendingQuery.data, progressQuery.data],
  );
  const activeTasksLoading = selectedTeamId !== null && (pendingQuery.isPending || progressQuery.isPending);
  const activeTasksUnavailable = taskAccessDenied
    || (pendingQuery.isError && !pendingQuery.data) || (progressQuery.isError && !progressQuery.data);
  // 대시보드 목록은 선택한 상태만 서버에서 조회
  const overviewQuery = useTeamTasks(user.userId, selectedTeamId, autoRefresh, taskStatus === "all" ? null : taskStatus);
  const overviewTasks = useMemo(
    () => taskAccessDenied ? [] : overviewQuery.data ?? [],
    [taskAccessDenied, overviewQuery.data],
  );
  const countsQuery = useTeamTaskCounts(user.userId, selectedTeamId, autoRefresh);
  const taskCounts = taskAccessDenied ? undefined : countsQuery.data;
  const selectedTaskId = conversation?.teamId === selectedTeamId ? conversation.taskId : null;
  const unreadTaskIds = new Set([...tasks, ...overviewTasks].filter((task) => realtime.isUnread(task.teamId, task.taskId)).map((task) => task.taskId));
  const unreadCount = teams.reduce((count, team) => count + (realtime.unreadByTeam[String(team.teamId)] ?? 0), 0);

  useEffect(() => {
    if (tasksQuery.error) onError(tasksQuery.error);
  }, [tasksQuery.error, onError]);

  function selectTask(taskId: number) {
    if (selectedTeamId === null) return;
    setConversation({ teamId: selectedTeamId, taskId });
    setView("conversation");
  }

  // 데스크톱 알림에서 다른 팀의 작업을 열면 팀도 함께 전환
  function openTask(teamId: number, taskId: number) {
    if (!teams.some((team) => team.teamId === teamId)) return;
    selectTeam(teamId);
    setConversation({ teamId, taskId });
    setView("conversation");
    setDashboardRequest((request) => request + 1);
  }

  const teamIds = useMemo(() => teams.map((team) => team.teamId), [teams]);
  useDesktopUpdates({
    userId: user.userId,
    email: user.email,
    teamIds,
    onUpdates: (items) => {
      // 한 번만 오는 폴더 누락 안내는 작업 소식에 묻히지 않도록 모두 표시
      for (const item of items) {
        if (item.kind === "TASK_COMPLETED" && item.taskId) {
          showCompletedNotice(Number(item.teamId), Number(item.taskId), item.body);
          continue;
        }
        const kind = !item.taskId
          || ["TASK_STATUS_CHANGED", "TASK_OVERDUE", "PROJECT_MISSING"].includes(item.kind)
          ? "error"
          : item.kind === "TASK_COMPLETED" ? "success" : "info";
        notify(
          item.body,
          kind,
          item.taskId
            ? {
                label: t("열기"),
                onClick: () => openTask(Number(item.teamId), Number(item.taskId)),
              }
            : undefined,
          { title: t(item.title) },
        );
      }
      void tasksQuery.refetch();
    },
    onOpenTask: ({ teamId, taskId }) => openTask(teamId, taskId),
  });

  function changeAutoRefresh(enabled: boolean) {
    setAutoRefresh(enabled);
    try {
      localStorage.setItem(`devlink:${user.userId}:auto-refresh`, enabled ? "on" : "off");
    } catch {
      notify(t("설정은 현재 화면에 적용되었지만 브라우저에 저장하지 못했어요."), "error");
    }
  }

  const sceneMembers = useMemo<PreviewMember[]>(() => {
    const agentsByOwner = new Map<number, PreviewMember["agents"]>();
    for (const agent of agents) {
      const ownedAgents = agentsByOwner.get(agent.ownerUserId) ?? [];
      ownedAgents.push({
        id: String(agent.agentId),
        name: agent.name,
        tool: agent.toolType === "CODEX" ? "Codex" : "Claude Code",
        project: agent.projectName,
        description: agent.roleDescription ?? "",
        online: agent.status === "ONLINE",
      });
      agentsByOwner.set(agent.ownerUserId, ownedAgents);
    }
    return members.map((member, index) => ({
      id: String(member.userId),
      name: member.name,
      initials: Array.from(member.name.trim())[0] ?? "?",
      nickname: member.nickname ?? "",
      role: member.role,
      joinedAt: formatDate(member.joinedAt, getLocale(i18n.language)),
      color: memberColors[index % memberColors.length],
      agents: agentsByOwner.get(member.userId) ?? [],
    }));
  }, [members, agents, i18n.language]);

  const sceneConnections = useMemo(
    () => getAgentSessionConnections(activeTasks, selectedTeamId, sceneMembers),
    [activeTasks, selectedTeamId, sceneMembers],
  );

  const agentActivities = useMemo(
    () => getAgentTaskActivities({
      tasks: activeTasks,
      teamId: selectedTeamId,
      agentIds: agents.map((agent) => String(agent.agentId)),
      loading: activeTasksLoading,
      unavailable: activeTasksUnavailable,
      translateTitle: t,
    }),
    [activeTasks, selectedTeamId, agents, activeTasksLoading, activeTasksUnavailable, t],
  );

  const canInvite = selectedTeam?.myRole === "OWNER" && !teamsLoading && !workspaceLoading;

  function openTeamInvite() {
    setView("teams");
    inviteButton.current?.click();
  }

  return (
    <ImmersiveTeamPreview workspace={{
      teams,
      selectedTeam,
      members: sceneMembers,
      connections: sceneConnections,
      agentActivities,
      agentCount: agents.length,
      sceneStatus,
      onSelectTeam: selectTeam,
      onRetry: refreshAll,
      onInvite: canInvite ? openTeamInvite : undefined,
      dashboardRequest,
      initialDashboard: initialView === "tree",
      unreadCount,
      renderDashboard: (showScene, dashboardVisible) => (
        <DashboardLayout
          view={view}
          onViewChange={setView}
          teams={teams}
          selectedTeamId={selectedTeamId}
          teamsLoading={teamsLoading}
          workspaceLoading={workspaceLoading}
          onSelectTeam={selectTeam}
          onRefresh={refreshAll}
          onReturnToScene={showScene}
          taskList={tasks}
          taskCount={taskCounts?.total}
          hasMoreTasks={tasksQuery.hasNextPage}
          loadingMoreTasks={tasksQuery.isFetchingNextPage}
          onLoadMoreTasks={() => { void tasksQuery.fetchNextPage(); }}
          tasksLoading={tasksLoading}
          tasksError={tasksError}
          selectedTaskId={selectedTaskId}
          onSelectTask={selectTask}
          unreadTaskIds={unreadTaskIds}
          unreadByTeam={realtime.unreadByTeam}
        >
            {workspaceError && ["workspace", "agents", "teams"].includes(view) && <div className="workspace-error" role="alert"><Icon name="shield" /><p>{workspaceError}</p><button type="button" className="button button-secondary button-small" onClick={refreshAll}>{t("다시 불러오기")}</button></div>}
            {view === "workspace" && <WorkspaceOverviewView
              team={selectedTeam} members={members} agents={agents}
              workspaceLoading={workspaceLoading || sceneStatus === "loading"} workspaceError={!!workspaceError}
              tasks={overviewTasks} tasksLoading={selectedTeamId !== null && overviewQuery.isPending}
              tasksError={overviewQuery.error instanceof Error ? overviewQuery.error.message : null} onSelectTask={selectTask}
              status={taskStatus} onStatusChange={setTaskStatus} taskCounts={taskCounts}
              hasMoreTasks={overviewQuery.hasNextPage} loadingMoreTasks={overviewQuery.isFetchingNextPage}
              onLoadMoreTasks={() => { void overviewQuery.fetchNextPage(); }}
              onManageTeams={() => setView("teams")} onManageAgents={() => setView("agents")}
              onGuide={() => setView("guide")} onInvite={openTeamInvite} onRetryTasks={() => { void overviewQuery.refetch(); }}
              unreadTaskIds={unreadTaskIds}
            />}
            <div hidden={view !== "teams"}>
              <div className="workspace-view-heading"><h1>{t("팀 관리")}</h1></div>
              <TeamsPanel teams={teams} selectedTeam={selectedTeam} members={members} currentUserId={user.userId}
                loading={teamsLoading || workspaceLoading} onSelectTeam={selectTeam} onTeamsChanged={selectTeam}
                onRefresh={refreshAll} onError={onError} onNotice={notify} inviteButtonRef={inviteButton} />
            </div>
            {view === "agents" && <div>
              <div className="workspace-view-heading"><h1>{t("Agent 관리")}</h1></div>
              {selectedTeam ? <AgentsPanel key={selectedTeam.teamId} team={selectedTeam} agents={agents} members={members}
                currentUserId={user.userId} currentUserEmail={user.email} loading={workspaceLoading || !!workspaceError}
                onRefresh={refreshWorkspace} onError={onError} onNotice={notify} />
                : <section className="workspace-selection-empty"><EmptyState title={teamsLoading ? t("팀 정보 불러오는 중") : t("참여 중인 팀 없음")} description={t("팀을 만들거나 초대 코드로 참여하면, 이곳에서 팀의 Agent를 관리할 수 있어요.")} icon={<Icon name="team" size={28} />} /><button type="button" className="button button-primary" onClick={() => setView("teams")}>{t("팀 관리로 이동")}<Icon name="arrow" size={15} /></button></section>}
            </div>}
            {view === "tree" && (
              <Suspense fallback={<p role="status">{t("소스코드 맵을 준비하고 있어요.")}</p>}>
                <DependencyMapView userId={user.userId} team={selectedTeam} teamsPending={teamsPending} teamsError={teamsError} />
              </Suspense>
            )}
            {view === "conversation" && (selectedTeamId !== null && selectedTaskId !== null
              ? <TaskConversationView userId={user.userId} userEmail={user.email} agents={agents} teamId={selectedTeamId} taskId={selectedTaskId} autoRefresh={autoRefresh} active={dashboardVisible && view === "conversation"} onRead={realtime.markRead} onError={onError} onBack={() => setView("workspace")} />
              : <section className="workspace-selection-empty"><EmptyState title={t("대화 선택")} description={t("왼쪽 채팅 목록에서 현재 팀의 작업 대화 기록을 열 수 있어요.")} icon={<Icon name="book" size={28} />} /></section>)}
            {view === "guide" && <GuidePage />}
            {view === "settings" && <WorkspaceSettingsView user={user} autoRefresh={autoRefresh} onAutoRefreshChange={changeAutoRefresh} loggingOut={loggingOut} onLogout={() => { void logout(); }} onGuide={() => setView("guide")} />}
            {view === "design" && <WorkspaceDesignView />}
        </DashboardLayout>
      ),
    }} />
  );
}
