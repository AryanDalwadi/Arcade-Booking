import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FilterBar, FilterSelect, FilterTextInput } from '../components/FilterBar';
import { Modal } from '../components/Modal';
import { TableFooter } from '../components/TableFooter';
import {
  IconButton,
  PageTitle,
  ResourceMessage,
  actionGroupClass,
  CheckboxField,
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
import { fileToPhoto } from '../features/staffPhoto';
import { excelBlob } from '../analyticsExcel';

type StaffProfile = {
  id: string;
  userId: string;
  employeeCode: string;
  displayName: string;
  email: string;
  phone: string | null;
  photoUrl: string | null;
  designation: string;
  department: string;
  joiningDate: string;
  status: string;
  venues: Array<{ venue_id: string; is_primary: boolean }>;
};

type Venue = { id: string; name: string };
type Template = { id: string; venue_id: string; name: string; start_time: string; end_time: string };
type Colleague = { id: string; employee_code: string; display_name: string };
type DefaultShift = { id: string; staff_id: string; venue_id: string; start_time: string; end_time: string; employee_code: string; display_name: string };

async function loadManagerProfiles(): Promise<{ manager: boolean; profiles: StaffProfile[] }> {
  try {
    const body = await api<{ success: true; data: StaffProfile[] }>('/api/staff/profiles');
    return { manager: true, profiles: body.data };
  } catch (err) {
    if (err instanceof Error && err.message.includes('Manager access is required')) {
      return { manager: false, profiles: [] };
    }
    throw err;
  }
}

const designations = ['Admin', 'Venue Manager', 'Front Desk', 'Party Coordinator', 'Game Floor', 'Maintenance'];

export function StaffPages({ view }: { view: 'dashboard' | 'directory' | 'profile' | 'assignments' | 'shifts' | 'leave' | 'attendance' | 'tasks' | 'me' }) {
  if (view === 'dashboard') return <StaffDashboard />;
  if (view === 'directory') return <StaffDirectory />;
  if (view === 'profile') return <StaffProfilePage />;
  if (view === 'assignments') return <StaffAssignments />;
  if (view === 'shifts') return <StaffShifts />;
  if (view === 'leave') return <StaffLeave />;
  if (view === 'attendance') return <StaffAttendance />;
  if (view === 'tasks') return <StaffTasks />;
  return <StaffMe />;
}

function StaffDashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState<{ stats: Record<string, string>; upcoming: Array<Record<string, string>> } | null>(null);
  const [audit, setAudit] = useState<Array<Record<string, string>>>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void api<{ success: true; data: { stats: Record<string, string>; upcoming: Array<Record<string, string>> } }>('/api/staff/dashboard')
      .then((body) => setData(body.data))
      .catch((err: Error) => {
        if (err.message.includes('Manager access is required')) {
          navigate('/admin/staff/me', { replace: true });
          return;
        }
        setError(err.message);
      });
    void api<{ success: true; data: Array<Record<string, string>> }>('/api/staff/audit')
      .then((body) => setAudit(body.data))
      .catch(() => setAudit([]));
  }, [navigate]);
  return (
    <>
      <PageTitle eyebrow="STAFF" title="Staff dashboard" />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {!data && !error && <ResourceMessage kind="loading">Loading staff dashboard…</ResourceMessage>}
      {data && (
        <>
          <div className="mb-5 grid grid-cols-4 gap-3 max-lg:grid-cols-2">
            <Stat label="Active staff" value={data.stats.active_staff} />
            <Stat label="On shift today" value={data.stats.on_shift} />
            <Stat label="Absent" value={data.stats.absent} />
            <Stat label="Late" value={data.stats.late} />
            <Stat label="On leave" value={data.stats.on_leave} />
            <Stat label="Venue availability" value={data.stats.available} />
            <Stat label="Pending corrections" value={data.stats.pending_corrections} />
            <Stat label="Pending swaps" value={data.stats.pending_swaps} />
            <Stat label="Pending leave" value={data.stats.pending_leave} />
            <Stat label="Open tasks" value={data.stats.pending_tasks} />
          </div>
          <DataTable
            headers={['Employee', 'Date', 'Start', 'End']}
            rows={data.upcoming.map((row) => [row.employee_code, String(row.work_date).slice(0, 10), String(row.start_time).slice(0, 5), String(row.end_time).slice(0, 5)])}
          />
          <h2 className="mt-6 text-lg">Audit history</h2>
          <DataTable
            headers={['When', 'Action', 'Entity']}
            rows={audit.map((row) => [String(row.created_at), row.action, `${row.entity_type} ${row.entity_id ?? ''}`])}
          />
        </>
      )}
    </>
  );
}

