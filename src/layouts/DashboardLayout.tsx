import { useTranslation } from "@/lib/i18n";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import PageTitle from "@/components/common/PageTitle";
import BrandLogo from "@/components/common/BrandLogo";
import { Icon } from "@/components/ui";
import { useSession } from "@/features/auth/hooks/useSession";
import type { Team } from "@/features/teams/types";
import type { TaskListItem } from "@/features/tasks/types";
import { taskTitle, taskStatusLabels } from "@/features/tasks/utils/taskPresentation";
import { API_BASE_URL } from "@/lib/apiClient";
import "@/styles/dashboard-layout.css";

export type WorkspaceView = "workspace" | "agents" | "teams" | "tree" | "conversation" | "guide" | "settings" | "design";

interface DashboardLayoutProps {
  children: ReactNode;
  view: WorkspaceView;
  onViewChange: (view: WorkspaceView) => void;
  teams: Team[];
  selectedTeamId: number | null;
  teamsLoading: boolean;
  workspaceLoading: boolean;
  onSelectTeam: (teamId: number) => void;
  onRefresh: () => void;
  onReturnToScene: () => void;
  taskList?: TaskListItem[];
  taskCount?: number;
  hasMoreTasks?: boolean;
  loadingMoreTasks?: boolean;
  onLoadMoreTasks?: () => void;
  tasksLoading?: boolean;
  tasksError?: string | null;
  selectedTaskId?: number | null;
  onSelectTask?: (taskId: number) => void;
  unreadTaskIds?: ReadonlySet<number>;
  unreadByTeam?: Record<string, number>;
  demo?: boolean;
}

const viewLabels: Record<WorkspaceView, string> = {
  workspace: "대시보드",
  agents: "Agent 관리",
  teams: "팀 관리",
  tree: "소스코드 맵",
  conversation: "채팅",
  guide: "사용 가이드",
  settings: "설정",
  design: "디자인 미리보기",
};

function SettingsIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9.3 3-.6 2.3-2 .9-2.2-.7L3 8l1.6 1.7v2.6L3 14l1.5 2.5 2.2-.7 2 .9.6 2.3h3.4l.6-2.3 2-.9 2.2.7L19 14l-1.6-1.7V9.7L19 8l-1.5-2.5-2.2.7-2-.9-.6-2.3Z" transform="translate(1 1)" /><circle cx="12" cy="12" r="3" /></svg>;
}

function ChatSessionTitle({ title, active, visible }: { title: string; active: boolean; visible: boolean }) {
  const clipRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const clip = clipRef.current;
    const text = textRef.current;
    if (!clip || !text || !active || !visible) return;

    function measure() {
      if (!clip || !text) return;
      const overflow = text.scrollWidth - clip.clientWidth;
      const distance = clip.clientWidth > 0 && overflow > 1 ? overflow + 20 : 0;
      clip.dataset.overflowing = String(distance > 0);
      clip.style.setProperty("--chat-title-distance", `${distance}px`);
      clip.style.setProperty("--chat-title-duration", `${Math.max(7, distance / 32 + 3.2)}s`);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(clip);
    observer.observe(text);
    const frame = requestAnimationFrame(measure);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      delete clip.dataset.overflowing;
      clip.style.removeProperty("--chat-title-distance");
      clip.style.removeProperty("--chat-title-duration");
    };
  }, [title, active, visible]);

  return <span className="dashboard-chat-title-clip" ref={clipRef}><strong ref={textRef}>{title}</strong></span>;
}

