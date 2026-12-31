import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { AppModule, GroupModules, UserGroup } from '@arcade/contracts';
import { api } from '../api';
import { FilterBar, FilterSelect } from '../components/FilterBar';
import { Modal } from '../components/Modal';
import { TableFooter } from '../components/TableFooter';
import {
  AppCheckbox,
  IconButton,
  PageTitle,
  actionGroupClass,
  ResourceMessage,
  cx,
  errorClass,
  fieldClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  tableClass,
  tableWrapClass,
  tdClass,
  textButtonClass,
  thClass,
  toolbarPrimaryButtonClass,
} from '../components/ui';
import { fetchUserGroups } from '../features/identitySlice';
import { useMenuAccess } from '../features/menuAccess';
import { useAppDispatch, useAppSelector } from '../store';

type AssignmentRow = {
  group: UserGroup;
  moduleIds: string[];
  defaultModuleId: string | null;
};

function assignedModules(row: AssignmentRow, moduleById: Map<string, AppModule>) {
  const modules = row.moduleIds
    .map((id) => moduleById.get(id))
    .filter((module): module is AppModule => Boolean(module));
  if (!row.defaultModuleId) return modules;
  return [
    ...modules.filter((module) => module.id === row.defaultModuleId),
    ...modules.filter((module) => module.id !== row.defaultModuleId),
  ];
}

function ModuleChip({ module, isDefault = false }: { module: AppModule; isDefault?: boolean }) {
  return (
    <span
      className={cx(
        'inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
        isDefault
          ? 'border-mint bg-mint/15 font-semibold text-mint shadow-[0_0_0_1px_rgba(34,211,238,0.18)]'
          : 'border-line-strong bg-void text-ink',
      )}
      title={isDefault ? `${module.label} (default)` : module.label}
    >
      <span aria-hidden>{module.icon}</span>
      <span className="truncate">{module.label}</span>
      {isDefault && (
        <span className="rounded-full bg-mint px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-mint-ink">
          Default
        </span>
      )}
    </span>
  );
}

