import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { AppModule } from '@arcade/contracts';
import { api } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FilterBar, FilterTextInput } from '../components/FilterBar';
import { Modal } from '../components/Modal';
import { TableFooter } from '../components/TableFooter';
import {
  ActiveStatusCell,
  CheckboxField,
  IconButton,
  PageTitle,
  actionGroupClass,
  ResourceMessage,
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
import { useMenuAccess } from '../features/menuAccess';

type DialogMode = 'closed' | 'create' | 'edit';

const emptyForm = {
  label: '',
  code: '',
  icon: '',
  description: '',
  url: '',
  priority: 0,
  active: true,
};

export function ModuleMasterPage() {
  const { canAdd, canEdit, canDelete } = useMenuAccess('/admin/module-master');
  const [modules, setModules] = useState<AppModule[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dense, setDense] = useState(false);
  const [pageSize, setPageSize] = useState(15);
  const [page, setPage] = useState(1);
  const [dialogMode, setDialogMode] = useState<DialogMode>('closed');
  const [selected, setSelected] = useState<AppModule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AppModule | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);

  async function loadModules() {
    setStatus('loading');
    setError(null);
    try {
      const body = await api<{ success: true; data: AppModule[] }>('/api/identity/modules');
      setModules(body.data);
      setStatus('ready');
    } catch (caught) {
      setStatus('failed');
      setError(caught instanceof Error ? caught.message : 'Could not load modules');
    }
  }

  useEffect(() => {
    void loadModules();
  }, []);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return modules.filter((module) => !term || `${module.label} ${module.code} ${module.description}`.toLowerCase().includes(term));
  }, [modules, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const showActions = canEdit || canDelete;
  const cellClass = dense ? `${tdClass} !py-2` : tdClass;

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  function patchForm(patch: Partial<typeof emptyForm>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  function openCreate() {
    setSelected(null);
    setSaveError(null);
    setForm(emptyForm);
    setDialogMode('create');
  }

  function openEdit(module: AppModule) {
    setSelected(module);
    setSaveError(null);
    setForm({
      label: module.label,
      code: module.code,
      icon: module.icon,
      description: module.description,
      url: module.url,
      priority: module.priority,
      active: module.active,
    });
    setDialogMode('edit');
  }

  function closeDialog() {
    setDialogMode('closed');
    setSelected(null);
  }

  async function saveModule(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setSaveError(null);
    const payload = {
      label: form.label.trim(),
      code: form.code.trim() || undefined,
      icon: form.icon.trim(),
      description: form.description.trim(),
      url: form.url.trim(),
      priority: form.priority,
      active: form.active,
    };
    try {
      if (dialogMode === 'create') {
        await api('/api/identity/modules', { method: 'POST', body: JSON.stringify(payload) });
        setSuccessMessage('Module created successfully.');
      } else if (selected) {
        await api(`/api/identity/modules/${selected.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setSuccessMessage('Module updated successfully.');
      }
      closeDialog();
      await loadModules();
    } catch (caught) {
      setSaveError(caught instanceof Error ? caught.message : 'Could not save module');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await api(`/api/identity/modules/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setSuccessMessage('Module deleted successfully.');
      await loadModules();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete module');
      setDeleteTarget(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="ACCESS"
        title="Module Master"
        action={canAdd ? (
          <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={openCreate}>
            + New
          </button>
        ) : undefined}
      />

      <FilterBar>
        <FilterTextInput
          label="Module"
          value={search}
          onChange={(value) => { setSearch(value); setPage(1); }}
          placeholder="Filter module name…"
        />
      </FilterBar>

      {successMessage && (
        <ResourceMessage kind="success">
          {successMessage}
          <button type="button" className={`${textButtonClass} ml-2`} onClick={() => setSuccessMessage(null)}>Dismiss</button>
        </ResourceMessage>
      )}
      {status === 'failed' && (
        <ResourceMessage kind="error">
          {error}{' '}
          <button type="button" className={textButtonClass} onClick={() => void loadModules()}>Retry</button>
        </ResourceMessage>
      )}
      {error && status === 'ready' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {status === 'loading' && <ResourceMessage kind="loading">Loading modules…</ResourceMessage>}

      {status === 'ready' && (
        <section className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                {showActions && <th className={thClass}>Actions</th>}
                <th className={thClass}>Sr. No.</th>
                <th className={thClass}>Icon</th>
                <th className={thClass}>Module Name</th>
                <th className={thClass}>Description</th>
                <th className={thClass}>Url</th>
                <th className={thClass}>Priority</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 && (
                <tr>
                  <td className={tdClass} colSpan={showActions ? 8 : 7}>No modules found.</td>
                </tr>
              )}
              {pageRows.map((module, index) => (
                <tr key={module.id} className="hover:bg-white/2">
                  {showActions && (
                    <td className={cellClass}>
                      <div className={actionGroupClass}>
                        {canEdit && <IconButton label="Edit" icon="edit" onClick={() => openEdit(module)} />}
                        {canDelete && <IconButton label="Delete" icon="delete" tone="danger" onClick={() => setDeleteTarget(module)} />}
                      </div>
                    </td>
                  )}
                  <td className={cellClass}>{(currentPage - 1) * pageSize + index + 1}</td>
                  <td className={cellClass}>{module.icon}</td>
                  <td className={cellClass}>{module.label}</td>
                  <td className={cellClass}>{module.description}</td>
                  <td className={cellClass}>{module.url}</td>
                  <td className={cellClass}>{module.priority}</td>
                  <td className={cellClass}><ActiveStatusCell active={module.active} /></td>
                </tr>
              ))}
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
        open={dialogMode !== 'closed'}
        title={dialogMode === 'create' ? 'Module Form' : 'Update Module'}
        onClose={closeDialog}
        footer={(
          <>
            <button type="button" className={secondaryButtonClass()} onClick={closeDialog}>Cancel</button>
            <button type="submit" form="module-form" className={primaryButtonClass('w-auto min-w-[88px]')} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
      >
        <form id="module-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveModule(event)}>
          <label className={fieldClass}>
            Module Name *
            <input className={inputClass} value={form.label} onChange={(event) => patchForm({ label: event.target.value })} required maxLength={100} autoFocus />
          </label>
          <label className={fieldClass}>
            Icon *
            <input className={inputClass} value={form.icon} onChange={(event) => patchForm({ icon: event.target.value })} required maxLength={64} placeholder="▦" />
          </label>
          <label className={`${fieldClass} sm:col-span-2`}>
            Description
            <textarea className={inputClass} value={form.description} onChange={(event) => patchForm({ description: event.target.value })} maxLength={500} rows={2} />
          </label>
          <label className={fieldClass}>
            Code
            <input className={inputClass} value={form.code} onChange={(event) => patchForm({ code: event.target.value })} maxLength={64} placeholder="auto from module name" />
          </label>
          <label className={fieldClass}>
            Landing Url *
            <input className={inputClass} value={form.url} onChange={(event) => patchForm({ url: event.target.value })} required maxLength={255} placeholder="/admin/example" />
          </label>
          <label className={fieldClass}>
            Priority
            <input
              className={inputClass}
              type="number"
              min={0}
              max={9999}
              value={form.priority}
              onChange={(event) => patchForm({ priority: Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : 0 })}
            />
          </label>
          <div className="flex items-end pb-1">
            <CheckboxField label="Active" checked={form.active} onChange={(active) => patchForm({ active })} />
          </div>
          {saveError && <div className={`${errorClass} sm:col-span-2`} role="alert">{saveError}</div>}
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete module?"
        message="Menus must be moved or deleted before this module can be removed."
        confirmLabel="Confirm"
        loading={saving}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
