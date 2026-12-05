export const taskKeys = {
  all: (userId) => ["workspace", userId, "tasks"],
  team: (userId, teamId) => [...taskKeys.all(userId), teamId],
  // 상태 필터가 없으면 전체 목록 키. 필터 목록 키는 전체 목록 키로 시작
  /** @type {(userId: any, teamId: any, status?: string | null) => any[]} */
  list: (userId, teamId, status = null) => status
    ? [...taskKeys.team(userId, teamId), "list", status]
    : [...taskKeys.team(userId, teamId), "list"],
  counts: (userId, teamId) => [...taskKeys.team(userId, teamId), "counts"],
  changes: (userId, teamId) => [...taskKeys.team(userId, teamId), "changes"],
  detail: (userId, teamId, taskId) => [...taskKeys.team(userId, teamId), "detail", taskId],
  history: (userId, teamId, taskId) => [...taskKeys.team(userId, teamId), "history", taskId],
  updates: (userId, teamId, taskId) => [...taskKeys.history(userId, teamId, taskId), "updates"],
  live: (userId, teamId, taskId) => [...taskKeys.history(userId, teamId, taskId), "live"],
  stream: (userId) => ["workspace", userId, "task-stream"],
  snapshots: (userId) => ["workspace", userId, "task-snapshots"],
};
