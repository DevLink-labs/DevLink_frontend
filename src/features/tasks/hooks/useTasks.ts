import { useEffect, useMemo } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/lib/apiClient";
import { getTaskUpdates, taskApi } from "../api/taskApi";
import type { InfiniteData } from "@tanstack/react-query";
import type { TaskDetail, TaskHistory, TaskRecentResponse, TaskStatus } from "../types";
import { taskKeys } from "../utils/taskKeys.js";
import { flattenTaskPages, latestSequence, latestTaskActivity, verifiedSequence, mergeHistoryData, mergeLiveHistory, mergeTaskPages, mergeTaskSnapshots } from "../utils/taskRealtimeState.js";
import type { TaskListData, TaskLiveHistory } from "../utils/taskRealtimeState.js";

type TaskSnapshots = Record<string, { task: TaskDetail; receivedAt: number }>;

export { taskKeys } from "../utils/taskKeys.js";

function useStreamConnected(userId: number) {
  return useQuery({
    queryKey: taskKeys.stream(userId),
    queryFn: async () => false,
    enabled: false,
    initialData: false,
  }).data;
}

export function useTeamTasks(
  userId: number,
  teamId: number | null,
  autoRefresh = true,
  status: TaskStatus | null = null,
) {
  const client = useQueryClient();
  const connected = useStreamConnected(userId);
  const listKey = taskKeys.list(userId, teamId, status);
  const listsKey = taskKeys.list(userId, teamId);
  const changesKey = taskKeys.changes(userId, teamId);
  const list = useInfiniteQuery<
    TaskRecentResponse,
    Error,
    TaskListData,
    typeof listKey,
    string | null
  >({
    queryKey: listKey,
    queryFn: async ({ signal, pageParam }) => {
      const startedAt = Date.now();
      const page = await taskApi.listRecentTasks(teamId!, { status, cursor: pageParam }, signal);
      if (pageParam !== null) return page;
      // 첫 페이지는 방금 받은 최신 상태이므로 변경분 조회를 바로 반복하지 않음
      client.setQueryData<number>(changesKey, (count) => count ?? 0);
      // 조회 중 실시간으로 받은 작업 보존
      const snapshots = client.getQueryData<TaskSnapshots>(taskKeys.snapshots(userId));
      return { ...page, items: mergeTaskSnapshots(page.items, snapshots, startedAt, teamId, status) };
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.hasNext && lastPage.nextCursor !== null ? lastPage.nextCursor : undefined,
    enabled: teamId !== null,
    // 불러온 페이지는 유지하고 이후 변경은 실시간 이벤트와 변경분 조회로 반영
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
  });
  const changes = useQuery({
    queryKey: changesKey,
    queryFn: async ({ signal }) => {
      const startedAt = Date.now();
      const lists = client.getQueryCache().findAll({ queryKey: listsKey });
      const since = latestTaskActivity(lists.map((query) => query.state.data as TaskListData | undefined));
      // 기준 시각이 없으면 불러온 목록을 처음부터 다시 조회
      if (!since) {
        await client.invalidateQueries({ queryKey: listsKey });
        return 0;
      }
      const page = await taskApi.listRecentTasks(teamId!, { updatedAfter: since, size: 100 }, signal);
      // 변경이 한 번에 받을 양보다 많으면 불러온 목록 전체를 다시 조회
      if (page.hasNext) {
        await client.invalidateQueries({ queryKey: listsKey });
        return page.items.length;
      }
      const snapshots = client.getQueryData<TaskSnapshots>(taskKeys.snapshots(userId));
      const changed = mergeTaskSnapshots(page.items, snapshots, startedAt, teamId);
      // 전체 목록과 상태 필터 목록 모두에 변경된 작업 반영
      for (const query of lists) {
        client.setQueryData<TaskListData>(query.queryKey, (current) =>
          changed.reduce<TaskListData | undefined>(
            (next, task) => mergeTaskPages(next, task, (query.queryKey[5] ?? null) as TaskStatus | null),
            current,
          ));
      }
      return changed.length;
    },
    enabled: teamId !== null && list.data !== undefined,
    staleTime: 15_000,
    refetchOnWindowFocus: autoRefresh,
    refetchOnReconnect: autoRefresh,
    refetchInterval: autoRefresh && !connected ? 30_000 : false,
  });
  const data = useMemo(() => list.data ? flattenTaskPages(list.data) : undefined, [list.data]);
  const error = list.error ?? changes.error;

  return {
    data,
    error,
    isError: error !== null,
    isPending: list.isPending,
    hasNextPage: list.hasNextPage,
    isFetchingNextPage: list.isFetchingNextPage,
    fetchNextPage: list.fetchNextPage,
    // 불러온 목록이 있으면 변경분만 다시 조회
    refetch: () => list.data ? changes.refetch() : list.refetch(),
  };
}

export function useTeamTaskCounts(userId: number, teamId: number | null, autoRefresh = true) {
  const connected = useStreamConnected(userId);
  return useQuery({
    queryKey: taskKeys.counts(userId, teamId),
    queryFn: ({ signal }) => taskApi.getTaskCounts(teamId!, signal),
    enabled: teamId !== null,
    staleTime: 15_000,
    refetchOnWindowFocus: autoRefresh,
    refetchOnReconnect: autoRefresh,
    refetchInterval: autoRefresh && !connected ? 30_000 : false,
  });
}

export function useTaskDetail(
  userId: number,
  teamId: number | null,
  taskId: number | null,
  autoRefresh = true,
) {
  const client = useQueryClient();
  const connected = useStreamConnected(userId);
  const query = useQuery({
    queryKey: taskKeys.detail(userId, teamId, taskId),
    queryFn: async ({ signal }) => {
      const startedAt = Date.now();
      const detail = await taskApi.getTaskDetail(teamId!, taskId!, signal);
      const snapshot = client.getQueryData<Record<string, { task: TaskDetail; receivedAt: number }>>(taskKeys.snapshots(userId))?.[String(taskId)];
      return snapshot && snapshot.receivedAt >= startedAt ? snapshot.task : detail;
    },
    enabled: teamId !== null && taskId !== null,
    staleTime: 10_000,
    refetchOnWindowFocus: autoRefresh,
    refetchOnReconnect: autoRefresh,
    refetchInterval: autoRefresh && !connected ? 20_000 : false,
  });

  useEffect(() => {
    const detail = query.data;
    if (!detail || query.isError) return;
    // 불러온 전체 목록과 상태 필터 목록에 상세의 최신 상태 반영
    for (const list of client.getQueryCache().findAll({ queryKey: taskKeys.list(userId, teamId) })) {
      const listData = list.state.data as TaskListData | undefined;
      if (!listData || list.state.dataUpdatedAt > query.dataUpdatedAt) continue;
      const cached = flattenTaskPages(listData).find((task) => task.taskId === detail.taskId);
      if (!cached || (cached.status === detail.status && cached.taskSummary === detail.taskSummary)) continue;
      client.setQueryData<TaskListData>(
        list.queryKey,
        (current) => mergeTaskPages(
          current,
          { ...cached, status: detail.status, taskSummary: detail.taskSummary },
          (list.queryKey[5] ?? null) as TaskStatus | null,
        ),
        { updatedAt: list.state.dataUpdatedAt },
      );
    }
  }, [client, userId, teamId, query.data, query.dataUpdatedAt, query.isError]);

  return query;
}

export function useTaskHistory(
  userId: number,
  teamId: number | null,
  taskId: number | null,
  autoRefresh = true,
) {
  const client = useQueryClient();
  const connected = useStreamConnected(userId);
  const historyKey = taskKeys.history(userId, teamId, taskId);
  const liveKey = taskKeys.live(userId, teamId, taskId);
  const history = useInfiniteQuery<
    TaskHistory,
    Error,
    InfiniteData<TaskHistory, string | null>,
    typeof historyKey,
    string | null
  >({
    queryKey: historyKey,
    queryFn: ({ signal, pageParam }) => taskApi.getTaskHistory(teamId!, taskId!, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) =>
      lastPage.hasNext && lastPage.nextBeforeSequence !== null
        ? lastPage.nextBeforeSequence
        : undefined,
    enabled: teamId !== null && taskId !== null,
    // 전체 새로고침에도 과거 페이지는 유지하고 새 기록은 별도 조회
    staleTime: "static",
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
  });
  const live = useQuery<TaskLiveHistory>({
    queryKey: liveKey,
    queryFn: async () => ({ events: [] }),
    enabled: false,
    initialData: { events: [] },
  });
  const updates = useQuery({
    queryKey: taskKeys.updates(userId, teamId, taskId),
    queryFn: async ({ signal }) => {
      const cachedHistory = client.getQueryData<InfiniteData<TaskHistory, string | null>>(historyKey);
      const cachedLive = client.getQueryData<TaskLiveHistory>(liveKey);
      const anchor = verifiedSequence(cachedHistory, cachedLive);
      const pages = await getTaskUpdates(teamId!, taskId!, anchor, signal);
      const events = pages.flatMap((page) => page.items);
      const sequence = latestSequence({ pages, pageParams: [] }, { events: [] });
      client.setQueryData<TaskLiveHistory>(liveKey, (current) => mergeLiveHistory(current, events, pages.at(-1), sequence === "0" ? anchor : sequence));
      return pages;
    },
    enabled: teamId !== null && taskId !== null && history.data !== undefined,
    staleTime: 10_000,
    refetchOnWindowFocus: autoRefresh,
    refetchOnReconnect: autoRefresh,
    refetchOnMount: autoRefresh ? "always" : false,
    refetchInterval: autoRefresh && !connected ? 20_000 : false,
  });
  const data = mergeHistoryData(history.data, live.data);
  const error = [history.error, updates.error].find(
    (candidate) => candidate instanceof ApiError && [401, 403, 404].includes(candidate.status),
  ) ?? history.error ?? updates.error;

  return {
    ...history,
    data,
    error,
    isError: error !== null,
    isFetching: history.isFetching || updates.isFetching,
    isRefetching: history.isRefetching || updates.isFetching,
    dataUpdatedAt: Math.max(history.dataUpdatedAt, updates.dataUpdatedAt, live.dataUpdatedAt),
    refetch: () => history.data ? updates.refetch() : history.refetch(),
  };
}