function StaffDirectory() {
  const { canAdd, canEdit } = useMenuAccess('/admin/staff/directory');
  const [rows, setRows] = useState<StaffProfile[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [nameFilter, setNameFilter] = useState('');
  const [designationFilter, setDesignationFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dialog, setDialog] = useState<'closed' | 'create' | 'edit'>('closed');
  const [selected, setSelected] = useState<StaffProfile | null>(null);
  const load = () => {
    void Promise.all([
      api<{ success: true; data: StaffProfile[] }>('/api/staff/profiles'),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
    ]).then(([profiles, venueList]) => {
      setRows(profiles.data);
      setVenues(venueList.data);
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, []);
  const filtered = rows.filter((row) => {
    const name = `${row.displayName} ${row.employeeCode} ${row.email}`.toLowerCase();
    return name.includes(nameFilter.toLowerCase())
      && (designationFilter === 'ALL' || row.designation === designationFilter)
      && (statusFilter === 'ALL' || row.status === statusFilter);
  });
  return (
    <>
      <PageTitle
        eyebrow="STAFF"
        title="Staff directory"
        action={canAdd && !error ? <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={() => { setSelected(null); setDialog('create'); }}>+ New staff</button> : undefined}
      />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {!error && (
        <FilterBar>
          <FilterTextInput label="Name" value={nameFilter} onChange={setNameFilter} placeholder="Filter name or employee ID…" wide />
          <FilterSelect label="Designation" value={designationFilter} onChange={setDesignationFilter} options={[{ value: 'ALL', label: 'All designations' }, ...designations.map((item) => ({ value: item, label: item }))]} />
          <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: 'ALL', label: 'All statuses' }, { value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} />
        </FilterBar>
      )}
      {!error && filtered.length === 0 && <ResourceMessage kind="empty">No staff found.</ResourceMessage>}
      <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-sm:grid-cols-1">
        {filtered.map((row) => (
          <article key={row.id} className="rounded-lg border border-line bg-panel p-4">
            <div className="flex gap-3">
              {row.photoUrl ? <img src={row.photoUrl} alt="" className="h-16 w-16 rounded object-cover" /> : <div className="grid h-16 w-16 place-items-center rounded bg-input text-sm text-muted">{row.displayName.slice(0, 2).toUpperCase()}</div>}
              <div className="min-w-0">
                <strong className="block truncate text-white">{row.displayName}</strong>
                <span className="block text-xs text-muted">{row.employeeCode}</span>
                <span className="block text-xs text-muted">{row.designation}</span>
                <span className={`mt-1 inline-block text-[11px] uppercase ${row.status === 'ACTIVE' ? 'text-mint' : 'text-muted'}`}>{row.status}</span>
              </div>
            </div>
            {canEdit && (
              <div className="mt-3 flex justify-end">
                <IconButton label="Edit" icon="edit" onClick={() => { setSelected(row); setDialog('edit'); }} />
              </div>
            )}
          </article>
        ))}
      </div>
      <StaffFormDialog
        mode={dialog}
        profile={selected}
        venues={venues}
        onClose={() => setDialog('closed')}
        onSaved={() => { setDialog('closed'); load(); }}
      />
    </>
  );
}

function StaffFormDialog({
  mode,
  profile,
  venues,
  onClose,
  onSaved,
}: {
  mode: 'closed' | 'create' | 'edit';
  profile: StaffProfile | null;
  venues: Venue[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setError(null);
    setPreview(profile?.photoUrl ?? null);
  }, [mode, profile]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('photo');
    setSaving(true);
    try {
      if (mode === 'create') {
        if (!(file instanceof File) || file.size === 0) throw new Error('Staff photo is required');
        await api('/api/staff/profiles', {
          method: 'POST',
          body: JSON.stringify({
            displayName: form.get('displayName'),
            email: form.get('email'),
            password: form.get('password'),
            phone: form.get('phone') || undefined,
            designation: form.get('designation'),
            department: form.get('department'),
            joiningDate: form.get('joiningDate'),
            primaryVenueId: form.get('primaryVenueId') || undefined,
            photo: await fileToPhoto(file),
          }),
        });
      } else if (profile) {
        await api(`/api/staff/profiles/${profile.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            displayName: form.get('displayName'),
            phone: String(form.get('phone') || '') || null,
            designation: form.get('designation'),
            department: form.get('department'),
            joiningDate: form.get('joiningDate'),
          }),
        });
        if (file instanceof File && file.size > 0) {
          await api(`/api/staff/profiles/${profile.id}/photo`, { method: 'POST', body: JSON.stringify(await fileToPhoto(file)) });
        }
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save staff');
    } finally {
      setSaving(false);
    }
  }
  async function deactivate() {
    if (!profile) return;
    try {
      await api(`/api/staff/profiles/${profile.id}/deactivate`, { method: 'POST' });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not deactivate staff');
    }
  }
  return (
    <Modal
      open={mode !== 'closed'}
      title={mode === 'create' ? 'New staff' : 'Edit staff'}
      subtitle={profile ? `${profile.employeeCode} · ${profile.email}` : undefined}
      onClose={onClose}
      wide
      footer={(
        <>
          {mode === 'edit' && profile?.status === 'ACTIVE' && <button type="button" className={secondaryButtonClass()} onClick={() => void deactivate()}>Deactivate</button>}
          <button type="button" className={secondaryButtonClass()} onClick={onClose}>Cancel</button>
          <button type="submit" form="staff-form" className={primaryButtonClass('w-auto min-w-[88px]')} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <form id="staff-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void save(event)}>
        <div className="sm:col-span-2"><PhotoField preview={preview} required={mode === 'create'} onPreview={setPreview} /></div>
        <label className={fieldClass}>Name<input className={inputClass} name="displayName" defaultValue={profile?.displayName} required /></label>
        {mode === 'create' && <label className={fieldClass}>Email<input className={inputClass} name="email" type="email" required /></label>}
        {mode === 'create' && <label className={fieldClass}>Password<input className={inputClass} name="password" type="password" required minLength={8} /></label>}
        <label className={fieldClass}>Phone<input className={inputClass} name="phone" defaultValue={profile?.phone ?? ''} /></label>
        <label className={fieldClass}>Designation
          <select className={inputClass} name="designation" defaultValue={profile?.designation ?? 'Front Desk'}>{designations.map((item) => <option key={item}>{item}</option>)}</select>
        </label>
        <label className={fieldClass}>Department<input className={inputClass} name="department" defaultValue={profile?.department ?? 'Operations'} required /></label>
        <label className={fieldClass}>Joining date<input className={inputClass} name="joiningDate" type="date" defaultValue={profile?.joiningDate} required /></label>
        {mode === 'create' && (
          <label className={fieldClass}>Primary venue
            <select className={inputClass} name="primaryVenueId"><option value="">Select venue</option>{venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select>
          </label>
        )}
        {error && <div className="sm:col-span-2"><ResourceMessage kind="error">{error}</ResourceMessage></div>}
      </form>
    </Modal>
  );
}

function PhotoField({ preview, required, onPreview }: { preview: string | null; required: boolean; onPreview: (value: string | null) => void }) {
  return (
    <div className={fieldClass}>
      Photo {required ? '*' : ''}
      <div className="flex items-center gap-4">
        {preview ? <img src={preview} alt="" className="h-20 w-20 rounded object-cover" /> : <div className="grid h-20 w-20 place-items-center rounded border border-dashed border-line text-xs text-muted">No photo</div>}
        <label className={`${secondaryButtonClass()} cursor-pointer`}>
          {preview ? 'Change photo' : 'Upload photo'}
          <input
            className="sr-only"
            name="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            required={required}
            onChange={(event) => {
              const file = event.target.files?.[0];
              onPreview(file ? URL.createObjectURL(file) : preview);
            }}
          />
        </label>
      </div>
    </div>
  );
}

function StaffProfilePage() {
  const { id } = useParams();
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const load = () => {
    if (!id) return;
    void Promise.all([
      api<{ success: true; data: StaffProfile }>(`/api/staff/profiles/${id}`),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
    ]).then(([body, venueList]) => {
      setProfile(body.data);
      setVenues(venueList.data);
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, [id]);
  return (
    <>
      <PageTitle
        eyebrow="STAFF"
        title={profile ? profile.displayName : 'Staff profile'}
        action={profile ? <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={() => setEdit(true)}>Edit</button> : undefined}
      />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {profile && <ProfileCard profile={profile} venues={venues} />}
      <StaffFormDialog mode={edit ? 'edit' : 'closed'} profile={profile} venues={venues} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); }} />
    </>
  );
}

function StaffAssignments() {
  const [rows, setRows] = useState<Array<Record<string, string | boolean>>>([]);
  const [profiles, setProfiles] = useState<StaffProfile[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [staffFilter, setStaffFilter] = useState('');
  const [venueFilter, setVenueFilter] = useState('ALL');
  const [open, setOpen] = useState(false);
  const [dense, setDense] = useState(false);
  const [pageSize, setPageSize] = useState(15);
  const [page, setPage] = useState(1);
  const load = () => {
    void Promise.all([
      api<{ success: true; data: Array<Record<string, string | boolean>> }>('/api/staff/assignments'),
      api<{ success: true; data: StaffProfile[] }>('/api/staff/profiles'),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
    ]).then(([assignments, staff, venueList]) => {
      setRows(assignments.data);
      setProfiles(staff.data);
      setVenues(venueList.data);
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/staff/assignments', {
        method: 'PUT',
        body: JSON.stringify({
          staffId: form.get('staffId'),
          primaryVenueId: form.get('primaryVenueId'),
          secondaryVenueIds: String(form.get('secondaryVenueId') || '') ? [String(form.get('secondaryVenueId'))] : [],
        }),
      });
      setError(null);
      setOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save assignment');
    }
  }
  const venueName = (venueId: string) => venues.find((venue) => venue.id === venueId)?.name ?? venueId;
  const filtered = rows.filter((row) => {
    const haystack = `${row.employee_code} ${row.display_name}`.toLowerCase();
    return haystack.includes(staffFilter.toLowerCase()) && (venueFilter === 'ALL' || String(row.venue_id) === venueFilter);
  });
  const paged = paginate(filtered, page, pageSize);
  const cellClass = dense ? `${tdClass} !py-2` : tdClass;
  return (
    <>
      <PageTitle eyebrow="STAFF" title="Venue assignments" action={<button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={() => setOpen(true)}>+ Assign</button>} />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      <FilterBar>
        <FilterTextInput label="Staff" value={staffFilter} onChange={(value) => { setStaffFilter(value); setPage(1); }} placeholder="Filter employee…" wide />
        <FilterSelect label="Venue" value={venueFilter} onChange={(value) => { setVenueFilter(value); setPage(1); }} options={[{ value: 'ALL', label: 'All venues' }, ...venues.map((venue) => ({ value: venue.id, label: venue.name }))]} wide />
      </FilterBar>
      <section className={tableWrapClass}>
        <table className={tableClass}>
          <thead><tr><th className={thClass}>Employee</th><th className={thClass}>Name</th><th className={thClass}>Venue</th><th className={thClass}>Primary</th></tr></thead>
          <tbody>
            {paged.rows.length === 0 && <tr><td className={cellClass} colSpan={4}>No records found.</td></tr>}
            {paged.rows.map((row) => (
              <tr key={String(row.id)}>
                <td className={cellClass}>{String(row.employee_code)}</td>
                <td className={cellClass}>{String(row.display_name)}</td>
                <td className={cellClass}>{venueName(String(row.venue_id))}</td>
                <td className={cellClass}>{row.is_primary ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <TableFooter dense={dense} onDenseChange={setDense} pageSize={pageSize} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} totalRecords={filtered.length} currentPage={paged.page} totalPages={paged.pages} onPageChange={setPage} />
      </section>
      <Modal wide open={open} title="Assign venues" onClose={() => setOpen(false)} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setOpen(false)}>Cancel</button><button type="submit" form="assignment-form" className={primaryButtonClass('w-auto')}>Save</button></>}>
        <form id="assignment-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void save(event)}>
          <label className={`${fieldClass} sm:col-span-2`}>Staff<select className={inputClass} name="staffId">{profiles.map((row) => <option key={row.id} value={row.id}>{row.employeeCode} {row.displayName}</option>)}</select></label>
          <label className={fieldClass}>Primary venue<select className={inputClass} name="primaryVenueId">{venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select></label>
          <label className={fieldClass}>Secondary venue<select className={inputClass} name="secondaryVenueId"><option value="">None</option>{venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select></label>
        </form>
      </Modal>
    </>
  );
}

function StaffShifts() {
  const [tab, setTab] = useState<'shifts' | 'swaps'>('shifts');
  const [shifts, setShifts] = useState<Array<Record<string, string>>>([]);
  const [defaults, setDefaults] = useState<DefaultShift[]>([]);
  const [profiles, setProfiles] = useState<StaffProfile[]>([]);
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [swaps, setSwaps] = useState<Array<Record<string, string>>>([]);
  const [manager, setManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staffFilter, setStaffFilter] = useState('');
  const [dialog, setDialog] = useState<'closed' | 'default' | 'day' | 'edit' | 'edit-week' | 'days'>('closed');
  const [editing, setEditing] = useState<Record<string, string> | null>(null);
  const [editingGroup, setEditingGroup] = useState<ShiftGroup | null>(null);
  const [viewingDays, setViewingDays] = useState<ShiftGroup | null>(null);
  const [scheduleMode, setScheduleMode] = useState<'date' | 'week'>('date');
  const [templateId, setTemplateId] = useState('');
  const [startTime, setStartTime] = useState('11:00');
  const [endTime, setEndTime] = useState('16:00');
  const [venueId, setVenueId] = useState('');
  const load = () => {
    void Promise.all([
      api<{ success: true; data: Array<Record<string, string>> }>('/api/staff/shifts'),
      loadManagerProfiles(),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
      api<{ success: true; data: Array<Record<string, string>> }>('/api/staff/swaps'),
      api<{ success: true; data: Colleague[] }>('/api/staff/colleagues'),
    ]).then(async ([shiftList, staff, venueList, swapList, colleagueList]) => {
      setShifts(shiftList.data);
      setProfiles(staff.profiles);
      setManager(staff.manager);
      setVenues(venueList.data);
      setSwaps(swapList.data);
      setColleagues(colleagueList.data);
      if (staff.manager) {
        const [templateList, defaultList] = await Promise.all([
          api<{ success: true; data: Template[] }>(`/api/staff/shift-templates${venueList.data[0] ? `?venueId=${venueList.data[0].id}` : ''}`),
          api<{ success: true; data: DefaultShift[] }>('/api/staff/default-shifts'),
        ]);
        setTemplates(templateList.data);
        setDefaults(defaultList.data);
      }
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, []);
  async function saveDefault(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/staff/default-shifts', {
        method: 'PUT',
        body: JSON.stringify({
          staffId: form.get('staffId'),
          venueId: form.get('venueId'),
          startTime: form.get('startTime'),
          endTime: form.get('endTime'),
        }),
      });
      setDialog('closed');
      setError(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save default shift');
    }
  }
  function applyTemplate(id: string) {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    setStartTime(String(template.start_time).slice(0, 5));
    setEndTime(String(template.end_time).slice(0, 5));
  }
  async function changeVenue(nextVenueId: string) {
    setVenueId(nextVenueId);
    setTemplateId('');
    try {
      const templateList = await api<{ success: true; data: Template[] }>(`/api/staff/shift-templates?venueId=${nextVenueId}`);
      setTemplates(templateList.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load templates');
    }
  }
  function openDayDialog() {
    setEditing(null);
    setEditingGroup(null);
    setScheduleMode('date');
    setTemplateId('');
    setStartTime('11:00');
    setEndTime('16:00');
    const firstVenue = venues[0]?.id ?? '';
    setVenueId(firstVenue);
    setDialog('day');
    if (firstVenue) void changeVenue(firstVenue);
  }
  function openEditDialog(row: Record<string, string>) {
    setEditing(row);
    setEditingGroup(null);
    setScheduleMode('date');
    setTemplateId(row.template_id ?? '');
    setStartTime(String(row.start_time).slice(0, 5));
    setEndTime(String(row.end_time).slice(0, 5));
    setVenueId(row.venue_id);
    setDialog('edit');
    void changeVenue(row.venue_id).then(() => {
      setTemplateId(row.template_id ?? '');
      setStartTime(String(row.start_time).slice(0, 5));
      setEndTime(String(row.end_time).slice(0, 5));
    });
  }
  function openEditWeekDialog(group: ShiftGroup) {
    const first = group.days[0];
    setEditing(first);
    setEditingGroup(group);
    setScheduleMode('week');
    setTemplateId(first.template_id ?? '');
    setStartTime(group.start);
    setEndTime(group.end);
    setVenueId(first.venue_id);
    setDialog('edit-week');
    void changeVenue(first.venue_id).then(() => {
      setTemplateId(first.template_id ?? '');
      setStartTime(group.start);
      setEndTime(group.end);
    });
  }
  async function saveDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const template = templates.find((item) => item.id === templateId);
    const times = {
      startTime: template ? String(template.start_time).slice(0, 5) : startTime,
      endTime: template ? String(template.end_time).slice(0, 5) : endTime,
      templateId: template?.id,
    };
    try {
      if (dialog === 'edit' && editing) {
        await api(`/api/staff/shifts/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            staffId: form.get('staffId'),
            venueId: venueId || form.get('venueId'),
            workDate: form.get('workDate'),
            ...times,
          }),
        });
      } else if (dialog === 'edit-week' && editingGroup) {
        await api('/api/staff/shifts/update-range', {
          method: 'POST',
          body: JSON.stringify({
            staffId: form.get('staffId'),
            venueId: venueId || form.get('venueId'),
            fromDate: form.get('fromDate'),
            toDate: form.get('toDate'),
            shiftIds: editingGroup.days.map((row) => row.id),
            ...times,
          }),
        });
      } else if (scheduleMode === 'week') {
        const saved = await api<{ success: true; data: { created: unknown[]; skipped: Array<{ workDate: string; reason: string }> } }>('/api/staff/shifts/apply-range', {
          method: 'POST',
          body: JSON.stringify({
            staffId: form.get('staffId'),
            venueId: venueId || form.get('venueId'),
            fromDate: form.get('fromDate'),
            toDate: form.get('toDate'),
            ...times,
          }),
        });
        if (saved.data.skipped.length > 0) {
          setError(`Published ${saved.data.created.length} day(s). Skipped: ${saved.data.skipped.map((row) => `${row.workDate} (${row.reason})`).join(', ')}`);
        } else {
          setError(null);
        }
        setDialog('closed');
        load();
        return;
      } else {
        await api('/api/staff/shifts', {
          method: 'POST',
          body: JSON.stringify({
            staffId: form.get('staffId'),
            venueId: venueId || form.get('venueId'),
            workDate: form.get('workDate'),
            ...times,
          }),
        });
      }
      setDialog('closed');
      setError(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save shift');
    }
  }
  async function requestSwap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/staff/swaps', {
        method: 'POST',
        body: JSON.stringify({
          shiftId: form.get('shiftId'),
          targetStaffId: form.get('targetStaffId'),
          reason: form.get('reason'),
        }),
      });
      setError(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request swap');
    }
  }
  const venueName = (venueId: string) => venues.find((venue) => venue.id === venueId)?.name ?? venueId;
  const filteredShifts = shifts.filter((row) => `${row.employee_code} ${row.display_name}`.toLowerCase().includes(staffFilter.toLowerCase()));
  const publishedGroups = groupPublishedShifts(filteredShifts);
  return (
    <>
      <PageTitle
        eyebrow="STAFF"
        title="Shifts"
        action={manager && tab === 'shifts' ? (
          <div className="flex gap-2">
            <button type="button" className={secondaryButtonClass()} onClick={() => setDialog('default')}>Default shift</button>
            <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={openDayDialog}>+ Day shift</button>
          </div>
        ) : undefined}
      />
      <div className="mb-5 flex flex-wrap gap-2">
        {([['shifts', 'Shifts'], ['swaps', 'Request swap']] as const).map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? toolbarPrimaryButtonClass() : secondaryButtonClass()} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {tab === 'shifts' && (
        <>
          {manager && (
            <>
              <h2 className="mb-3 text-lg">Default shifts</h2>
              <DataTable
                headers={['Employee', 'Name', 'Venue', 'Start', 'End']}
                rows={defaults.map((row) => [row.employee_code, row.display_name, venueName(row.venue_id), String(row.start_time).slice(0, 5), String(row.end_time).slice(0, 5)])}
              />
            </>
          )}
          <h2 className="mt-6 mb-3 text-lg">Published shifts</h2>
          <FilterBar>
            <FilterTextInput label="Staff" value={staffFilter} onChange={setStaffFilter} placeholder="Filter employee…" />
          </FilterBar>
          <DataTable
            headers={['Employee', 'Name', 'Dates', 'Start', 'End', '']}
            rows={publishedGroups.map((group) => [
              group.employee,
              group.name,
              rangeLabel(group.from, group.to),
              group.start,
              group.end,
              manager ? (
                <span key={group.key} className={actionGroupClass}>
                  {group.days.length === 1 ? (
                    <>
                      <IconButton label="Edit" icon="edit" onClick={() => openEditDialog(group.days[0])} />
                      <IconButton label="Cancel" icon="cancel" tone="danger" onClick={() => void api(`/api/staff/shifts/${group.days[0].id}/cancel`, { method: 'POST' }).then(load).catch((err: Error) => setError(err.message))} />
                    </>
                  ) : (
                    <>
                      <IconButton label="Edit" icon="edit" onClick={() => openEditWeekDialog(group)} />
                      <IconButton label="View days" icon="view" onClick={() => { setViewingDays(group); setDialog('days'); }} />
                    </>
                  )}
                </span>
              ) : '—',
            ])}
          />
        </>
      )}
      {tab === 'swaps' && (
        <>
          <form className="mb-5 grid gap-3 rounded-lg border border-line bg-panel p-5" onSubmit={(event) => void requestSwap(event)}>
            <label className={fieldClass}>Shift<select className={inputClass} name="shiftId">{shifts.map((row) => <option key={row.id} value={row.id}>{row.employee_code} {String(row.work_date).slice(0, 10)} {String(row.start_time).slice(0, 5)}</option>)}</select></label>
            <label className={fieldClass}>Covering staff<select className={inputClass} name="targetStaffId">{(manager ? profiles.map((row) => ({ id: row.id, employee_code: row.employeeCode, display_name: row.displayName })) : colleagues).map((row) => <option key={row.id} value={row.id}>{row.employee_code} {row.display_name}</option>)}</select></label>
            <label className={fieldClass}>Reason<input className={inputClass} name="reason" required /></label>
            <div className="flex justify-end">
              <button type="submit" className={primaryButtonClass('w-auto')}>Request swap</button>
            </div>
          </form>
          <DataTable
            headers={['From', 'To', 'Shift', 'Reason', 'Status', '']}
            rows={swaps.map((row) => [
              `${row.requester_code ?? ''} ${row.requester_name ?? ''}`.trim() || '—',
              `${row.target_code ?? ''} ${row.target_name ?? ''}`.trim() || '—',
              row.work_date ? `${formatDay(String(row.work_date))} ${String(row.start_time).slice(0, 5)}-${String(row.end_time).slice(0, 5)}` : '—',
              row.reason,
              row.status,
              manager && row.status === 'PENDING' ? (
                <span key={row.id} className="flex gap-2">
                  <IconButton label="Approve" icon="approve" onClick={() => void api(`/api/staff/swaps/${row.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'APPROVED' }) }).then(load)} />
                  <IconButton label="Reject" icon="reject" tone="danger" onClick={() => void api(`/api/staff/swaps/${row.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'REJECTED' }) }).then(load)} />
                </span>
              ) : '—',
            ])}
          />
        </>
      )}
      <Modal wide open={dialog === 'default'} title="Default shift" onClose={() => setDialog('closed')} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setDialog('closed')}>Cancel</button><button type="submit" form="default-shift-form" className={primaryButtonClass('w-auto')}>Save</button></>}>
        <form id="default-shift-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveDefault(event)}>
          <label className={fieldClass}>Staff<select className={inputClass} name="staffId">{profiles.map((row) => <option key={row.id} value={row.id}>{row.employeeCode} {row.displayName}</option>)}</select></label>
          <label className={fieldClass}>Venue<select className={inputClass} name="venueId">{venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select></label>
          <label className={fieldClass}>Start<input className={inputClass} type="time" name="startTime" defaultValue="11:00" required /></label>
          <label className={fieldClass}>End<input className={inputClass} type="time" name="endTime" defaultValue="16:00" required /></label>
        </form>
      </Modal>
      <Modal wide open={dialog === 'day' || dialog === 'edit' || dialog === 'edit-week'} title={dialog === 'edit-week' ? 'Edit week shift' : dialog === 'edit' ? 'Edit day shift' : 'Day shift'} onClose={() => setDialog('closed')} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setDialog('closed')}>Cancel</button><button type="submit" form="day-shift-form" className={primaryButtonClass('w-auto')}>Save</button></>}>
        <form id="day-shift-form" key={`${dialog}-${editingGroup?.key ?? editing?.id ?? 'new'}`} className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void saveDay(event)}>
          <label className={fieldClass}>Staff<select className={inputClass} name="staffId" defaultValue={editing?.staff_id}>{profiles.map((row) => <option key={row.id} value={row.id}>{row.employeeCode} {row.displayName}</option>)}</select></label>
          <label className={fieldClass}>Venue
            <select className={inputClass} name="venueId" value={venueId} onChange={(event) => void changeVenue(event.target.value)}>
              {venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
            </select>
          </label>
          {dialog === 'day' && (
            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
              <CheckboxField label="Custom date" checked={scheduleMode === 'date'} onChange={(checked) => { if (checked) setScheduleMode('date'); }} />
              <CheckboxField label="Custom week" checked={scheduleMode === 'week'} onChange={(checked) => { if (checked) setScheduleMode('week'); }} />
            </div>
          )}
          <label className={`${fieldClass} sm:col-span-2`}>Template
            <select className={inputClass} name="templateId" value={templateId} onChange={(event) => applyTemplate(event.target.value)}>
              <option value="">Custom times</option>
              {templates.map((item) => <option key={item.id} value={item.id}>{item.name} {String(item.start_time).slice(0, 5)}-{String(item.end_time).slice(0, 5)}</option>)}
            </select>
          </label>
          {dialog === 'edit' || (dialog === 'day' && scheduleMode === 'date') ? (
            <label className={fieldClass}>Date<input className={inputClass} type="date" name="workDate" defaultValue={editing ? String(editing.work_date).slice(0, 10) : ''} required /></label>
          ) : (
            <>
              <label className={fieldClass}>From date<input className={inputClass} type="date" name="fromDate" defaultValue={editingGroup?.from ?? ''} required /></label>
              <label className={fieldClass}>To date<input className={inputClass} type="date" name="toDate" defaultValue={editingGroup?.to ?? ''} required /></label>
            </>
          )}
          <label className={fieldClass}>Start<input className={inputClass} type="time" name="startTime" value={startTime} onChange={(event) => { setTemplateId(''); setStartTime(event.target.value); }} required /></label>
          <label className={fieldClass}>End<input className={inputClass} type="time" name="endTime" value={endTime} onChange={(event) => { setTemplateId(''); setEndTime(event.target.value); }} required /></label>
        </form>
      </Modal>
      <Modal open={dialog === 'days'} title="Week days" subtitle={viewingDays ? `${viewingDays.employee} ${viewingDays.name} · ${rangeLabel(viewingDays.from, viewingDays.to)}` : undefined} onClose={() => { setDialog('closed'); setViewingDays(null); }}>
        <DataTable
          headers={['Date', 'Start', 'End', '']}
          rows={(viewingDays?.days ?? []).map((row) => [
            formatDay(String(row.work_date)),
            String(row.start_time).slice(0, 5),
            String(row.end_time).slice(0, 5),
            manager ? (
              <span key={row.id} className="flex gap-2">
                <IconButton label="Edit" icon="edit" onClick={() => openEditDialog(row)} />
                <IconButton label="Cancel" icon="cancel" tone="danger" onClick={() => void api(`/api/staff/shifts/${row.id}/cancel`, { method: 'POST' }).then(() => { setDialog('closed'); setViewingDays(null); load(); }).catch((err: Error) => setError(err.message))} />
              </span>
            ) : '—',
          ])}
        />
      </Modal>
    </>
  );
}

