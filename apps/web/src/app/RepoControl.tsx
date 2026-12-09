import { downloadRepo, getRepo, importZip, removeRepo, type RepoRecord } from '../agent/repo';
import { usePlain, useStore } from '../data/hooks';
import { Badge, Button, useToast } from '../ui';

/** Upload, download or remove the workspace's repository zip. */
export function RepoControl({ wsId, compact }: { wsId: string; compact?: boolean }) {
  const store = useStore(); const toast = useToast();
  const repo = usePlain<RepoRecord | null>('handles', (s) => getRepo(s, wsId).then((r) => r ?? null), null);
  const upload = async (file: File) => {
    try {
      const { count, skipped } = await importZip(store, wsId, file);
      toast(`Loaded ${count} files${skipped ? ` (skipped ${skipped}: dependencies, git data or very large files)` : ''}`, 'ok');
    } catch (e) { toast((e as Error).message || 'Couldn’t read that zip.', 'bad'); }
  };
  const picker = (label: string, ghost = false) => (
    <label className={`btn sm ${ghost ? 'ghost' : ''}`} style={{ cursor: 'pointer' }}>{label}
      <input type="file" accept=".zip,application/zip" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
    </label>
  );
  const download = () => void downloadRepo(store, wsId).catch((e) => toast((e as Error).message, 'bad'));
  if (!repo) return picker(compact ? 'Upload repo' : 'Upload zip…', compact);
  const count = Object.keys(repo.files).length;
  if (compact) return <Button size="sm" variant="ghost" title={`${repo.name}: ${count} files. Click to download as a zip.`} onClick={download}>{repo.name} ↓</Button>;
  return (
    <div className="row wrap">
      <Badge tone="ok">{repo.name} · {count} files</Badge><span className="grow" />
      <Button size="sm" onClick={download}>Download</Button>{picker('Replace')}
      <Button size="sm" variant="danger" onClick={() => void removeRepo(store, wsId)}>Remove</Button>
    </div>
  );
}
