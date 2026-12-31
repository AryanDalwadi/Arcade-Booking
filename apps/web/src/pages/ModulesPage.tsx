import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AppModule, MenuAccess } from '@arcade/contracts';
import { api } from '../api';
import { BrandMark, PageTitle, ResourceMessage, panelClass } from '../components/ui';
import { menuGrants } from '../features/menuAccess';
import { writeSelectedModuleId } from '../features/moduleContext';

export function ModulesPage() {
  const navigate = useNavigate();
  const [modules, setModules] = useState<AppModule[]>([]);
  const [access, setAccess] = useState<MenuAccess[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    writeSelectedModuleId(null);
    void Promise.all([
      api<{ success: true; data: AppModule[] }>('/api/identity/modules/access'),
      api<{ success: true; data: MenuAccess[] }>('/api/identity/menus/access'),
    ])
      .then(([moduleBody, accessBody]) => {
        setModules(moduleBody.data);
        setAccess(accessBody.data);
        setStatus('ready');
      })
      .catch(() => setStatus('failed'));
  }, []);

  function openModule(module: AppModule) {
    writeSelectedModuleId(module.id);
    const granted = access
      .filter((menu) => menu.moduleId === module.id && menu.url !== '/admin/modules' && menuGrants(menu).canOpen)
      .sort((left, right) => left.priority - right.priority || left.label.localeCompare(right.label));
    const landing = granted.find((menu) => menu.url === module.url)?.url ?? granted[0]?.url ?? module.url;
    navigate(landing);
  }

  return (
    <>
      <div className="mb-8">
        <BrandMark label="ARCADE ADMIN" />
      </div>
      <PageTitle eyebrow="SELECT A MODULE" title="Modules" />
      {status === 'loading' && <ResourceMessage kind="loading">Loading modules…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">Modules could not be loaded.</ResourceMessage>}
      {status === 'ready' && modules.length === 0 && (
        <ResourceMessage kind="empty">No modules are assigned to your user group.</ResourceMessage>
      )}
      {status === 'ready' && modules.length > 0 && (
        <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
          {modules.map((module) => (
            <button
              key={module.id}
              type="button"
              className={`${panelClass} block w-full cursor-pointer text-left no-underline transition hover:border-mint`}
              onClick={() => openModule(module)}
            >
              <span className="text-2xl" aria-hidden>{module.icon}</span>
              <strong className="mt-3 block text-lg text-white">{module.label}</strong>
              <span className="mt-2 block text-sm text-muted">{module.description}</span>
              {module.isDefault && <span className="mt-3 block text-xs tracking-[0.12em] text-mint uppercase">Default</span>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