function DashboardTeamPicker({ teams, selectedTeamId, loading, onSelectTeam, unreadByTeam }: {
  teams: Team[];
  selectedTeamId: number | null;
  loading: boolean;
  onSelectTeam: (teamId: number) => void;
  unreadByTeam?: Record<string, number>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const disabled = loading || teams.length === 0;
  const expanded = open && !disabled;
  const selectedTeam = teams.find((team) => team.teamId === selectedTeamId);
  const unreadCount = teams.reduce((count, team) => count + (unreadByTeam?.[String(team.teamId)] ?? 0), 0);

  useEffect(() => {
    if (!expanded) return;
    const selected = list.current?.querySelector<HTMLButtonElement>("[aria-selected='true']");
    (selected ?? list.current?.querySelector("button"))?.focus();

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    }

    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [expanded]);

  function closePicker() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (expanded && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePicker();
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!expanded) {
      if (step && !disabled) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (!step && event.key !== "Home" && event.key !== "End") return;
    const options = Array.from(list.current?.querySelectorAll("button") ?? []);
    if (options.length === 0) return;
    event.preventDefault();
    const current = options.indexOf(event.target as HTMLButtonElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
      : current < 0 ? (step > 0 ? 0 : options.length - 1) : (current + step + options.length) % options.length;
    options[next]?.focus();
  }

  return (
    <div className="dashboard-team-picker" ref={picker} onKeyDown={handleKeyDown}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <button type="button" className="dashboard-team-trigger" ref={trigger} disabled={disabled}
        aria-label={t("현재 팀 변경, {{team}}{{unread}}", { team: selectedTeam?.name ?? t("선택한 팀 없음"), unread: unreadCount ? t(", 읽지 않은 채팅 {{count}}개", { count: unreadCount }) : "" })} aria-haspopup="listbox"
        aria-expanded={expanded} aria-controls={expanded ? listId : undefined} onClick={() => setOpen((current) => !current)}>
        <span className="dashboard-team-symbol" aria-hidden="true"><Icon name="team" size={17} /></span>
        <span className="dashboard-team-copy"><span>{t("현재 팀")}</span><strong>{loading ? t("팀 불러오는 중") : selectedTeam?.name ?? (teams.length ? t("팀 선택") : t("참여 중인 팀 없음"))}</strong></span>
        {unreadCount > 0 && <span className="dashboard-unread-dot" aria-hidden="true" />}
        <Icon name="chevron" size={15} className="dashboard-team-chevron" />
      </button>
      {expanded && (
        <div className="dashboard-team-panel">
          <div className="dashboard-team-panel-heading"><span>{t("참여 중인 팀")}</span><span>{teams.length}</span></div>
          <ul className="dashboard-team-options" ref={list} id={listId} role="listbox" aria-label={t("현재 팀 변경")}>
            {teams.map((team) => (
              <li role="none" key={team.teamId}>
                <button type="button" role="option" aria-selected={team.teamId === selectedTeamId} tabIndex={-1}
                  onClick={() => { closePicker(); onSelectTeam(team.teamId); }}>
                  <span className="dashboard-team-initial" aria-hidden="true">{Array.from(team.name.trim())[0] ?? "?"}</span>
                  <span className="dashboard-team-option-name">{team.name}</span>
                  {(unreadByTeam?.[String(team.teamId)] ?? 0) > 0 && <span className="dashboard-unread-count" aria-label={t("읽지 않은 채팅 {{count}}개", { count: unreadByTeam?.[String(team.teamId)] })}>{unreadByTeam?.[String(team.teamId)]}</span>}
                  {team.teamId === selectedTeamId && <Icon name="check" size={16} />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function DashboardSidebarTooltip({ sidebar }: { sidebar: RefObject<HTMLElement | null> }) {
  const tooltipId = useId();
  const tooltip = useRef<HTMLDivElement>(null);
  const positionTooltip = useRef<(() => void) | null>(null);
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    const container = sidebar.current;
    if (!container) return;
    const mobile = window.matchMedia("(max-width: 760px)");
    let hovered: HTMLElement | null = null;
    let target: HTMLElement | null = null;
    let mode: "pointer" | "focus" = "pointer";
    let pointerX = 0;
    let pointerY = 0;
    let frame = 0;

    function findControl(node: EventTarget | null) {
      const control = node instanceof Element ? node.closest<HTMLElement>("[data-sidebar-tooltip]") : null;
      return control && container?.contains(control) ? control : null;
    }

    function position() {
      const card = tooltip.current;
      if (!card || !target) return;
      const rect = target.getBoundingClientRect();
      const width = card.offsetWidth;
      const height = card.offsetHeight;
      let x = mode === "pointer" ? pointerX + 14 : rect.right + 12;
      let y = mode === "pointer" ? pointerY + 16 : rect.top + (rect.height - height) / 2;
      if (mode === "pointer" && x + width > window.innerWidth - 8) x = pointerX - width - 14;
      if (mode === "pointer" && y + height > window.innerHeight - 8) y = pointerY - height - 12;
      x = Math.max(8, Math.min(x, window.innerWidth - width - 8));
      y = Math.max(8, Math.min(y, window.innerHeight - height - 8));
      card.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      card.style.visibility = "visible";
    }

    function schedulePosition() {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; position(); });
    }

    function clearTarget() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (target?.getAttribute("aria-describedby") === tooltipId) target.removeAttribute("aria-describedby");
      target = null;
      if (tooltip.current) tooltip.current.style.visibility = "hidden";
    }

    function dismiss() {
      clearTarget();
      setLabel(null);
    }

    function show(control: HTMLElement, nextMode: "pointer" | "focus") {
      if (mobile.matches || control.matches(":disabled")) return;
      clearTarget();
      target = control;
      mode = nextMode;
      control.setAttribute("aria-describedby", tooltipId);
      setLabel(control.dataset.sidebarTooltip ?? null);
      schedulePosition();
    }

    function pointerOver(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      const control = findControl(event.target);
      if (control === hovered) return;
      hovered = control;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (control) show(control, "pointer");
      else dismiss();
    }

    function pointerMove(event: PointerEvent) {
      if (!target || mode !== "pointer") return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      schedulePosition();
    }

    function pointerOut(event: PointerEvent) {
      if (findControl(event.relatedTarget) === hovered) return;
      hovered = null;
      dismiss();
    }

    function pointerLeave() {
      hovered = null;
      dismiss();
    }

    function focusIn(event: FocusEvent) {
      const control = findControl(event.target);
      if (control?.matches(":focus-visible")) show(control, "focus");
    }

    function keyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }

    positionTooltip.current = position;
    container.addEventListener("pointerover", pointerOver);
    container.addEventListener("pointermove", pointerMove);
    container.addEventListener("pointerout", pointerOut);
    container.addEventListener("pointerleave", pointerLeave);
    container.addEventListener("focusin", focusIn);
    container.addEventListener("focusout", dismiss);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("scroll", dismiss, true);
    document.addEventListener("keydown", keyDown);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      clearTarget();
      positionTooltip.current = null;
      container.removeEventListener("pointerover", pointerOver);
      container.removeEventListener("pointermove", pointerMove);
      container.removeEventListener("pointerout", pointerOut);
      container.removeEventListener("pointerleave", pointerLeave);
      container.removeEventListener("focusin", focusIn);
      container.removeEventListener("focusout", dismiss);
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("scroll", dismiss, true);
      document.removeEventListener("keydown", keyDown);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [sidebar, tooltipId]);

  return label ? createPortal(<div className="dashboard-sidebar-tooltip" role="tooltip" id={tooltipId}
    ref={(node) => { tooltip.current = node; if (node) positionTooltip.current?.(); }}>{label}</div>, document.body) : null;
}

export default function DashboardLayout({
  children, view, onViewChange, teams, selectedTeamId, teamsLoading,
  workspaceLoading, onSelectTeam, onRefresh, onReturnToScene,
  taskList = [], taskCount, hasMoreTasks = false, loadingMoreTasks = false, onLoadMoreTasks,
  tasksLoading = false, tasksError = null,
  selectedTaskId = null, onSelectTask,
  unreadTaskIds, unreadByTeam,
  demo = false,
}: DashboardLayoutProps) {
  const { t } = useTranslation();
  const { user, connection, loggingOut, logout } = useSession();
  const sidebar = useRef<HTMLElement>(null);
  const menuDialog = useRef<HTMLDialogElement>(null);
  const sidebarId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    const dialog = menuDialog.current;
    if (menuOpen && dialog && !dialog.open) dialog.showModal();
    if (!menuOpen && dialog?.open) dialog.close();
  }, [menuOpen]);

  if (!user) return null;

  const profileName = user.nickname || user.name;
  const profileEmail = user.email;
  const selectedTask = taskList.find((task) => task.taskId === selectedTaskId);
  const pageLabel = t(viewLabels[view]);
  const WorkspaceContent = demo ? "div" : "main";

  function changeView(next: WorkspaceView) {
    if (demo && next !== "agents" && next !== "conversation") return;
    onViewChange(next);
    setMenuOpen(false);
  }

  function selectTask(taskId: number) {
    onSelectTask?.(taskId);
    changeView("conversation");
  }

  function sidebarContent(mobile = false) {
    const collapsed = !mobile && sidebarCollapsed;
    const hint = (label: string) => ({ title: collapsed ? undefined : label, "data-sidebar-tooltip": collapsed ? label : undefined });
    const emptyChatMessage = tasksLoading ? t("채팅을 불러오고 있어요.") : selectedTeamId === null ? t("팀을 선택하면 채팅이 표시됩니다.") : t("아직 시작한 대화가 없어요.");
    return <>
      <div className="dashboard-sidebar-brand">
        <a className="brand" href={demo ? "/demo" : "/"} aria-label={t("DevLink 홈")} {...hint(t("DevLink 홈"))}><BrandLogo /></a>
        {mobile && <button type="button" className="icon-button" aria-label={t("메뉴 닫기")} onClick={() => setMenuOpen(false)}><Icon name="close" /></button>}
      </div>
      <span className="dashboard-nav-label">{t("워크스페이스")}</span>
      <nav className="main-nav" aria-label={t("주 메뉴")}>
        <button type="button" className={`nav-item${view === "workspace" ? " active" : ""}`} onClick={() => changeView("workspace")} aria-disabled={demo || undefined} aria-current={view === "workspace" ? "page" : undefined} aria-label={t("대시보드")} {...hint(t("대시보드"))}><Icon name="grid" size={19} /><span>{t("대시보드")}</span></button>
        <button type="button" className={`nav-item${view === "agents" ? " active" : ""}`} onClick={() => changeView("agents")} aria-current={view === "agents" ? "page" : undefined} aria-label={t("Agent 관리")} {...hint(t("Agent 관리"))}><Icon name="agent" size={19} /><span>{t("Agent 관리")}</span></button>
        <button type="button" className={`nav-item${view === "teams" ? " active" : ""}`} onClick={() => changeView("teams")} aria-disabled={demo || undefined} aria-current={view === "teams" ? "page" : undefined} aria-label={t("팀 관리")} {...hint(t("팀 관리"))}><Icon name="team" size={19} /><span>{t("팀 관리")}</span></button>
        {!demo && <button type="button" className={`nav-item${view === "tree" ? " active" : ""}`} onClick={() => changeView("tree")} aria-current={view === "tree" ? "page" : undefined} aria-label={t("소스코드 맵")} {...hint(t("소스코드 맵"))}><Icon name="activity" size={19} /><span>{t("소스코드 맵")}</span></button>}
      </nav>
      {!collapsed && <section className="dashboard-chats" aria-label={t("최근 채팅")}>
        <div className="dashboard-chats-heading"><h2>{t("최근 채팅")}</h2><span>{taskCount ?? taskList.length}</span>{tasksLoading && <span className="dashboard-chat-updating" role="status">{t("갱신 중")}</span>}</div>
        {tasksError && <div className="dashboard-chat-error" role="status"><p>{t("채팅을 불러오지 못했어요.")}</p><button type="button" onClick={onRefresh} disabled={tasksLoading} aria-label={t("채팅 다시 불러오기")} title={t("채팅 다시 불러오기")}>{t("다시 불러오기")}</button></div>}
        <div className="dashboard-chat-list">
          {taskList.map((task) => {
            const active = view === "conversation" && selectedTaskId === task.taskId;
            const unread = unreadTaskIds?.has(task.taskId) ?? false;
            const label = `#${task.taskId} ${taskTitle(task, t)}, ${t(taskStatusLabels[task.status])}${unread ? t(", 읽지 않은 새 내용 있음") : ""}`;
            return <button className={`dashboard-chat-item${active ? " is-selected" : ""}${unread ? " has-unread" : ""}`} type="button" key={task.taskId} onClick={() => selectTask(task.taskId)} aria-current={active ? "page" : undefined} aria-label={label} title={label} disabled={!onSelectTask}>
              <span className="dashboard-chat-title">{unread && <span className="dashboard-unread-dot" aria-hidden="true" />}<ChatSessionTitle title={taskTitle(task, t)} active={active} visible={!mobile || menuOpen} /><span className={`dashboard-task-badge dashboard-task-${task.status.toLowerCase()}`}>{t(taskStatusLabels[task.status])}</span></span>
            </button>;
          })}
          {hasMoreTasks && <button type="button" className="dashboard-chat-more" onClick={onLoadMoreTasks} disabled={loadingMoreTasks}>{loadingMoreTasks ? t("불러오는 중") : t("작업 더 보기")}</button>}
          {taskList.length === 0 && !tasksError && <div className="dashboard-chat-empty" title={emptyChatMessage}><Icon name="book" size={23} /><p>{emptyChatMessage}</p></div>}
        </div>
      </section>}
      <div className="dashboard-sidebar-footer">
      {!demo && import.meta.env.DEV && <div className="dashboard-sidebar-utility"><button type="button" className={`nav-item dashboard-design-link${view === "design" ? " active" : ""}`} onClick={() => changeView("design")} aria-current={view === "design" ? "page" : undefined} aria-label={t("디자인 미리보기")} {...hint(t("디자인 미리보기"))}><Icon name="eye" size={18} /><span>{t("디자인 미리보기")}</span><Icon name="chevron" size={14} /></button></div>}
      <div className="sidebar-bottom"><div className="sidebar-profile">
        <button type="button" className="dashboard-profile" onClick={() => changeView("settings")} aria-disabled={demo || undefined} aria-label={t("{{name}}, 내 프로필과 설정 열기", { name: profileName })} {...hint(t("{{name}} · 내 프로필과 설정", { name: profileName }))}><span className="avatar">{profileName.slice(0, 1)}</span><span className="dashboard-profile-text"><strong>{profileName}</strong><span title={collapsed ? undefined : profileEmail}>{profileEmail}</span></span></button>
        {!collapsed && <>
          <button type="button" className={`icon-button${view === "settings" || view === "guide" ? " is-selected" : ""}`} onClick={() => changeView("settings")} aria-disabled={demo || undefined} aria-label={t("설정")} title={t("설정")}><SettingsIcon /></button>
          <button type="button" className="icon-button" onClick={logout} disabled={loggingOut} aria-disabled={demo || undefined} aria-label={loggingOut ? t("로그아웃 처리 중") : t("로그아웃")} title={t("로그아웃")}><Icon name="logout" size={17} /></button>
        </>}
      </div></div>
      </div>
    </>;
  }

  return <div className={`workspace-dashboard app-shell min-h-screen${view === "conversation" ? " is-conversation" : ""}${view === "tree" ? " is-tree" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
    {!demo && <PageTitle title={view === "conversation" && selectedTask ? taskTitle(selectedTask, t) : pageLabel} />}
    <aside className="sidebar" aria-label={t("워크스페이스 메뉴")} ref={sidebar}>
      <div className="dashboard-sidebar-content" id={sidebarId}>{sidebarContent()}</div>
      <button type="button" className="dashboard-sidebar-toggle" onClick={() => setSidebarCollapsed((current) => !current)} aria-label={sidebarCollapsed ? t("사이드바 펼치기") : t("사이드바 접기")} title={sidebarCollapsed ? undefined : t("사이드바 접기")} data-sidebar-tooltip={sidebarCollapsed ? t("사이드바 펼치기") : undefined} aria-expanded={!sidebarCollapsed} aria-controls={sidebarId}>
        <span className="dashboard-sidebar-toggle-hint" aria-hidden="true"><Icon name="chevron" size={15} /></span>
      </button>
    </aside>
    {sidebarCollapsed && !menuOpen && <DashboardSidebarTooltip sidebar={sidebar} />}
    <dialog ref={menuDialog} className="dashboard-menu-dialog" aria-label={t("워크스페이스 메뉴")} onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }} onCancel={(event) => { event.preventDefault(); setMenuOpen(false); }} onClick={(event) => { if (event.target === event.currentTarget) setMenuOpen(false); }}><div className="dashboard-mobile-sidebar">{sidebarContent(true)}</div></dialog>
    <div className="main-shell">
      <header className="topbar">
        <div className="dashboard-topbar-context">
          <button type="button" className="icon-button dashboard-mobile-menu-button" onClick={() => setMenuOpen(true)} aria-label={t("워크스페이스 메뉴 열기{{unread}}", { unread: unreadTaskIds?.size ? t(", 읽지 않은 새 내용 있음") : "" })} aria-haspopup="dialog" aria-expanded={menuOpen}><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>{(unreadTaskIds?.size ?? 0) > 0 && <span className="dashboard-unread-dot dashboard-menu-unread" aria-hidden="true" />}</button>
          <div className="breadcrumb"><span>{t("워크스페이스")}</span><Icon name="chevron" size={12} /><strong>{pageLabel}</strong></div>
        </div>
        <button type="button" className="space-navigation-button dashboard-return-scene" data-direction="up" onClick={onReturnToScene} aria-disabled={demo || undefined}>
          <span>{t("3D 스페이스로 가기")}</span><Icon name="chevrons" size={20} className="space-navigation-arrows" />
        </button>
        <div className="topbar-actions">
          {connection !== "online" && <span className={`connection-indicator connection-${connection}`} title={API_BASE_URL || t("로컬 개발 프록시")} role="status"><span className="status-dot" />{connection === "checking" ? t("확인 중") : t("연결 확인 필요")}</span>}
          <DashboardTeamPicker teams={teams} selectedTeamId={selectedTeamId} loading={teamsLoading} onSelectTeam={onSelectTeam} unreadByTeam={unreadByTeam} />
          <button type="button" className="icon-button refresh-button dashboard-refresh" onClick={onRefresh} aria-label={t("전체 새로고침")} title={t("전체 새로고침")} aria-disabled={demo || undefined} disabled={teamsLoading || workspaceLoading || tasksLoading} aria-busy={teamsLoading || workspaceLoading || tasksLoading}><Icon name="refresh" size={18} /></button>
        </div>
      </header>
      <WorkspaceContent className="workspace-main">{children}</WorkspaceContent>
    </div>
  </div>;
}