function StaffLeave() {
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [profiles, setProfiles] = useState<StaffProfile[]>([]);
  const [manager, setManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [approveId, setApproveId] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const load = () => {
    void Promise.all([
      api<{ success: true; data: Array<Record<string, string>> }>('/api/staff/leave'),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
      loadManagerProfiles(),
    ]).then(([leave, venueList, staff]) => {
      setRows(leave.data);
      setVenues(venueList.data);
      setProfiles(staff.profiles);
      setManager(staff.manager);
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/staff/leave', {
        method: 'POST',
        body: JSON.stringify({
          staffId: form.get('staffId') || undefined,
          venueId: form.get('venueId'),
          kind: form.get('kind'),
          startDate: form.get('startDate'),
          endDate: form.get('endDate'),
          reason: form.get('reason'),
        }),
      });
      setError(null);
      setOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit leave');
    }
  }
  async function decide(id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    try {
      await api(`/api/staff/leave/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision, note }) });
      setApproveId(null);
      setRejectId(null);
      setRejectNote('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update leave');
    }
  }
  const filtered = rows.filter((row) => statusFilter === 'ALL' || row.status === statusFilter);
  return (
    <>
      <PageTitle eyebrow="STAFF" title="Leave and unavailability" action={<button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={() => setOpen(true)}>+ New request</button>} />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      <FilterBar>
        <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: 'ALL', label: 'All statuses' }, { value: 'PENDING', label: 'Pending' }, { value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }]} />
      </FilterBar>
      <DataTable
        headers={['Employee', 'Type', 'Dates', 'Status', '']}
        rows={filtered.map((row) => [
          row.employee_code,
          row.kind,
          `${String(row.start_date).slice(0, 10)} – ${String(row.end_date).slice(0, 10)}`,
          row.status,
          manager && row.status === 'PENDING' ? (
            <span key={row.id} className="flex gap-2">
              <IconButton label="Approve" icon="approve" onClick={() => setApproveId(row.id)} />
              <IconButton label="Reject" icon="reject" tone="danger" onClick={() => { setRejectId(row.id); setRejectNote(''); }} />
            </span>
          ) : '—',
        ])}
      />
      <Modal wide open={open} title="New leave request" onClose={() => setOpen(false)} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setOpen(false)}>Cancel</button><button type="submit" form="leave-form" className={primaryButtonClass('w-auto')}>Submit</button></>}>
        <form id="leave-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void save(event)}>
          {manager && <label className={fieldClass}>Staff<select className={inputClass} name="staffId">{profiles.map((row) => <option key={row.id} value={row.id}>{row.employeeCode} {row.displayName}</option>)}</select></label>}
          <label className={fieldClass}>Venue<select className={inputClass} name="venueId">{venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select></label>
          <label className={fieldClass}>Type<select className={inputClass} name="kind"><option value="LEAVE">Leave</option><option value="UNAVAILABLE">Unavailable</option></select></label>
          <label className={fieldClass}>Start<input className={inputClass} type="date" name="startDate" required /></label>
          <label className={fieldClass}>End<input className={inputClass} type="date" name="endDate" required /></label>
          <label className={`${fieldClass} sm:col-span-2`}>Reason<input className={inputClass} name="reason" required /></label>
        </form>
      </Modal>
      <ConfirmDialog open={approveId !== null} title="Approve leave" message="Are you sure you want to approve this leave request?" confirmLabel="Approve" onCancel={() => setApproveId(null)} onConfirm={() => { if (approveId) void decide(approveId, 'APPROVED'); }} />
      <Modal open={rejectId !== null} title="Reject leave" onClose={() => setRejectId(null)} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setRejectId(null)}>Cancel</button><button type="button" className={primaryButtonClass('w-auto')} onClick={() => { if (rejectId) void decide(rejectId, 'REJECTED', rejectNote); }} disabled={!rejectNote.trim()}>Reject</button></>}>
        <label className={fieldClass}>Why reject this leave?<textarea className={inputClass} value={rejectNote} onChange={(event) => setRejectNote(event.target.value)} required /></label>
      </Modal>
    </>
  );
}

function StaffAttendance() {
  const [tab, setTab] = useState<'attendance' | 'corrections' | 'summary'>('attendance');
  const [rows, setRows] = useState<Array<Record<string, string | boolean>>>([]);
  const [corrections, setCorrections] = useState<Array<Record<string, string>>>([]);
  const [summary, setSummary] = useState<Array<Record<string, string>>>([]);
  const [shifts, setShifts] = useState<Array<Record<string, string>>>([]);
  const [manager, setManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const load = () => {
    void Promise.all([
      api<{ success: true; data: Array<Record<string, string | boolean>> }>('/api/staff/attendance'),
      api<{ success: true; data: Array<Record<string, string>> }>('/api/staff/attendance/corrections').catch(() => ({ success: true as const, data: [] })),
      api<{ success: true; data: Array<Record<string, string>> }>(`/api/staff/attendance/summary?month=${month}`).catch(() => ({ success: true as const, data: [] })),
      api<{ success: true; data: Array<Record<string, string>> }>('/api/staff/shifts'),
      loadManagerProfiles(),
    ]).then(([attendance, correctionList, monthly, shiftList, staff]) => {
      setRows(attendance.data);
      setCorrections(correctionList.data);
      setSummary(monthly.data);
      setShifts(shiftList.data);
      setManager(staff.manager);
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, [month]);
  async function punch(path: string) {
    try {
      await api(path, { method: 'POST', body: '{}' });
      setError(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attendance update failed');
    }
  }
  async function correct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/staff/attendance/corrections', {
        method: 'POST',
        body: JSON.stringify({
          shiftId: form.get('shiftId'),
          checkInAt: form.get('checkInAt') ? new Date(String(form.get('checkInAt'))).toISOString() : undefined,
          checkOutAt: form.get('checkOutAt') ? new Date(String(form.get('checkOutAt'))).toISOString() : undefined,
          reason: form.get('reason'),
        }),
      });
      setCorrectionOpen(false);
      setError(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit correction');
    }
  }
  function downloadSummary() {
    const blob = excelBlob([{
      name: 'Monthly summary',
      rows: [
        ['Employee ID', 'Name', 'Present', 'Late', 'Missing out'],
        ...summary.map((row) => [row.employee_code, row.display_name, Number(row.present), Number(row.late), Number(row.missing_out)]),
      ],
    }]);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `attendance-summary-${month}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const tabs = manager
    ? ([['attendance', 'Attendance'], ['corrections', 'Corrections'], ['summary', 'Monthly summary']] as const)
    : ([['attendance', 'Attendance']] as const);
  return (
    <>
      <PageTitle
        eyebrow="STAFF"
        title="Attendance"
        action={tab === 'attendance' ? (
          <div className="flex gap-2">
            <button type="button" className={toolbarPrimaryButtonClass('px-4')} onClick={() => void punch('/api/staff/attendance/check-in')}>Check in</button>
            <button type="button" className={secondaryButtonClass()} onClick={() => void punch('/api/staff/attendance/check-out')}>Check out</button>
          </div>
        ) : tab === 'corrections' && manager ? (
          <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={() => setCorrectionOpen(true)}>+ New correction</button>
        ) : tab === 'summary' && manager ? (
          <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={downloadSummary}>Download Excel</button>
        ) : undefined}
      />
      <div className="mb-5 flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? toolbarPrimaryButtonClass() : secondaryButtonClass()} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {tab === 'attendance' && (
        <DataTable
          headers={['Employee', 'Name', 'Date', 'In', 'Out', 'Late', 'Status']}
          rows={rows.map((row) => [String(row.employee_code), String(row.display_name ?? '—'), formatDay(String(row.work_date)), formatDateTime(row.check_in_at), formatDateTime(row.check_out_at), row.late ? 'Yes' : 'No', String(row.status)])}
        />
      )}
      {tab === 'corrections' && manager && (
        <DataTable
          headers={['Employee', 'Name', 'Date', 'Reason', 'Status', '']}
          rows={corrections.map((row) => [
            row.employee_code,
            row.display_name,
            row.work_date ? formatDay(String(row.work_date)) : '—',
            row.reason,
            row.status,
            row.status === 'PENDING' ? (
              <span key={row.id} className="flex gap-2">
                <IconButton label="Approve" icon="approve" onClick={() => void api(`/api/staff/attendance/corrections/${row.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'APPROVED' }) }).then(load)} />
                <IconButton label="Reject" icon="reject" tone="danger" onClick={() => void api(`/api/staff/attendance/corrections/${row.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: 'REJECTED' }) }).then(load)} />
              </span>
            ) : '—',
          ])}
        />
      )}
      {tab === 'summary' && manager && (
        <>
          <FilterBar>
            <label className={`${fieldClass} w-[11.5rem]`}>Month<input className={inputClass} type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
          </FilterBar>
          <DataTable
            headers={['Employee', 'Name', 'Present', 'Late', 'Missing out']}
            rows={summary.map((row) => [row.employee_code, row.display_name, String(row.present), String(row.late), String(row.missing_out)])}
          />
        </>
      )}
      <Modal wide open={correctionOpen} title="New correction" onClose={() => setCorrectionOpen(false)} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setCorrectionOpen(false)}>Cancel</button><button type="submit" form="correction-form" className={primaryButtonClass('w-auto')}>Submit</button></>}>
        <form id="correction-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void correct(event)}>
          <label className={`${fieldClass} sm:col-span-2`}>Shift
            <select className={inputClass} name="shiftId">{shifts.map((row) => <option key={row.id} value={row.id}>{row.employee_code} {row.display_name} {formatDay(String(row.work_date))}</option>)}</select>
          </label>
          <label className={fieldClass}>Check in<input className={inputClass} type="datetime-local" name="checkInAt" /></label>
          <label className={fieldClass}>Check out<input className={inputClass} type="datetime-local" name="checkOutAt" /></label>
          <label className={`${fieldClass} sm:col-span-2`}>Reason<input className={inputClass} name="reason" required /></label>
        </form>
      </Modal>
    </>
  );
}

