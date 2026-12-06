import { useMemo } from 'react';
import type { Workspace } from '@terrain/shared';
import { useSettings, useStore, useWorkspaces } from '../data/hooks';
import type { Doc } from '../data/store';
import { DEFAULT_SETTINGS } from '../data/hooks';

/** The active workspace; falls back to the first one so pages always have something real to show. */
export function useActiveWorkspace(): { ws: (Workspace & Doc) | undefined; all: (Workspace & Doc)[]; select: (id: string) => void } {
  const all = useWorkspaces();
  const settings = useSettings();
  const store = useStore();
  const ws = useMemo(() => all.find((w) => w.id === settings.activeWorkspaceId) ?? all[0], [all, settings.activeWorkspaceId]);
  return {
    ws, all,
    select: (id) => store.put('settings', { ...(store.get('settings', 'settings') ?? DEFAULT_SETTINGS), id: 'settings', activeWorkspaceId: id }),
  };
}
