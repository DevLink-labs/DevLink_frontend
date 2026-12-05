import { apiClient } from "@/lib/apiClient";
import type { TaskAcceptance, TaskCounts, TaskDetail, TaskHistory, TaskRecentResponse, TaskStatus } from "../types";
import { compareSequences } from "../utils/taskPresentation";

function teamTasksPath(teamId: number): string {
  return `/web/teams/${teamId}/tasks`;
}

export const taskApi = {
  // 최근 활동순 목록. cursor는 다음 페이지, updatedAfter는 해당 시각 이후 변경분 조회
  listRecentTasks: (
    teamId: number,
    options: { status?: TaskStatus | null; cursor?: string | null; updatedAfter?: string; size?: number } = {},
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ size: String(options.size ?? 30) });
    if (options.status) params.set("status", options.status);
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.updatedAfter) params.set("updatedAfter", options.updatedAfter);
    return apiClient.get<TaskRecentResponse>(`${teamTasksPath(teamId)}/recent?${params}`, signal);
  },

  getTaskCounts: (teamId: number, signal?: AbortSignal) =>
    apiClient.get<TaskCounts>(`${teamTasksPath(teamId)}/counts`, signal),

  getTaskDetail: (teamId: number, taskId: number, signal?: AbortSignal) =>
    apiClient.get<TaskDetail>(`${teamTasksPath(teamId)}/${taskId}`, signal),

  acceptTask: (teamId: number, taskId: number, version: number) =>
    apiClient.post<TaskAcceptance>(`${teamTasksPath(teamId)}/${taskId}/accept`, { version }),

  getTaskHistory: (
    teamId: number,
    taskId: number,
    beforeSequence: string | null = null,
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ limit: "50" });
    if (beforeSequence !== null) params.set("beforeSequence", beforeSequence);
    return apiClient.get<TaskHistory>(
      `${teamTasksPath(teamId)}/${taskId}/events?${params}`,
      signal,
    );
  },

  getTaskEventsAfter: (teamId: number, taskId: number, afterSequence: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ limit: "50", afterSequence });
    return apiClient.get<TaskHistory>(`${teamTasksPath(teamId)}/${taskId}/events?${params}`, signal);
  },
};

export async function getTaskUpdates(
  teamId: number,
  taskId: number,
  anchorSequence: string,
  signal?: AbortSignal,
): Promise<TaskHistory[]> {
  const pages: TaskHistory[] = [];
  let afterSequence = anchorSequence;

  // 마지막으로 받은 순번 이후 기록을 순서대로 회수해 누락 방지
  while (true) {
    const response = await taskApi.getTaskEventsAfter(teamId, taskId, afterSequence, signal);
    pages.push(response);

    const next = response.nextAfterSequence;
    if (!response.hasNext || !next || compareSequences(next, afterSequence) <= 0) break;
    afterSequence = next;
  }

  return pages;
}
