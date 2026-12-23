import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AppModule } from '@arcade/contracts';
import { api } from '../api';
import { BrandMark, PageTitle, ResourceMessage, panelClass } from '../components/ui';

export function ModulesPage() {
  const [modules, setModules] = useState<AppModule[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    void api<{ success: true; data: AppModule[] }>('/api/identity/modules/access')
      .then((body) => {
        setModules(body.data);
        setStatus('ready');
      })
      .catch(() => setStatus('failed'));
  }, []);

  return (
    <>
      <div className="mb-8">
        <BrandMark label="ARCADE ADMIN" />
      </div>
      <PageTitle eyebrow="ARCADE ADMIN" title="Modules" />
      {status === 'loading' && <ResourceMessage kind="loading">Loading modules…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">Modules could not be loaded.</ResourceMessage>}
      {status === 'ready' && modules.length === 0 && (
        <ResourceMessage kind="empty">No modules are assigned to your user group.</ResourceMessage>
      )}
      {status === 'ready' && modules.length > 0 && (
        <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
          {modules.map((module) => (
            <Link
              key={module.id}
              to={module.url}
              className={`${panelClass} block no-underline transition hover:border-mint`}
            >
              <span className="text-2xl" aria-hidden>{module.icon}</span>
              <strong className="mt-3 block text-lg text-white">{module.label}</strong>
              <span className="mt-2 block text-sm text-muted">{module.description}</span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