export function ModuleAssignmentPage() {
  const dispatch = useAppDispatch();
  const { canAdd, canEdit } = useMenuAccess('/admin/module-assignment');
  const { groups, groupsStatus, groupsError } = useAppSelector((state) => state.identity);
  const [modules, setModules] = useState<AppModule[]>([]);
  const [rows, setRows] = useState<AssignmentRow[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [dense, setDense] = useState(false);
  const [pageSize, setPageSize] = useState(15);
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [groupId, setGroupId] = useState('');
  const [defaultModuleId, setDefaultModuleId] = useState('');
  const [selectedModules, setSelectedModules] = useState<string[]>([]);

  async function loadAssignments() {
    setStatus('loading');
    setError(null);
    try {
      const [moduleBody, groupList] = await Promise.all([
        api<{ success: true; data: AppModule[] }>('/api/identity/modules'),
        dispatch(fetchUserGroups()).unwrap(),
      ]);
      const staffGroups = groupList.filter((group) => group.name !== 'CUSTOMER');
      const assignments = await Promise.all(staffGroups.map(async (group) => {
        const assigned = await api<{ success: true; data: GroupModules }>(`/api/identity/user-groups/${group.id}/modules`);
        return {
          group,
          moduleIds: assigned.data.moduleIds,
          defaultModuleId: assigned.data.defaultModuleId,
        };
      }));
      setModules(moduleBody.data.filter((module) => module.active));
      setRows(assignments);
      setStatus('ready');
    } catch (caught) {
      setStatus('failed');
      setError(caught instanceof Error ? caught.message : 'Could not load module assignments');
    }
  }

  useEffect(() => {
    void loadAssignments();
  }, [dispatch]);

  const moduleById = useMemo(() => new Map(modules.map((module) => [module.id, module])), [modules]);
  const filtered = useMemo(
    () => rows.filter((row) => groupFilter === 'ALL' || row.group.id === groupFilter),
    [groupFilter, rows],
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const cellClass = dense ? `${tdClass} !py-2` : tdClass;
  const defaultChoices = modules.filter((module) => selectedModules.includes(module.id));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  function openCreate() {
    const firstGroup = groups.find((group) => group.name !== 'CUSTOMER') ?? groups[0];
    setSaveError(null);
    setGroupId(firstGroup?.id ?? '');
    const existing = rows.find((row) => row.group.id === firstGroup?.id);
    setSelectedModules(existing?.moduleIds ?? []);
    setDefaultModuleId(existing?.defaultModuleId ?? existing?.moduleIds[0] ?? '');
    setDialogOpen(true);
  }

  function openEdit(row: AssignmentRow) {
    setSaveError(null);
    setGroupId(row.group.id);
    setSelectedModules(row.moduleIds);
    setDefaultModuleId(row.defaultModuleId ?? row.moduleIds[0] ?? '');
    setDialogOpen(true);
  }

  function changeGroup(nextGroupId: string) {
    setGroupId(nextGroupId);
    const existing = rows.find((row) => row.group.id === nextGroupId);
    setSelectedModules(existing?.moduleIds ?? []);
    setDefaultModuleId(existing?.defaultModuleId ?? existing?.moduleIds[0] ?? '');
  }

  function toggleModule(moduleId: string, checked: boolean) {
    setSelectedModules((current) => {
      const next = checked ? [...current, moduleId] : current.filter((id) => id !== moduleId);
      if (!next.includes(defaultModuleId)) setDefaultModuleId(next[0] ?? '');
      return next;
    });
  }

  async function saveAssignment(event: FormEvent) {
    event.preventDefault();
    if (!groupId) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api(`/api/identity/user-groups/${groupId}/modules`, {
        method: 'PUT',
        body: JSON.stringify({
          moduleIds: selectedModules,
          defaultModuleId: defaultModuleId || null,
        }),
      });
      setDialogOpen(false);
      setSuccessMessage('Module assignment saved.');
      await loadAssignments();
    } catch (caught) {
      setSaveError(caught instanceof Error ? caught.message : 'Could not save assignment');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="ACCESS"
        title="Module Assignment"
        action={(canAdd || canEdit) ? (
          <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={openCreate}>
            + New
          </button>
        ) : undefined}
      />

      <FilterBar>
        <FilterSelect
          label="User Group"
          value={groupFilter}
          onChange={(value) => { setGroupFilter(value); setPage(1); }}
          options={[
            { value: 'ALL', label: 'All' },
            ...groups.filter((group) => group.name !== 'CUSTOMER').map((group) => ({ value: group.id, label: group.name })),
          ]}
        />
      </FilterBar>

      {successMessage && (
        <ResourceMessage kind="success">
          {successMessage}
          <button type="button" className={`${textButtonClass} ml-2`} onClick={() => setSuccessMessage(null)}>Dismiss</button>
        </ResourceMessage>
      )}
      {(status === 'failed' || groupsStatus === 'failed') && (
        <ResourceMessage kind="error">
          {error || groupsError}{' '}
          <button type="button" className={textButtonClass} onClick={() => void loadAssignments()}>Retry</button>
        </ResourceMessage>
      )}
      {status === 'loading' && <ResourceMessage kind="loading">Loading module assignments…</ResourceMessage>}

      {status === 'ready' && (
        <section className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                {canEdit && <th className={thClass}>Actions</th>}
                <th className={thClass}>Sr. No.</th>
                <th className={thClass}>User Group</th>
                <th className={thClass}>Default Module</th>
                <th className={thClass}>Assigned Modules</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr>
                  <td className={tdClass} colSpan={canEdit ? 5 : 4}>No assignments found.</td>
                </tr>
              )}
              {pageRows.map((row, index) => {
                const defaultModule = row.defaultModuleId ? moduleById.get(row.defaultModuleId) : undefined;
                const modulesForRow = assignedModules(row, moduleById);
                return (
                <tr key={row.group.id} className="hover:bg-white/2">
                  {canEdit && (
                    <td className={cellClass}>
                      <IconButton label="Edit" icon="edit" onClick={() => openEdit(row)} />
                    </td>
                  )}
                  <td className={cellClass}>{(currentPage - 1) * pageSize + index + 1}</td>
                  <td className={cellClass}>{row.group.name}</td>
                  <td className={cellClass}>
                    {defaultModule ? <ModuleChip module={defaultModule} isDefault /> : '—'}
                  </td>
                  <td className={cellClass}>
                    {modulesForRow.length === 0 ? '—' : (
                      <div className="flex max-w-4xl flex-wrap gap-1.5">
                        {modulesForRow.map((module) => (
                          <ModuleChip
                            key={module.id}
                            module={module}
                            isDefault={module.id === row.defaultModuleId}
                          />
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
          <TableFooter
            dense={dense}
            onDenseChange={setDense}
            pageSize={pageSize}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            totalRecords={filtered.length}
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </section>
      )}

      <Modal
        open={dialogOpen}
        wide
        title="Module Assignment"
        onClose={() => setDialogOpen(false)}
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} onClick={() => setDialogOpen(false)}>Cancel</button>
            <button type="submit" form="module-assignment-form" className={primaryButtonClass('w-auto min-w-[88px]')} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      >
        <form id="module-assignment-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveAssignment(event)}>
          <label className={fieldClass}>
            User Group *
            <select className={inputClass} value={groupId} onChange={(event) => changeGroup(event.target.value)} required>
              <option value="">Select a user group</option>
              {groups.filter((group) => group.name !== 'CUSTOMER').map((group) => (
                <option key={group.id} value={group.id}>{group.name}</option>
              ))}
            </select>
          </label>
          <label className={fieldClass}>
            Default Module
            <select
              className={inputClass}
              value={defaultModuleId}
              onChange={(event) => setDefaultModuleId(event.target.value)}
              disabled={defaultChoices.length === 0}
            >
              <option value="">Select a default module</option>
              {defaultChoices.map((module) => (
                <option key={module.id} value={module.id}>{module.label}</option>
              ))}
            </select>
          </label>
          <div className="grid gap-2 sm:col-span-2">
            <p className="m-0 text-sm text-muted">Assign modules</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {modules.map((module) => {
                const selected = selectedModules.includes(module.id);
                const isDefault = selected && module.id === defaultModuleId;
                return (
                  <div
                    key={module.id}
                    className={cx(
                      'flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition',
                      selected
                        ? 'border-mint bg-mint/10 shadow-[0_0_0_1px_rgba(34,211,238,0.16)]'
                        : 'border-line bg-void hover:border-line-strong',
                    )}
                  >
                    <AppCheckbox
                      checked={selected}
                      onChange={(checked) => toggleModule(module.id, checked)}
                      aria-label={module.label}
                    />
                    <button
                      type="button"
                      className="min-w-0 flex-1 border-0 bg-transparent p-0 text-left"
                      onClick={() => toggleModule(module.id, !selected)}
                    >
                      <span className="flex items-center gap-2 text-sm text-white">
                        <span aria-hidden>{module.icon}</span>
                        <span className="truncate">{module.label}</span>
                      </span>
                      {isDefault && (
                        <span className="mt-1 inline-flex rounded-full bg-mint px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-mint-ink">
                          Default
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
          {saveError && <div className={`${errorClass} sm:col-span-2`} role="alert">{saveError}</div>}
        </form>
      </Modal>
    </>
  );
}