function StaffTasks() {
  const [rows, setRows] = useState<Array<Record<string, string | boolean>>>([]);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [profiles, setProfiles] = useState<StaffProfile[]>([]);
  const [manager, setManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dialog, setDialog] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editing, setEditing] = useState<Record<string, string | boolean> | null>(null);
  const load = () => {
    void Promise.all([
      api<{ success: true; data: Array<Record<string, string | boolean>> }>('/api/staff/tasks'),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
      loadManagerProfiles(),
    ]).then(([tasks, venueList, staff]) => {
      setRows(tasks.data);
      setVenues(venueList.data);
      setProfiles(staff.profiles);
      setManager(staff.manager);
    }).catch((err: Error) => setError(err.message));
  };
  useEffect(() => { load(); }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      venueId: form.get('venueId'),
      title: form.get('title'),
      description: form.get('description'),
      category: form.get('category'),
      priority: form.get('priority'),
      dueAt: new Date(String(form.get('dueAt'))).toISOString(),
      assigneeIds: [form.get('assigneeId')],
    };
    try {
      if (dialog === 'edit' && editing) {
        await api(`/api/staff/tasks/${editing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
      } else {
        await api('/api/staff/tasks', { method: 'POST', body: JSON.stringify(payload) });
      }
      setError(null);
      setDialog('closed');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save task');
    }
  }
  const filtered = rows.filter((row) => statusFilter === 'ALL' || row.status === statusFilter);
  return (
    <>
      <PageTitle eyebrow="STAFF" title="Tasks" action={manager ? <button type="button" className={toolbarPrimaryButtonClass('px-5')} onClick={() => { setEditing(null); setDialog('create'); }}>+ New task</button> : undefined} />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      <FilterBar>
        <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: 'ALL', label: 'All statuses' }, { value: 'OPEN', label: 'Open' }, { value: 'IN_PROGRESS', label: 'In progress' }, { value: 'DONE', label: 'Done' }]} />
      </FilterBar>
      <DataTable
        headers={['Title', 'Description', 'Priority', 'Due', 'Status', '']}
        rows={filtered.map((row) => [
          String(row.title),
          String(row.description ?? '—'),
          String(row.priority),
          row.due_at ? new Date(String(row.due_at)).toLocaleString() : '—',
          row.overdue ? `${row.status} · overdue` : String(row.status),
          <span key={String(row.id)} className="flex gap-2">
            {manager && <IconButton label="Edit" icon="edit" onClick={() => { setEditing(row); setDialog('edit'); }} />}
            {row.status !== 'DONE' && <IconButton label="Complete" icon="complete" onClick={() => void api(`/api/staff/tasks/${row.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'DONE' }) }).then(load)} />}
          </span>,
        ])}
      />
      <Modal wide open={dialog !== 'closed'} title={dialog === 'edit' ? 'Edit task' : 'New task'} onClose={() => setDialog('closed')} footer={<><button type="button" className={secondaryButtonClass()} onClick={() => setDialog('closed')}>Cancel</button><button type="submit" form="task-form" className={primaryButtonClass('w-auto')}>Save</button></>}>
        <form id="task-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => void save(event)}>
          <label className={fieldClass}>Venue<select className={inputClass} name="venueId" defaultValue={String(editing?.venue_id ?? '')}>{venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select></label>
          <label className={fieldClass}>Title<input className={inputClass} name="title" defaultValue={String(editing?.title ?? '')} required /></label>
          <label className={`${fieldClass} sm:col-span-2`}>Description<textarea className={inputClass} name="description" rows={2} defaultValue={String(editing?.description ?? '')} /></label>
          <label className={fieldClass}>Category<input className={inputClass} name="category" defaultValue={String(editing?.category ?? 'Floor')} required /></label>
          <label className={fieldClass}>Priority<select className={inputClass} name="priority" defaultValue={String(editing?.priority ?? 'MEDIUM')}><option>MEDIUM</option><option>LOW</option><option>HIGH</option></select></label>
          <label className={fieldClass}>Due<input className={inputClass} type="datetime-local" name="dueAt" defaultValue={editing?.due_at ? toLocalInput(String(editing.due_at)) : ''} required /></label>
          <label className={fieldClass}>Assignee<select className={inputClass} name="assigneeId" defaultValue={Array.isArray(editing?.assignee_ids) ? String(editing?.assignee_ids[0] ?? '') : ''}>{profiles.map((row) => <option key={row.id} value={row.id}>{row.displayName}</option>)}</select></label>
        </form>
      </Modal>
    </>
  );
}

