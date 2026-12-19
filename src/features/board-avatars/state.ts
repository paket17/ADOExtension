import { fetchWorkItemAssignees } from '../../tfs/api';
import type { TfsIdentity, WorkItemModel } from '../../tfs/types';
import { assigneeFromModel, avatarUrl } from './identity';

const BATCH_LIMIT = 200;

export interface AssigneeStore {
  currentAssignee: (task: WorkItemModel) => TfsIdentity | null;
  needsAvatarSync: (task: WorkItemModel) => boolean;
  watchTaskChanges: (task: WorkItemModel, onChanged: () => void) => void;
  syncWithServer: (
    ids: readonly number[],
    knownTasks: Map<number, WorkItemModel>,
    onSynced: () => void,
  ) => Promise<void>;
}

function splitIntoChunks<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function createAssigneeStore(): AssigneeStore {
  const serverOverrides = new Map<number, TfsIdentity | null>();
  const inFlightIds = new Set<number>();
  const unresolvableAvatarIds = new Set<number>();
  const observedTasks = new WeakSet<WorkItemModel>();

  const currentAssignee = (task: WorkItemModel): TfsIdentity | null => {
    const id = task.id();
    return serverOverrides.has(id)
      ? (serverOverrides.get(id) ?? null)
      : assigneeFromModel(task);
  };

  const needsAvatarSync = (task: WorkItemModel): boolean => {
    const assignee = currentAssignee(task);
    return Boolean(assignee && !avatarUrl(assignee) && !unresolvableAvatarIds.has(task.id()));
  };

  const watchTaskChanges = (task: WorkItemModel, onChanged: () => void): void => {
    if (observedTasks.has(task) || typeof task._raiseItemChanged !== 'function') return;
    observedTasks.add(task);

    const originalRaise = task._raiseItemChanged;
    task._raiseItemChanged = function (...args: unknown[]) {
      const result = originalRaise.apply(this, args);
      const id = this.id();
      serverOverrides.delete(id);
      unresolvableAvatarIds.delete(id);
      onChanged();
      return result;
    };
  };

  const reconcileBatch = (
    chunk: readonly number[],
    fetched: Map<number, TfsIdentity | null>,
    modelSnapshots: Map<number, TfsIdentity | null>,
  ): void => {
    for (const id of chunk) {
      if (!fetched.has(id)) {
        unresolvableAvatarIds.add(id);
        continue;
      }

      const remote = fetched.get(id) ?? null;
      if (remote && !avatarUrl(remote)) {
        unresolvableAvatarIds.add(id);
      } else {
        unresolvableAvatarIds.delete(id);
      }

      const local = modelSnapshots.get(id) ?? null;
      const sameUser = (remote?.uniqueName ?? null) === (local?.uniqueName ?? null);
      const localHasAvatar = !local || Boolean(avatarUrl(local));

      if (sameUser && localHasAvatar) {
        serverOverrides.delete(id);
      } else {
        serverOverrides.set(id, remote);
      }
    }
  };

  const syncWithServer = async (
    ids: readonly number[],
    knownTasks: Map<number, WorkItemModel>,
    onSynced: () => void,
  ): Promise<void> => {
    const targetIds = [...new Set(ids)].filter((id) => !inFlightIds.has(id));
    if (!targetIds.length) return;

    targetIds.forEach((id) => inFlightIds.add(id));

    try {
      const modelSnapshots = new Map<number, TfsIdentity | null>();
      for (const [id, task] of knownTasks) {
        modelSnapshots.set(id, assigneeFromModel(task));
      }

      for (const chunk of splitIntoChunks(targetIds, BATCH_LIMIT)) {
        const fetched = await fetchWorkItemAssignees(chunk);
        reconcileBatch(chunk, fetched, modelSnapshots);
      }

      onSynced();
    } catch (err) {
      console.warn('[ado-board-avatars]', err);
    } finally {
      targetIds.forEach((id) => inFlightIds.delete(id));
    }
  };

  return { currentAssignee, needsAvatarSync, watchTaskChanges, syncWithServer };
}
