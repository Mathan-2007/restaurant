import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { ManagerHeader } from '../components/ManagerHeader';
import { colors, radius, spacing } from '../theme/theme';
import { dateTimeInZone, partsInZone } from '../utils/branchTime';
import { tasksForBranchDate } from '../utils/operationalSchedule';
import { useLiveClock } from '../hooks/useLiveClock';

type Task = any;
type ChecklistDraft = { id: string; label: string; isRequired: boolean };
const TYPES = [
  ['WRITTEN_INSTRUCTION', 'Written instruction'], ['CHECKLIST', 'Checklist'], ['PHOTO_EVIDENCE', 'Photo evidence'],
  ['ORDER_TAKING', 'Order taking'], ['KITCHEN_OPERATIONS', 'Kitchen operations'], ['FOOD_PREPARATION', 'Food preparation'],
  ['REMAINING_FOOD', 'Stock / remaining food'], ['BILLING_RECONCILIATION', 'Billing / reconciliation'], ['CUSTOM', 'Custom'],
] as const;
const todayString = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function ManagerTasksScreen() {
  const { selectedShopId } = useAuthStore();
  const [tasks, setTasks] = useState<Task[]>([]); const [people, setPeople] = useState<any[]>([]); const [templates, setTemplates] = useState<any[]>([]);
  const [selected, setSelected] = useState<Task | null>(null); const [day, setDay] = useState(todayString()); const [previewTime, setPreviewTime] = useState('16:30'); const [previewMode, setPreviewMode] = useState(false); const [timezone, setTimezone] = useState('Asia/Kolkata');
  const dayManuallyChanged = useRef(false);
  const [formOpen, setFormOpen] = useState(false); const [editingId, setEditingId] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const [reopenOpen, setReopenOpen] = useState(false); const [reopenDate, setReopenDate] = useState(''); const [reopenTime, setReopenTime] = useState(''); const [reopenReason, setReopenReason] = useState('');
  const [title, setTitle] = useState(''); const [instructions, setInstructions] = useState(''); const [startTime, setStartTime] = useState('16:00'); const [endTime, setEndTime] = useState('17:00'); const [operationalType, setOperationalType] = useState<string>('CHECKLIST');
  const [targetMode, setTargetMode] = useState<'SELECTED' | 'ALL' | 'WAITER' | 'CASHIER' | 'KITCHEN_STAFF'>('SELECTED'); const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [completionMode, setCompletionMode] = useState<'INDIVIDUAL' | 'COLLABORATIVE' | 'INDIVIDUAL_COPIES'>('INDIVIDUAL'); const [checklistItems, setChecklistItems] = useState<ChecklistDraft[]>([]); const [newChecklistItem, setNewChecklistItem] = useState(''); const [photoPolicy, setPhotoPolicy] = useState<'NONE' | 'OPTIONAL' | 'REQUIRED'>('NONE'); const [photoCount, setPhotoCount] = useState('1'); const [approvalRequired, setApprovalRequired] = useState(false); const [recurrence, setRecurrence] = useState<'NONE' | 'DAILY' | 'WEEKLY' | 'CUSTOM'>('NONE'); const [customEveryDays, setCustomEveryDays] = useState('2');

  const load = useCallback(async () => {
    if (!selectedShopId) return;
    setError(null);
    try {
      const [taskData, peopleData, templateData, shopData] = await Promise.all([
        apiRequest<any>(`/api/tasks/${selectedShopId}`), apiRequest<any>(`/api/tasks/${selectedShopId}/assignees`),
        apiRequest<any>(`/api/tasks/${selectedShopId}/templates`), apiRequest<any>(`/api/shops/${selectedShopId}/settings`),
      ]);
      const taskList = Array.isArray(taskData) ? taskData : taskData?.items ?? [];
      const zone = shopData?.shop?.timezone ?? 'Asia/Kolkata';
      setTasks(taskList); setPeople(peopleData?.items ?? []); setTemplates(Array.isArray(templateData) ? templateData : []); setTimezone(zone);
      if (!dayManuallyChanged.current) setDay(partsInZone(new Date(), zone).date);
      setSelected((current: Task | null) => current ? taskList.find((item: Task) => item.id === current.id) ?? null : null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load task assignments'); }
  }, [selectedShopId]);
  useEffect(() => { void load(); }, [load]);

  const dayTasks = useMemo(() => tasksForBranchDate(tasks, timezone, day), [tasks, timezone, day]);
  const now = useLiveClock(30_000, () => { void load(); });
  const preview = previewMode ? dateTimeInZone(day, previewTime, timezone).getTime() : now.getTime();
  function stateFor(task: Task) {
    if (task.status === 'COMPLETED') return 'Completed';
    if (task.status === 'CANCELLED') return 'Cancelled';
    if (task.status === 'OVERDUE' || Date.parse(task.scheduledEnd) < preview) return 'Overdue';
    if (Date.parse(task.scheduledStart) > preview) return 'Locked';
    return 'Ongoing';
  }
  function resetForm() {
    setEditingId(null); setTitle(''); setInstructions(''); setStartTime('16:00'); setEndTime('17:00'); setOperationalType('CHECKLIST'); setTargetMode('SELECTED'); setAssigneeIds([]); setCompletionMode('INDIVIDUAL'); setChecklistItems([]); setNewChecklistItem(''); setPhotoPolicy('NONE'); setPhotoCount('1'); setApprovalRequired(false); setRecurrence('NONE'); setFormOpen(true);
  }
  function editTask(task: Task) {
    if (task.status !== 'SCHEDULED' && task.status !== 'AVAILABLE' && task.status !== 'OVERDUE') { setError('Tasks with recorded work cannot be edited. Duplicate or reschedule the task instead.'); return; }
    const start = partsInZone(task.scheduledStart, timezone); const end = partsInZone(task.scheduledEnd, timezone);
    setEditingId(task.id); setTitle(task.title); setInstructions(task.description ?? ''); setDay(start.date); setStartTime(start.time); setEndTime(end.time); setOperationalType(task.operationalType ?? 'CHECKLIST'); setTargetMode('SELECTED'); setAssigneeIds((task.members ?? []).map((member: any) => member.userId)); setCompletionMode(task.completionMode ?? 'INDIVIDUAL'); setChecklistItems((task.checklists ?? []).map((item: any, index: number) => ({ id: `edit-${item.id ?? index}`, label: item.label, isRequired: Boolean(item.isRequired) }))); setNewChecklistItem(''); setPhotoPolicy(task.photoRequired ? 'REQUIRED' : task.photoAllowed ? 'OPTIONAL' : 'NONE'); setPhotoCount(String(task.requiredPhotoCount || 1)); setApprovalRequired(Boolean(task.approvalRequired)); setFormOpen(true);
  }
  function taskTargets() {
    if (targetMode === 'ALL') return { allEmployees: true };
    if (targetMode !== 'SELECTED') return { memberRoles: [targetMode] };
    return { memberIds: assigneeIds };
  }
  function addChecklistItem() {
    const label = newChecklistItem.trim();
    if (!label) return;
    setChecklistItems((items) => [...items, { id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, label, isRequired: true }]);
    setNewChecklistItem('');
  }
  async function saveTask() {
    if (!selectedShopId || title.trim().length < 2) { setError('Enter a task name.'); return; }
    if (targetMode === 'SELECTED' && !assigneeIds.length) { setError('Select at least one employee.'); return; }
    if (completionMode === 'INDIVIDUAL' && (targetMode !== 'SELECTED' || assigneeIds.length !== 1)) { setError('Individual completion needs exactly one selected employee. Choose individual copies or collaborative work for a group.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) { setError('Enter a valid date and 24-hour start/end time.'); return; }
    const start = dateTimeInZone(day, startTime, timezone); const end = dateTimeInZone(day, endTime, timezone);
    if (end <= start) { setError('End time must be after start time.'); return; }
    const checklist = checklistItems.map(({ label, isRequired }) => ({ label: label.trim(), isRequired })).filter((item) => item.label.length > 0);
    const body: any = { title: title.trim(), description: instructions.trim() || undefined, operationalType, ...taskTargets(), scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(), completionMode, photoAllowed: photoPolicy !== 'NONE', photoRequired: photoPolicy === 'REQUIRED', requiredPhotoCount: photoPolicy === 'REQUIRED' ? Math.max(1, Number(photoCount) || 1) : undefined, approvalRequired, checklist };
    setBusy(true); setError(null);
    try {
      if (editingId) await apiRequest(`/api/tasks/${selectedShopId}/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) }, true);
      else await apiRequest(`/api/tasks/${selectedShopId}`, { method: 'POST', body: JSON.stringify(body) }, true);
      setFormOpen(false); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save the assignment'); }
    finally { setBusy(false); }
  }
  async function duplicateTask(task: Task) {
    if (!selectedShopId) return;
    const original = partsInZone(task.scheduledStart, timezone); const endOriginal = partsInZone(task.scheduledEnd, timezone);
    const nextDate = new Date(`${original.date}T12:00:00`); nextDate.setDate(nextDate.getDate() + 1);
    const date = `${nextDate.getFullYear()}-${String(nextDate.getMonth()+1).padStart(2,'0')}-${String(nextDate.getDate()).padStart(2,'0')}`;
    setBusy(true); setError(null);
    try { await apiRequest(`/api/tasks/${selectedShopId}/${task.id}/duplicate`, { method: 'POST', body: JSON.stringify({ scheduledStart: dateTimeInZone(date, original.time, timezone).toISOString(), scheduledEnd: dateTimeInZone(date, endOriginal.time, timezone).toISOString() }) }, true); setDay(date); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to duplicate assignment'); }
    finally { setBusy(false); }
  }
  async function cancelTask(task: Task) {
    if (!selectedShopId) return;
    setBusy(true); setError(null);
    try { await apiRequest(`/api/tasks/${selectedShopId}/${task.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: 'Cancelled by manager from native task workspace' }) }, true); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to cancel assignment'); }
    finally { setBusy(false); }
  }
  function startReopen() {
    const nextDeadline = partsInZone(new Date(Date.now() + 30 * 60_000), timezone);
    setReopenDate(nextDeadline.date); setReopenTime(nextDeadline.time); setReopenReason(''); setReopenOpen(true);
  }
  async function reopenTask(task: Task) {
    if (!selectedShopId) return;
    if (reopenReason.trim().length < 3) { setError('Enter a reason for reopening this overdue task.'); return; }
    const scheduledEnd = dateTimeInZone(reopenDate, reopenTime, timezone);
    if (scheduledEnd <= new Date() || scheduledEnd <= new Date(task.scheduledEnd)) { setError('Choose a future deadline later than the current deadline.'); return; }
    setBusy(true); setError(null);
    try {
      await apiRequest(`/api/tasks/${selectedShopId}/${task.id}/reopen`, { method: 'POST', body: JSON.stringify({ scheduledEnd: scheduledEnd.toISOString(), reason: reopenReason.trim() }) }, true);
      setReopenOpen(false); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to reopen assignment'); }
    finally { setBusy(false); }
  }
  async function copyYesterday() {
    if (!selectedShopId) return;
    const date = new Date(`${day}T12:00:00`); date.setDate(date.getDate() - 1); const yesterday = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    const prior = tasks.filter((task) => partsInZone(task.scheduledStart, timezone).date === yesterday);
    if (!prior.length) { setError('There are no assignments on the previous day to copy.'); return; }
    setBusy(true); setError(null);
    try {
      for (const task of prior) {
        const start = partsInZone(task.scheduledStart, timezone); const end = partsInZone(task.scheduledEnd, timezone);
        const newStart = dateTimeInZone(day, start.time, timezone); const newEnd = dateTimeInZone(day, end.time, timezone);
        if (dayTasks.some((current) => current.title === task.title && current.scheduledStart === newStart.toISOString())) continue;
        const members = (task.members ?? []).map((member: any) => member.userId);
        await apiRequest(`/api/tasks/${selectedShopId}`, { method: 'POST', body: JSON.stringify({ title: task.title, description: task.description, operationalType: task.operationalType, scheduledStart: newStart.toISOString(), scheduledEnd: newEnd.toISOString(), memberIds: members, completionMode: task.completionMode, checklist: (task.checklists ?? []).map((item: any) => ({ label: item.label, isRequired: item.isRequired })), photoAllowed: task.photoAllowed, photoRequired: task.photoRequired, requiredPhotoCount: task.requiredPhotoCount || undefined, approvalRequired: task.approvalRequired }) }, true);
      }
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to copy the previous day schedule'); }
    finally { setBusy(false); }
  }
  async function saveTemplate() {
    if (!selectedShopId || !title.trim()) { setError('Enter task details before saving a template.'); return; }
    if (recurrence !== 'NONE' && targetMode === 'SELECTED' && !assigneeIds.length) { setError('Select employees or a role before scheduling a recurring template.'); return; }
    if (completionMode === 'INDIVIDUAL' && (targetMode !== 'SELECTED' || assigneeIds.length !== 1)) { setError('Individual recurring tasks need one selected employee.'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) { setError('Enter a valid date and 24-hour start/end time.'); return; }
    const checklist = checklistItems.map(({ label, isRequired }) => ({ label: label.trim(), isRequired })).filter((item) => item.label.length > 0);
    const start = dateTimeInZone(day, startTime, timezone); const end = dateTimeInZone(day, endTime, timezone);
    if (end <= start) { setError('End time must be after start time.'); return; }
    setBusy(true); setError(null);
    try {
      const template: any = await apiRequest(`/api/tasks/${selectedShopId}/templates`, { method: 'POST', body: JSON.stringify({ title: title.trim(), description: instructions.trim() || undefined, operationalType, recurrence, checklist, photoAllowed: photoPolicy !== 'NONE', photoRequired: photoPolicy === 'REQUIRED', requiredPhotoCount: photoPolicy === 'REQUIRED' ? Math.max(1, Number(photoCount) || 1) : undefined, approvalRequired }) }, true);
      if (recurrence !== 'NONE') await apiRequest(`/api/tasks/${selectedShopId}/templates/${template.id}/schedule`, { method: 'POST', body: JSON.stringify({ startsAt: start.toISOString(), endsAt: end.toISOString(), ...(recurrence === 'CUSTOM' ? { recurrenceRule: `EVERY_DAYS:${Math.max(1, Number(customEveryDays) || 1)}` } : {}), ...taskTargets() }) }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save the template'); }
    finally { setBusy(false); }
  }
  function useTemplate(template: any) {
    setEditingId(null); setTitle(template.title); setInstructions(template.description ?? ''); setOperationalType(template.operationalType ?? 'CHECKLIST'); setChecklistItems((template.checklists ?? []).map((item: any, index: number) => ({ id: `template-${item.id ?? index}`, label: item.label, isRequired: Boolean(item.isRequired) }))); setNewChecklistItem(''); setPhotoPolicy(template.photoRequired ? 'REQUIRED' : template.photoAllowed ? 'OPTIONAL' : 'NONE'); setPhotoCount(String(template.requiredPhotoCount || 1)); setApprovalRequired(Boolean(template.approvalRequired)); setRecurrence('NONE'); setFormOpen(true);
  }

  const statuses = ['Completed', 'Overdue', 'Locked', 'Ongoing'];
  return <SafeAreaView style={styles.safe} edges={['top']}><ManagerHeader title="Employee assignments"/><ScrollView contentContainerStyle={styles.content}>
    <Text style={styles.muted}>Create and manage branch schedules, employee assignments and task templates.</Text>
    <View style={styles.row}><TextInput value={day} onChangeText={(value) => { dayManuallyChanged.current = true; setDay(value); }} accessibilityLabel="Schedule date in branch timezone" placeholder="YYYY-MM-DD" style={styles.dateInput}/>{previewMode ? <><TextInput value={previewTime} onChangeText={setPreviewTime} accessibilityLabel="Preview time" placeholder="HH:MM" style={styles.timeInput}/><Pressable onPress={() => setPreviewMode(false)} style={styles.secondary}><Text style={styles.secondaryText}>Use live time</Text></Pressable></> : <Pressable onPress={() => { setPreviewTime(partsInZone(new Date(), timezone).time); setPreviewMode(true); }} style={styles.secondary}><Text style={styles.secondaryText}>Preview time</Text></Pressable>}</View>
    <Pressable onPress={resetForm} style={styles.primary}><Text style={styles.primaryText}>＋ Assign task</Text></Pressable>
    <View style={styles.row}><Text style={styles.sectionTitle}>Assigned work</Text><Pressable disabled={busy} onPress={() => void copyYesterday()} style={styles.secondary}><Text style={styles.secondaryText}>Copy previous day</Text></Pressable></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.schedule}>{dayTasks.map((task) => { const status = stateFor(task); return <Pressable key={task.id} onPress={() => setSelected(task)} style={[styles.taskCard, status === 'Completed' && styles.done, status === 'Overdue' && styles.late, status === 'Ongoing' && styles.active, selected?.id === task.id && styles.selected]}><Text style={styles.muted}>{partsInZone(task.scheduledStart, timezone).time}–{partsInZone(task.scheduledEnd, timezone).time}</Text><Text numberOfLines={2} style={styles.cardTitle}>{task.title}</Text><Text style={styles.muted}>{task.members?.length ?? 0} assigned · {TYPES.find(([key]) => key === task.operationalType)?.[1] ?? 'Checklist'}</Text><Text style={styles.status}>{status}</Text></Pressable>; })}{dayTasks.length === 0 ? <Text style={styles.empty}>No assignments for this date.</Text> : null}</ScrollView>
    {selected ? <View style={styles.panel}><View style={styles.row}><Text style={styles.sectionTitle}>Assignment details</Text><Text style={styles.status}>{selected.status?.replaceAll('_', ' ')}</Text></View><Text style={styles.cardTitle}>{selected.title}</Text><Text style={styles.muted}>{TYPES.find(([key]) => key === selected.operationalType)?.[1]} · {partsInZone(selected.scheduledStart, timezone).time}–{partsInZone(selected.scheduledEnd, timezone).time} · {selected.completionMode}</Text><Text style={styles.instructions}>{selected.description || 'No additional instructions.'}</Text><Text style={styles.muted}>Assigned employees: {(selected.members ?? []).map((member: any) => member.user?.fullName).filter(Boolean).join(', ') || 'Branch employees'}</Text>{selected.checklists?.length ? <View style={styles.line}><Text style={styles.cardTitle}>Checklist</Text>{selected.checklists.map((item: any) => <Text key={item.id} style={styles.muted}>□ {item.label}{item.isRequired ? ' · Required' : ' · Optional'}</Text>)}</View> : null}<Text style={styles.muted}>Photo: {selected.photoRequired ? `Required (${selected.requiredPhotoCount})` : selected.photoAllowed ? 'Optional' : 'None'} · Manager review: {selected.approvalRequired ? 'Required' : 'Not required'}</Text>{selected.operationalType === 'ORDER_TAKING' ? <View style={styles.notice}><Text style={styles.muted}>Order creation is authorized for this assigned time window only. Existing orders remain available afterward.</Text></View> : null}<View style={styles.row}><Pressable onPress={() => editTask(selected)} style={styles.secondary}><Text style={styles.secondaryText}>Edit / reschedule / reassign</Text></Pressable><Pressable onPress={() => void duplicateTask(selected)} style={styles.secondary}><Text style={styles.secondaryText}>Duplicate</Text></Pressable><Pressable disabled={busy || ['COMPLETED','CANCELLED','REJECTED'].includes(selected.status)} onPress={() => void cancelTask(selected)} style={styles.danger}><Text style={styles.dangerText}>Cancel</Text></Pressable></View>{(selected.status === 'OVERDUE' || Date.parse(selected.scheduledEnd) <= Date.now()) && !['COMPLETED','CANCELLED','REJECTED','AWAITING_APPROVAL'].includes(selected.status) ? <View style={styles.line}><Pressable disabled={busy} onPress={startReopen} style={styles.primary}><Text style={styles.primaryText}>Reopen overdue task</Text></Pressable>{reopenOpen ? <><Text style={styles.label}>New deadline · branch time</Text><View style={styles.row}><TextInput value={reopenDate} onChangeText={setReopenDate} accessibilityLabel="New deadline date" placeholder="YYYY-MM-DD" style={styles.dateInput}/><TextInput value={reopenTime} onChangeText={setReopenTime} accessibilityLabel="New deadline time" placeholder="HH:MM" style={styles.timeInput}/></View><TextInput value={reopenReason} onChangeText={setReopenReason} accessibilityLabel="Reason for reopening" placeholder="Reason for extension" style={styles.input}/><View style={styles.row}><Pressable disabled={busy} onPress={() => setReopenOpen(false)} style={styles.secondary}><Text style={styles.secondaryText}>Keep closed</Text></Pressable><Pressable disabled={busy || reopenReason.trim().length < 3} onPress={() => void reopenTask(selected)} style={styles.primary}><Text style={styles.primaryText}>{busy ? 'Saving…' : 'Save new deadline'}</Text></Pressable></View></> : null}</View> : null}</View> : null}
    {templates.length ? <View style={styles.panel}><Text style={styles.sectionTitle}>Use a task template</Text><ScrollView horizontal contentContainerStyle={styles.schedule}>{templates.map((template) => <Pressable key={template.id} onPress={() => useTemplate(template)} style={styles.template}><Text style={styles.cardTitle}>{template.title}</Text><Text style={styles.muted}>{template.recurrence} · {(template.checklists ?? []).length} checklist items</Text></Pressable>)}</ScrollView></View> : null}
    {formOpen ? <View style={styles.panel}><View style={styles.row}><Text style={styles.sectionTitle}>{editingId ? 'Edit assignment' : 'Assign task'}</Text><Pressable onPress={() => setFormOpen(false)}><Text style={styles.close}>Close</Text></Pressable></View>
      <Text style={styles.label}>Task name</Text><TextInput value={title} onChangeText={setTitle} placeholder="e.g. Evening order taking" style={styles.input}/>
      <Text style={styles.label}>Task type</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{TYPES.map(([key, label]) => <Pressable key={key} onPress={() => setOperationalType(key)} style={[styles.chip, operationalType === key && styles.chipActive]}><Text style={[styles.chipText, operationalType === key && styles.chipTextActive]}>{label}</Text></Pressable>)}</ScrollView>
      <Text style={styles.label}>Instructions</Text><TextInput value={instructions} onChangeText={setInstructions} placeholder="Task instructions" style={[styles.input, styles.textArea]} multiline/>
      <View style={styles.row}><View style={{flex:1}}><Text style={styles.label}>Date</Text><TextInput value={day} onChangeText={setDay} placeholder="YYYY-MM-DD" style={styles.input}/></View><View style={{flex:1}}><Text style={styles.label}>Start (store time)</Text><TextInput value={startTime} onChangeText={setStartTime} placeholder="16:00" style={styles.input}/></View><View style={{flex:1}}><Text style={styles.label}>End</Text><TextInput value={endTime} onChangeText={setEndTime} placeholder="17:00" style={styles.input}/></View></View>
      <Text style={styles.label}>Assign to</Text><View style={styles.chips}>{([['SELECTED','Selected employees'],['ALL','All operational employees'],['WAITER','All waiters'],['CASHIER','All cashiers'],['KITCHEN_STAFF','All kitchen staff']] as const).map(([key, label]) => <Pressable key={key} onPress={() => setTargetMode(key)} style={[styles.chip, targetMode === key && styles.chipActive]}><Text style={[styles.chipText, targetMode === key && styles.chipTextActive]}>{label}</Text></Pressable>)}</View>
      {targetMode === 'SELECTED' ? <View style={styles.chips}>{people.map((person) => { const active = assigneeIds.includes(person.id); return <Pressable key={person.id} onPress={() => setAssigneeIds((ids) => active ? ids.filter((id) => id !== person.id) : [...ids, person.id])} style={[styles.chip, active && styles.chipActive]}><Text style={[styles.chipText, active && styles.chipTextActive]}>{person.fullName} · {person.role?.name?.replaceAll('_',' ')}</Text></Pressable>; })}</View> : null}
      <Text style={styles.label}>Completion mode</Text><View style={styles.chips}>{([['INDIVIDUAL','Individual'],['INDIVIDUAL_COPIES','Individual copies'],['COLLABORATIVE','Collaborative']] as const).map(([key, label]) => <Pressable key={key} onPress={() => setCompletionMode(key)} style={[styles.chip, completionMode === key && styles.chipActive]}><Text style={[styles.chipText, completionMode === key && styles.chipTextActive]}>{label}</Text></Pressable>)}</View>
      <Text style={styles.label}>Checklist · choose which items are required</Text>
      <View style={styles.addChecklistRow}><TextInput value={newChecklistItem} onChangeText={setNewChecklistItem} placeholder="Add a checklist item" style={[styles.input, styles.addChecklistInput]} returnKeyType="done" onSubmitEditing={addChecklistItem}/><Pressable disabled={!newChecklistItem.trim()} onPress={addChecklistItem} style={[styles.addChecklistButton, !newChecklistItem.trim() && styles.addChecklistDisabled]}><Text style={styles.addChecklistText}>Add</Text></Pressable></View>
      {checklistItems.map((item) => <View key={item.id} style={styles.checklistDraftRow}><Text style={styles.checklistDraftLabel}>{item.label}</Text><Pressable accessibilityRole="switch" accessibilityState={{ checked: item.isRequired }} onPress={() => setChecklistItems((items) => items.map((current) => current.id === item.id ? { ...current, isRequired: !current.isRequired } : current))} style={[styles.requiredToggle, item.isRequired && styles.requiredToggleOn]}><Text style={[styles.requiredToggleText, item.isRequired && styles.requiredToggleTextOn]}>{item.isRequired ? 'Required' : 'Optional'}</Text></Pressable><Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item.label}`} onPress={() => setChecklistItems((items) => items.filter((current) => current.id !== item.id))}><Text style={styles.removeChecklist}>Remove</Text></Pressable></View>)}
      <Text style={styles.label}>Photo evidence</Text><View style={styles.chips}>{([['NONE','None'],['OPTIONAL','Optional'],['REQUIRED','Required']] as const).map(([key, label]) => <Pressable key={key} onPress={() => setPhotoPolicy(key)} style={[styles.chip, photoPolicy === key && styles.chipActive]}><Text style={[styles.chipText, photoPolicy === key && styles.chipTextActive]}>{label}</Text></Pressable>)}</View>{photoPolicy === 'REQUIRED' ? <TextInput value={photoCount} onChangeText={setPhotoCount} keyboardType="number-pad" placeholder="Required photo count" style={styles.input}/> : null}
      <Pressable onPress={() => setApprovalRequired((value) => !value)} style={[styles.option, approvalRequired && styles.optionActive]}><Text style={styles.secondaryText}>{approvalRequired ? '✓ Manager approval required' : 'Manager approval not required'}</Text></Pressable>
      {!editingId ? <><Text style={styles.label}>Recurrence / schedule template</Text><View style={styles.chips}>{(['NONE','DAILY','WEEKLY','CUSTOM'] as const).map((value) => <Pressable key={value} onPress={() => setRecurrence(value)} style={[styles.chip, recurrence === value && styles.chipActive]}><Text style={[styles.chipText, recurrence === value && styles.chipTextActive]}>{value === 'NONE' ? 'One time' : value}</Text></Pressable>)}</View>{recurrence === 'CUSTOM' ? <TextInput value={customEveryDays} onChangeText={setCustomEveryDays} keyboardType="number-pad" placeholder="Every number of days" style={styles.input}/> : null}</> : null}
      <View style={styles.row}><Pressable disabled={busy} onPress={() => void saveTemplate()} style={styles.secondary}><Text style={styles.secondaryText}>Save template</Text></Pressable><Pressable disabled={busy} onPress={() => void saveTask()} style={styles.primary}><Text style={styles.primaryText}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Publish assignment'}</Text></Pressable></View>
    </View> : null}
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.lg, paddingBottom: 40 }, muted: { color: colors.muted, fontSize: 12, marginTop: 4 }, row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginVertical: 6 }, dateInput: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: 10, color: colors.text, backgroundColor: colors.surface }, timeInput: { width: 94, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: 10, color: colors.text, backgroundColor: colors.surface }, primary: { backgroundColor: colors.primary, minHeight: 44, paddingHorizontal: 14, borderRadius: radius.md, justifyContent: 'center', alignItems: 'center' }, primaryText: { color: colors.white, fontWeight: '900' }, secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, minHeight: 40, paddingHorizontal: 10, borderRadius: radius.md, justifyContent: 'center', alignItems: 'center' }, secondaryText: { color: colors.text, fontWeight: '800', fontSize: 12 }, danger: { backgroundColor: colors.redSoft, minHeight: 40, paddingHorizontal: 11, borderRadius: radius.md, justifyContent: 'center' }, dangerText: { color: colors.red, fontWeight: '800' }, sectionTitle: { color: colors.text, fontSize: 16, fontWeight: '900', flex: 1 }, schedule: { gap: 8, paddingVertical: 8 }, taskCard: { width: 158, minHeight: 106, backgroundColor: '#F1F3F4', borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10 }, cardTitle: { color: colors.text, fontWeight: '900', marginVertical: 5 }, status: { color: colors.primary, fontWeight: '800', fontSize: 11, marginTop: 5 }, done: { backgroundColor: colors.greenSoft, borderColor: '#B5DCC4' }, late: { backgroundColor: colors.redSoft, borderColor: '#EAB8B5' }, active: { backgroundColor: colors.amberSoft, borderColor: '#E4B56F' }, selected: { borderWidth: 2, borderColor: colors.primary }, panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: 14, marginTop: 12 }, instructions: { color: colors.text, marginVertical: 8 }, line: { borderTopWidth: 1, borderColor: colors.line, marginTop: 10, paddingTop: 8 }, notice: { padding: 10, marginVertical: 8, backgroundColor: colors.amberSoft, borderRadius: radius.sm }, template: { width: 170, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10 }, label: { color: colors.text, fontWeight: '800', fontSize: 12, marginTop: 10 }, input: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white, borderRadius: radius.sm, padding: 10, marginTop: 5, color: colors.text, minWidth: 0 }, textArea: { minHeight: 76, textAlignVertical: 'top' }, addChecklistRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }, addChecklistInput: { flex: 1, marginTop: 0 }, addChecklistButton: { minHeight: 42, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center' }, addChecklistDisabled: { opacity: 0.5 }, addChecklistText: { color: colors.white, fontWeight: '900' }, checklistDraftRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.line }, checklistDraftLabel: { flex: 1, color: colors.text, fontSize: 12, fontWeight: '700' }, requiredToggle: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 6 }, requiredToggleOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft }, requiredToggleText: { color: colors.muted, fontSize: 10, fontWeight: '800' }, requiredToggleTextOn: { color: colors.primary }, removeChecklist: { color: colors.red, fontSize: 10, fontWeight: '800', padding: 4 }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 7 }, chip: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 8 }, chipActive: { backgroundColor: colors.primary, borderColor: colors.primary }, chipText: { color: colors.text, fontWeight: '700', fontSize: 11 }, chipTextActive: { color: colors.white }, option: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: 12, marginTop: 10 }, optionActive: { backgroundColor: colors.greenSoft, borderColor: colors.green }, close: { color: colors.primary, fontWeight: '800' }, empty: { color: colors.muted, padding: 12 }, error: { color: colors.red, marginVertical: 10 } });