function StaffMe() {
  const [profile, setProfile] = useState<StaffProfile | null>(null);
  const [venues, setVenues] = useState<Venue[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void Promise.all([
      api<{ success: true; data: StaffProfile }>('/api/staff/me'),
      api<{ success: true; data: Venue[] }>('/api/staff/venues'),
    ]).then(([me, venueList]) => {
      setProfile(me.data);
      setVenues(venueList.data);
    }).catch((err: Error) => setError(err.message));
  }, []);
  return (
    <>
      <PageTitle eyebrow="STAFF" title="My profile" />
      {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {profile && <ProfileCard profile={profile} venues={venues} />}
    </>
  );
}

function ProfileCard({ profile, venues }: { profile: StaffProfile; venues: Venue[] }) {
  const venueName = (venueId: string) => venues.find((venue) => venue.id === venueId)?.name ?? venueId;
  const assigned = profile.venues.filter((venue) => venue.venue_id && !('ended_at' in venue && venue.ended_at));
  return (
    <section className="rounded-lg border border-line bg-panel p-6">
      <div className="flex flex-wrap gap-5">
        {profile.photoUrl ? <img src={profile.photoUrl} alt="" className="h-28 w-28 rounded-lg object-cover" /> : <div className="grid h-28 w-28 place-items-center rounded-lg bg-input text-muted">{profile.displayName.slice(0, 2).toUpperCase()}</div>}
        <div className="min-w-0">
          <p className="m-0 text-xs tracking-[0.16em] text-mint uppercase">{profile.employeeCode}</p>
          <h2 className="mt-1 mb-1 text-2xl text-white">{profile.displayName}</h2>
          <p className="m-0 text-sm text-muted">{profile.designation} · {profile.department}</p>
          <p className={`mt-2 mb-0 text-xs uppercase ${profile.status === 'ACTIVE' ? 'text-mint' : 'text-muted'}`}>{profile.status}</p>
        </div>
      </div>
      <dl className="mt-6 grid gap-4 sm:grid-cols-2">
        <div><dt className="text-xs text-faint">Email</dt><dd className="m-0 text-sm text-white">{profile.email}</dd></div>
        <div><dt className="text-xs text-faint">Phone</dt><dd className="m-0 text-sm text-white">{profile.phone || '—'}</dd></div>
        <div><dt className="text-xs text-faint">Joining date</dt><dd className="m-0 text-sm text-white">{profile.joiningDate}</dd></div>
        <div><dt className="text-xs text-faint">Venues</dt><dd className="m-0 text-sm text-white">{assigned.map((venue) => `${venueName(venue.venue_id)}${venue.is_primary ? ' (primary)' : ''}`).join(', ') || 'None'}</dd></div>
      </dl>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <article className="rounded-lg border border-line bg-panel p-4">
      <span className="text-xs uppercase text-muted">{label}</span>
      <strong className="mt-2 block text-2xl">{value ?? '0'}</strong>
    </article>
  );
}

