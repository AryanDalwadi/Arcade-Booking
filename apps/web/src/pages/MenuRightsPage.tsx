import { useEffect, useMemo, useState } from 'react';
import type { GroupModules, Menu, UserGroup } from '@arcade/contracts';
import { api } from '../api';
import { FilterBar, FilterSelect } from '../components/FilterBar';
import {
  AppCheckbox,
  PageTitle,
  ResourceMessage,
  errorClass,
  primaryButtonClass,
  secondaryButtonClass,
  textButtonClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import { buildMenuTree, descendantIds, type MenuNode } from '../features/menuTree';
import { fetchMenus } from '../features/menusSlice';
import { useAppDispatch, useAppSelector } from '../store';

type Flags = {
  canAll: boolean;
  canAdd: boolean;
  canDelete: boolean;
  canEdit: boolean;
  canDetails: boolean;
};

const emptyFlags = (): Flags => ({
  canAll: false,
  canAdd: false,
  canDelete: false,
  canEdit: false,
  canDetails: false,
});

const fullFlags = (): Flags => ({
  canAll: true,
  canAdd: true,
  canDelete: true,
  canEdit: true,
  canDetails: true,
});

const actionColumns = [
  ['canAll', 'All'],
  ['canAdd', 'Add'],
  ['canDelete', 'Delete'],
  ['canEdit', 'Edit'],
  ['canDetails', 'Details'],
] as const;

export function MenuRightsPage() {
  const dispatch = useAppDispatch();
  const { menusStatus, menusError } = useAppSelector((state) => state.menus);
  const [groupId, setGroupId] = useState('');
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [loadedGroupId, setLoadedGroupId] = useState<string | null>(null);
  const [visibleMenus, setVisibleMenus] = useState<Menu[]>([]);
  const [draft, setDraft] = useState<Record<string, Flags>>({});
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [loadStatus, setLoadStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [emptyReason, setEmptyReason] = useState<string | null>(null);

  const tree = useMemo(() => buildMenuTree(visibleMenus), [visibleMenus]);
  const staffGroups = groups.filter((group) => group.name !== 'CUSTOMER');

  useEffect(() => {
    void api<{ success: true; data: UserGroup[] }>('/api/identity/user-groups')
      .then((body) => setGroups(body.data))
      .catch(() => setGroups([]));
  }, []);

  async function load() {
    if (!groupId) return;
    setSuccessMessage(null);
    setLoadStatus('loading');
    setLoadError(null);
    setEmptyReason(null);
    try {
      const groupList = await api<{ success: true; data: UserGroup[] }>('/api/identity/user-groups');
      setGroups(groupList.data);
      const [menuList, matrix, assigned] = await Promise.all([
        dispatch(fetchMenus()).unwrap(),
        api<{ success: true; data: { rights: Array<{ menuId: string } & Flags> } }>(`/api/identity/group-menu-rights?groupId=${groupId}`).then((body) => body.data),
        api<{ success: true; data: GroupModules }>(`/api/identity/user-groups/${groupId}/modules`).then((body) => body.data),
      ]);
      const allowedModules = new Set(assigned.moduleIds);
      const nextMenus = menuList.filter((menu) => !menu.moduleId || allowedModules.has(menu.moduleId));
      const next: Record<string, Flags> = {};
      for (const menu of nextMenus) {
        const saved = matrix.rights.find((right) => right.menuId === menu.id);
        next[menu.id] = saved
          ? {
            canAll: saved.canAll,
            canAdd: saved.canAdd,
            canDelete: saved.canDelete,
            canEdit: saved.canEdit,
            canDetails: saved.canDetails,
          }
          : emptyFlags();
      }
      setVisibleMenus(nextMenus);
      setDraft(next);
      setLoadedGroupId(groupId);
      setOpenIds(nextMenus.map((menu) => menu.id));
      setLoadStatus('idle');
      if (assigned.moduleIds.length === 0) {
        setEmptyReason('Assign modules to this group before granting menus.');
      } else if (nextMenus.length === 0) {
        setEmptyReason('No menus belong to the modules assigned to this group.');
      }
    } catch (caught) {
      setLoadStatus('failed');
      setLoadError(caught instanceof Error ? caught.message : 'Could not load menu rights');
    }
  }

  function branchIds(id: string) {
    return [id, ...descendantIds(id, visibleMenus)];
  }

  function fullyGranted(id: string) {
    return branchIds(id).every((itemId) => {
      const flags = draft[itemId];
      return Boolean(flags?.canAdd && flags.canDelete && flags.canEdit && flags.canDetails);
    });
  }

  function setBranch(id: string, checked: boolean) {
    setDraft((current) => {
      const next = { ...current };
      const flags = checked ? fullFlags() : emptyFlags();
      for (const itemId of branchIds(id)) next[itemId] = flags;
      return next;
    });
  }

  function setAction(id: string, key: typeof actionColumns[number][0], checked: boolean) {
    setDraft((current) => {
      if (key === 'canAll') {
        return { ...current, [id]: checked ? fullFlags() : emptyFlags() };
      }
      const flags = { ...(current[id] ?? emptyFlags()), [key]: checked };
      const canAll = flags.canAdd && flags.canDelete && flags.canEdit && flags.canDetails;
      return { ...current, [id]: { ...flags, canAll } };
    });
  }

  async function save() {
    if (!loadedGroupId) return;
    setSaveStatus('loading');
    setSaveError(null);
    try {
      await api('/api/identity/group-menu-rights', {
        method: 'PUT',
        body: JSON.stringify({
          groupId: loadedGroupId,
          rights: visibleMenus.map((menu) => ({ menuId: menu.id, ...(draft[menu.id] ?? emptyFlags()) })),
        }),
      });
      setSaveStatus('idle');
      setSuccessMessage('Menu rights saved for the selected group.');
    } catch (caught) {
      setSaveStatus('failed');
      setSaveError(caught instanceof Error ? caught.message : 'Could not save menu rights');
    }
  }

  const loadedGroupName = staffGroups.find((group) => group.id === loadedGroupId)?.name
    ?? groups.find((group) => group.id === loadedGroupId)?.name
    ?? 'the selected group';

  return (
    <>
      <PageTitle
        eyebrow="ACCESS"
        title="Menu Rights"
        action={loadedGroupId ? (
          <button
            type="button"
            className={toolbarPrimaryButtonClass('px-5')}
            onClick={() => void save()}
            disabled={saveStatus === 'loading' || loadedGroupId !== groupId}
          >
            {saveStatus === 'loading' ? 'Saving…' : 'Save rights'}
          </button>
        ) : undefined}
      />

      <FilterBar>
        <FilterSelect
          label="User Group"
          value={groupId}
          onChange={setGroupId}
          options={[{ value: '', label: 'Select a group' }, ...staffGroups.map((group) => ({ value: group.id, label: group.name }))]}
        />
        <button
          type="button"
          className={primaryButtonClass()}
          onClick={() => void load()}
          disabled={!groupId || menusStatus === 'loading' || loadStatus === 'loading'}
        >
          {menusStatus === 'loading' || loadStatus === 'loading' ? 'Loading…' : 'Get Data'}
        </button>
      </FilterBar>

      {successMessage && (
        <ResourceMessage kind="success">
          {successMessage}
          <button type="button" className={`${textButtonClass} ml-2`} onClick={() => setSuccessMessage(null)}>Dismiss</button>
        </ResourceMessage>
      )}
      {(menusStatus === 'failed' || loadStatus === 'failed') && (
        <ResourceMessage kind="error">
          {menusError || loadError}{' '}
          <button type="button" className={textButtonClass} onClick={() => void load()}>Retry</button>
        </ResourceMessage>
      )}
      {saveError && <div className={errorClass} role="alert">{saveError}</div>}

      {loadedGroupId && (
        <section className="overflow-hidden rounded-lg border border-line bg-panel">
          <div className="flex items-center gap-3 border-b border-line px-4 py-3 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">
            <span className="w-5" />
            <span className="flex-1">Menu</span>
            <span className="grid w-[280px] grid-cols-5 text-center max-sm:w-[220px]">
              {actionColumns.map(([, label]) => <span key={label}>{label}</span>)}
            </span>
          </div>
          {emptyReason && <ResourceMessage kind="empty">{emptyReason}</ResourceMessage>}
          {!emptyReason && tree.length === 0 && <ResourceMessage kind="empty">No menus have been created.</ResourceMessage>}
          {tree.map((node) => (
            <RightsNode
              key={node.id}
              node={node}
              depth={0}
              draft={draft}
              openIds={openIds}
              fullyGranted={fullyGranted}
              onToggleOpen={(id) => setOpenIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
              onBranch={setBranch}
              onAction={setAction}
            />
          ))}
        </section>
      )}
      {loadedGroupId && loadedGroupId !== groupId && (
        <p className="mt-3 text-xs text-muted">Get Data again before saving. The open matrix is still for {loadedGroupName}.</p>
      )}
      {!loadedGroupId && loadStatus !== 'loading' && (
        <ResourceMessage kind="empty">Choose a user group and click Get Data to edit its menu rights.</ResourceMessage>
      )}
    </>
  );
}

function RightsNode({
  node,
  depth,
  draft,
  openIds,
  fullyGranted,
  onToggleOpen,
  onBranch,
  onAction,
}: {
  node: MenuNode<Menu>;
  depth: number;
  draft: Record<string, Flags>;
  openIds: string[];
  fullyGranted: (id: string) => boolean;
  onToggleOpen: (id: string) => void;
  onBranch: (id: string, checked: boolean) => void;
  onAction: (id: string, key: typeof actionColumns[number][0], checked: boolean) => void;
}) {
  const flags = draft[node.id] ?? emptyFlags();
  const open = openIds.includes(node.id);
  const hasChildren = node.children.length > 0;
  return (
    <div>
      <div className="flex items-center gap-3 border-b border-line px-4 py-3" style={{ paddingLeft: 16 + depth * 20 }}>
        <AppCheckbox
          checked={fullyGranted(node.id)}
          onChange={(checked) => onBranch(node.id, checked)}
          aria-label={`${node.label} rights`}
        />
        {hasChildren ? (
          <button type="button" className={secondaryButtonClass('px-2 py-1 text-xs')} onClick={() => onToggleOpen(node.id)} aria-expanded={open}>
            {open ? '▾' : '▸'}
          </button>
        ) : <span className="w-8" />}
        <span className="min-w-0 flex-1 text-sm text-white">{node.label}</span>
        <span className="grid w-[280px] grid-cols-5 justify-items-center max-sm:w-[220px]">
          {actionColumns.map(([key, label]) => (
            <AppCheckbox
              key={key}
              checked={flags[key]}
              onChange={(checked) => onAction(node.id, key, checked)}
              aria-label={`${node.label} ${label}`}
            />
          ))}
        </span>
      </div>
      {hasChildren && open && node.children.map((child) => (
        <RightsNode
          key={child.id}
          node={child}
          depth={depth + 1}
          draft={draft}
          openIds={openIds}
          fullyGranted={fullyGranted}
          onToggleOpen={onToggleOpen}
          onBranch={onBranch}
          onAction={onAction}
        />
      ))}
    </div>
  );
}
