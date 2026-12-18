import { ClipboardList, Compass, FileText, LogOut, Search } from 'lucide-react';

export type WorkspaceView = 'search' | 'history' | 'resume';

export function Wordmark() {
  return <span className="jp-brand"><span className="jp-brand-icon"><Compass size={23} aria-hidden="true" /></span>Job Pilot<span className="brand-period">.</span></span>;
}

export default function WorkspaceNav({ view, onChange, onSignOut, publicDemo = false }: {
  view: WorkspaceView;
  onChange: (view: WorkspaceView) => void;
  onSignOut: () => void;
  publicDemo?: boolean;
}) {
  const items = [
    { key: 'search', label: 'Discover', Icon: Search },
    { key: 'history', label: 'Applications', Icon: ClipboardList },
    { key: 'resume', label: 'Resume', Icon: FileText },
  ] as const;

  return (
    <aside className="workspace-sidebar">
      <div className="sidebar-brand"><Wordmark /></div>
      <nav className="workspace-nav" aria-label="Workspace">
        {items.map(({ key, label, Icon }) => (
          <button key={key} type="button" className="workspace-nav-button" aria-current={view === key ? 'page' : undefined}
            onClick={() => onChange(key)}><Icon size={19} aria-hidden="true" /><span>{label}</span></button>
        ))}
      </nav>
      <button type="button" className="workspace-nav-button signout" onClick={onSignOut}>
        <LogOut size={18} aria-hidden="true" /><span>{publicDemo ? 'Exit demo' : 'Sign out'}</span>
      </button>
    </aside>
  );
}