function DataTable({ headers, rows }: { headers: string[]; rows: Array<Array<ReactNode>> }) {
  return (
    <section className={tableWrapClass}>
      <table className={tableClass}>
        <thead><tr>{headers.map((header) => <th key={header} className={thClass}>{header}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td className={tdClass} colSpan={headers.length}>No records found.</td></tr>}
          {rows.map((row, index) => (
            <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex} className={tdClass}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function paginate<T>(rows: T[], page: number, pageSize: number) {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages);
  return { page: current, pages, rows: rows.slice((current - 1) * pageSize, current * pageSize) };
}

function toLocalInput(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type ShiftGroup = {
  key: string;
  staffId: string;
  employee: string;
  name: string;
  start: string;
  end: string;
  from: string;
  to: string;
  days: Array<Record<string, string>>;
};

function isoDay(value: string) {
  return String(value).slice(0, 10);
}

function formatDay(value: string) {
  const [year, month, day] = isoDay(value).split('-');
  return year && month && day ? `${day}-${month}-${year}` : isoDay(value);
}

function rangeLabel(from: string, to: string) {
  return from === to ? formatDay(from) : `${formatDay(from)} to ${formatDay(to)}`;
}

function nextDay(iso: string) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function formatDateTime(value: unknown) {
  if (!value) return '—';
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function groupPublishedShifts(rows: Array<Record<string, string>>): ShiftGroup[] {
  const sorted = [...rows].sort((left, right) => {
    const staff = String(left.employee_code).localeCompare(String(right.employee_code));
    return staff || isoDay(left.work_date).localeCompare(isoDay(right.work_date));
  });
  const groups: ShiftGroup[] = [];
  for (const row of sorted) {
    const date = isoDay(row.work_date);
    const start = String(row.start_time).slice(0, 5);
    const end = String(row.end_time).slice(0, 5);
    const last = groups[groups.length - 1];
    if (last && last.staffId === row.staff_id && last.start === start && last.end === end && nextDay(last.to) === date) {
      last.to = date;
      last.days.push(row);
      continue;
    }
    groups.push({
      key: row.id,
      staffId: row.staff_id,
      employee: row.employee_code,
      name: row.display_name,
      start,
      end,
      from: date,
      to: date,
      days: [row],
    });
  }
  return groups;
}
