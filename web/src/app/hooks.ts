import { useCollection, useSettings, useStore } from '../lib/store';
import type { Workspace } from '@terrain/shared';
import { useServices } from './services';

export function useActiveWorkspace(): Workspace | undefined {
  const ws = useCollection('workspaces'); const s = useSettings();
  return ws.find((w) => w.id === s.activeWorkspaceId) ?? ws[0];
}
export function useWorkspaceData() {
  const ws = useActiveWorkspace();
  const agents = useCollection('agents').filter((a) => a.workspaceId === ws?.id);
  const tasks = useCollection('tasks').filter((t) => t.workspaceId === ws?.id);
  const servers = useCollection('mcpServers').filter((m) => m.workspaceId === ws?.id);
  const approvals = useCollection('approvals').filter((a) => a.workspaceId === ws?.id);
  const activity = useCollection('activity').filter((a) => a.workspaceId === ws?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { ws, agents, tasks, servers, approvals, activity };
}
export { useServices, useStore };
