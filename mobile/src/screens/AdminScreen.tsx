import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { colors, radius, spacing } from '../theme/theme';
import { dateKeyInZone, dateTimeInZone } from '../utils/branchTime';

type Mode = 'Overview' | 'Branches' | 'Employees' | 'Finance' | 'Payroll' | 'Refunds' | 'More';
const roles = ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF'];
const money = (value: any, currency = 'INR') => value == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value));
const titleCase = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const validDateKey = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export function AdminScreen({ mode, title }: { mode: Mode; title: string }) {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const [branches, setBranches] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [dashboard, setDashboard] = useState<any>(null);
  const [finance, setFinance] = useState<any>(null);
  const [payrollRecords, setPayrollRecords] = useState<any[]>([]);
  const [payrollForm, setPayrollForm] = useState({ shopId: '', userId: '', periodStart: '', periodEnd: '', baseSalary: '', overtime: '0', allowance: '0', bonus: '0', deduction: '0' });
  const [expenses, setExpenses] = useState<any[]>([]);
  const [expenseForm, setExpenseForm] = useState(() => ({ shopId: '', category: '', amount: '', expenseDate: dateKeyInZone(new Date(), 'Asia/Kolkata'), paymentStatus: 'UNPAID', paymentMethod: 'CASH', vendorName: '', notes: '', reason: '' }));
  const [expenseSettlement, setExpenseSettlement] = useState<any>(null);
  const [expenseSettlementMethod, setExpenseSettlementMethod] = useState('CASH');
  const [expenseSettlementReference, setExpenseSettlementReference] = useState('');
  const [expenseSettlementReason, setExpenseSettlementReason] = useState('');
  const [refundRecords, setRefundRecords] = useState<any[]>([]);
  const [refundPayments, setRefundPayments] = useState<any[]>([]);
  const [refundReview, setRefundReview] = useState<any>(null);
  const [refundDecision, setRefundDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [refundPayoutMethod, setRefundPayoutMethod] = useState('CASH');
  const [refundPayoutReference, setRefundPayoutReference] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [health, setHealth] = useState<any>(null);
  const [audit, setAudit] = useState<any[]>([]);
  const [explorer, setExplorer] = useState<any[]>([]);
  const [entities, setEntities] = useState<any[]>([]);
  const [entity, setEntity] = useState('orders');
  const [permissions, setPermissions] = useState<any[]>([]);
  const [settings, setSettings] = useState<any[]>([]);
  const [branchFilter, setBranchFilter] = useState('all');
  const [period, setPeriod] = useState<'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'custom'>('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [appliedCustomRange, setAppliedCustomRange] = useState<{ start: string; end: string } | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<'branch' | 'employee' | null>(null);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [selectedShops, setSelectedShops] = useState<string[]>([]);
  const [explorerQuery, setExplorerQuery] = useState('');
  const [settingKey, setSettingKey] = useState<string | null>(null);
  const [settingValue, setSettingValue] = useState('');
  const [reason, setReason] = useState('');
  const [reasonPrompt, setReasonPrompt] = useState<{ title: string; message: string; submit: (reason: string) => Promise<void> } | null>(null);
  const [reasonPromptValue, setReasonPromptValue] = useState('');
  const currency = dashboard?.currency ?? 'INR';

  const reportTimezone = branches.find((branch) => branch.id === branchFilter)?.timezone ?? 'Asia/Kolkata';
  const range = useMemo(() => {
    const today = dateKeyInZone(new Date(), reportTimezone);
    const shiftDate = (dateKey: string, days: number) => {
      const [year, month, day] = dateKey.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day + days));
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    };
    const monthStart = `${today.slice(0, 7)}-01`;
    const previousMonth = shiftDate(monthStart, -1).slice(0, 7) + '-01';
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const monday = shiftDate(today, -((weekday + 6) % 7));
    let startDate = today;
    let endDate = today;
    let throughNow = false;
    if (period === 'yesterday') startDate = endDate = shiftDate(today, -1);
    else if (period === 'week') startDate = monday;
    else if (period === 'month') startDate = monthStart;
    else if (period === 'lastMonth') { startDate = previousMonth; endDate = shiftDate(monthStart, -1); }
    else if (period === 'custom') { startDate = appliedCustomRange?.start ?? ''; endDate = appliedCustomRange?.end ?? ''; }
    else throughNow = true;
    if (!validDateKey(startDate) || !validDateKey(endDate) || startDate > endDate) return null;
    const start = dateTimeInZone(startDate, '00:00', reportTimezone);
    const end = throughNow ? new Date() : new Date(dateTimeInZone(shiftDate(endDate, 1), '00:00', reportTimezone).getTime() - 1);
    return { start: start.toISOString(), end: end.toISOString() };
  }, [period, appliedCustomRange, reportTimezone]);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const branchQuery = branchFilter === 'all' ? '' : `&branchIds=${encodeURIComponent(branchFilter)}`;
      if (mode === 'Overview') {
        if (!range) throw new Error('Choose a valid start and end date for this report.');
        const [summary, branchData] = await Promise.all([
          apiRequest<any>(`/api/admin/dashboard?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}&timezone=${encodeURIComponent(reportTimezone)}${branchQuery}`),
          apiRequest<any>('/api/admin/branches?limit=100'),
        ]);
        setDashboard(summary); setBranches(branchData?.items ?? []);
      } else if (mode === 'Branches') {
        const [branchData, userData] = await Promise.all([apiRequest<any>('/api/admin/branches?limit=100'), apiRequest<any>('/api/admin/users?limit=100')]);
        setBranches(branchData?.items ?? []); setEmployees(userData?.items ?? []);
      } else if (mode === 'Employees') {
        const [userData, branchData] = await Promise.all([apiRequest<any>('/api/admin/users?limit=100'), apiRequest<any>('/api/admin/branches?limit=100')]);
        setEmployees(userData?.items ?? []); setBranches(branchData?.items ?? []);
      } else if (mode === 'Finance') {
        if (!range) throw new Error('Choose a valid start and end date for this report.');
        const expenseParams = new URLSearchParams({ start: range.start, end: range.end, limit: '100' });
        if (branchFilter !== 'all') expenseParams.set('branchId', branchFilter);
        const [summary, financeData, branchData] = await Promise.all([
          apiRequest<any>(`/api/admin/dashboard?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}&timezone=${encodeURIComponent(reportTimezone)}${branchQuery}`),
          apiRequest<any>(`/api/admin/finance/summary?start=${encodeURIComponent(range.start)}&end=${encodeURIComponent(range.end)}${branchFilter === 'all' ? '' : `&branchIds=${encodeURIComponent(branchFilter)}`}`),
          Promise.all([apiRequest<any>('/api/admin/branches?limit=100'), apiRequest<any>(`/api/admin/expenses?${expenseParams.toString()}`)]),
        ]);
        setDashboard(summary); setFinance(financeData); setBranches(branchData[0]?.items ?? []); setExpenses(branchData[1]?.items ?? []);
      } else if (mode === 'Payroll') {
        const branchParam = branchFilter === 'all' ? '' : `?branchId=${encodeURIComponent(branchFilter)}`;
        const [payrollData, branchData, userData] = await Promise.all([
          apiRequest<any>(`/api/admin/payroll${branchParam}`),
          apiRequest<any>('/api/admin/branches?limit=100'),
          apiRequest<any>(`/api/admin/users?limit=100${branchFilter === 'all' ? '' : `&branchId=${encodeURIComponent(branchFilter)}`}`),
        ]);
        setPayrollRecords(payrollData?.items ?? []); setBranches(branchData?.items ?? []); setEmployees(userData?.items ?? []);
      } else if (mode === 'Refunds') {
        const branchData = branches.length ? { items: branches } : await apiRequest<any>('/api/admin/branches?limit=100');
        const targets = branchData.items.filter((branch: any) => branchFilter === 'all' || branch.id === branchFilter);
        const responses = await Promise.all(targets.map((branch: any) => apiRequest<any>(`/api/operations/${encodeURIComponent(branch.id)}/refunds`)));
        setBranches(branchData.items);
        setRefundRecords(responses.flatMap((data: any, index: number) => (data?.refunds ?? []).map((refund: any) => ({ ...refund, shopId: targets[index].id }))).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
        setRefundPayments(responses.flatMap((data: any, index: number) => (data?.payments ?? []).map((payment: any) => ({ ...payment, shopId: targets[index].id }))));
      } else {
        const [healthData, auditData, entityData, permissionData, settingData] = await Promise.all([
          apiRequest<any>('/api/admin/system-health'), apiRequest<any>('/api/admin/audit-logs?limit=20'),
          apiRequest<any>('/api/admin/explorer'), apiRequest<any>('/api/admin/permissions'), apiRequest<any>('/api/admin/settings'),
        ]);
        setHealth(healthData); setAudit(auditData?.items ?? []); setEntities(entityData ?? []); setPermissions(permissionData ?? []); setSettings(settingData ?? []);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load admin data'); }
    finally { setLoading(false); }
  }, [mode, range, branchFilter, reportTimezone]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (mode !== 'More') return;
    const params = new URLSearchParams({ limit: '25', q: explorerQuery });
    void apiRequest<any>(`/api/admin/explorer/${entity}?${params}`).then((data) => setExplorer(data?.items ?? [])).catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to load records'));
  }, [mode, entity, explorerQuery]);

  function openBranch(branch?: any) {
    setEditing(branch ?? null);
    setForm({ code: branch?.code ?? '', name: branch?.name ?? '', address: branch?.address ?? '', phone: branch?.phone ?? '', timezone: branch?.timezone ?? 'Asia/Kolkata' });
    setModal('branch'); setError(null);
  }
  function openEmployee(employee?: any) {
    const shopIds = employee ? [...(employee.managerAssignments ?? []), ...(employee.employeeAssignments ?? [])].map((assignment: any) => assignment.shopId) : [];
    setEditing(employee ?? null); setSelectedShops(shopIds);
    setForm({ fullName: employee?.fullName ?? '', email: employee?.email ?? '', phone: employee?.phone ?? '', role: employee?.role?.name ?? 'WAITER', password: '', status: employee?.status ?? 'ACTIVE' });
    setModal('employee'); setError(null);
  }
  function setField(key: string, value: string) { setForm((current) => ({ ...current, [key]: value })); }
  function setPayrollField(key: keyof typeof payrollForm, value: string) { setPayrollForm((current) => ({ ...current, [key]: value })); }
  function setExpenseField(key: keyof typeof expenseForm, value: string) { setExpenseForm((current) => ({ ...current, [key]: value })); }
  function selectPeriod(value: typeof period) {
    if (value === 'custom') {
      const today = dateKeyInZone(new Date(), reportTimezone);
      setCustomStart((current) => current || today);
      setCustomEnd((current) => current || today);
      setAppliedCustomRange((current) => current ?? { start: today, end: today });
    }
    setPeriod(value);
  }
  function askReason(title: string, message: string, submit: (reason: string) => Promise<void>) { setReasonPromptValue(''); setReasonPrompt({ title, message, submit }); }
  async function confirmReason() {
    const input = reasonPromptValue.trim();
    if (input.length < 3) { setError('Enter a reason with at least three characters'); return; }
    const action = reasonPrompt?.submit;
    setReasonPrompt(null);
    if (action) await action(input);
  }

  async function saveBranch() {
    if (!form.name?.trim() || !form.code?.trim()) { setError('Enter the branch code and name'); return; }
    setSaving(true); setError(null);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, value]) => value.trim() !== ''));
      await apiRequest(editing ? `/api/admin/branches/${editing.id}` : '/api/admin/branches', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) }, true);
      setModal(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Branch could not be saved'); }
    finally { setSaving(false); }
  }

  async function archiveBranch(branch: any) {
    const restore = !branch.active;
    Alert.alert(restore ? 'Restore branch?' : 'Archive branch?', restore ? `Restore ${branch.name}.` : `Archive ${branch.name}? The server will block this if operations are unresolved.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: restore ? 'Restore' : 'Archive', style: restore ? 'default' : 'destructive', onPress: () => {
        askReason('Audit reason', 'Enter a reason for this branch change.', async (value) => {
          setSaving(true); setError(null);
          try { await apiRequest(`/api/admin/branches/${branch.id}/archive`, { method: 'POST', body: JSON.stringify({ active: restore, reason: value.trim() }) }, true); await load(); }
          catch (cause) { setError(cause instanceof Error ? cause.message : 'Branch status could not be changed'); }
          finally { setSaving(false); }
        });
      } },
    ]);
  }

  async function saveEmployee() {
    if (!form.fullName?.trim() || !form.email?.trim()) { setError('Enter the employee name and email'); return; }
    if (!editing && (form.password?.length ?? 0) < 12) { setError('Set an initial password with at least 12 characters'); return; }
    if (form.role !== 'MANAGER' && form.role !== 'ADMIN' && selectedShops.length !== 1) { setError('Select exactly one branch for this role'); return; }
    if (form.role === 'MANAGER' && selectedShops.length < 1) { setError('Select at least one branch for this manager'); return; }
    setSaving(true); setError(null);
    const body: any = { fullName: form.fullName.trim(), email: form.email.trim(), phone: form.phone.trim() || undefined, role: form.role, shopIds: form.role === 'ADMIN' ? [] : selectedShops, status: form.status, reason: 'Admin mobile user management' };
    if (!editing) { body.password = form.password; body.forcePasswordChange = true; }
    try {
      await apiRequest(editing ? `/api/admin/users/${editing.id}` : '/api/admin/users', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) }, true);
      setModal(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Employee could not be saved'); }
    finally { setSaving(false); }
  }

  function revokeSessions(employee: any) {
    Alert.alert('Revoke active sessions?', `Sign ${employee.fullName} out on all devices?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Revoke sessions', style: 'destructive', onPress: () => askReason('Audit reason', 'Enter a reason for revoking sessions.', async (value) => {
        try { await apiRequest(`/api/admin/users/${employee.id}/revoke-sessions`, { method: 'POST', body: JSON.stringify({ reason: value.trim() }) }, true); await load(); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'Sessions could not be revoked'); }
      }) },
    ]);
  }

  async function updatePermission(permission: any) {
    askReason('Reason for access change', `Change ${permission.roleName} · ${permission.module} · ${permission.action}?`, async (value) => {
      setSaving(true); setError(null);
      try {
        await apiRequest('/api/admin/permissions', { method: 'PUT', body: JSON.stringify({ roleName: permission.roleName, module: permission.module, action: permission.action, allowed: !permission.allowed, reason: value.trim() }) }, true);
        await load();
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'Permission could not be updated'); }
      finally { setSaving(false); }
    });
  }

  function editSetting(setting: any) { setSettingKey(setting.key); setSettingValue(JSON.stringify(setting.value)); setReason(''); setError(null); }
  async function saveSetting() {
    if (!settingKey || reason.trim().length < 3) { setError('Enter a reason for this setting change'); return; }
    let value: unknown;
    try { value = JSON.parse(settingValue); } catch { setError('Enter valid JSON for this setting'); return; }
    setSaving(true); setError(null);
    try { await apiRequest(`/api/admin/settings/${encodeURIComponent(settingKey)}`, { method: 'PUT', body: JSON.stringify({ value, reason: reason.trim() }) }, true); setSettingKey(null); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Setting could not be saved'); }
    finally { setSaving(false); }
  }

  async function createPayroll() {
    if (!payrollForm.shopId || !payrollForm.userId || !validDateKey(payrollForm.periodStart) || !validDateKey(payrollForm.periodEnd) || payrollForm.periodStart > payrollForm.periodEnd || !payrollForm.baseSalary.trim()) {
      setError('Select a branch and employee, enter valid period dates, and provide base salary.'); return;
    }
    setSaving(true); setError(null);
    try {
      const payrollTimezone = branches.find((branch) => branch.id === payrollForm.shopId)?.timezone ?? 'Asia/Kolkata';
      const periodStart = dateTimeInZone(payrollForm.periodStart, '00:00', payrollTimezone);
      const periodEnd = new Date(dateTimeInZone(new Date(Date.parse(`${payrollForm.periodEnd}T00:00:00Z`) + 86400000).toISOString().slice(0, 10), '00:00', payrollTimezone).getTime() - 1);
      await apiRequest('/api/admin/payroll', { method: 'POST', body: JSON.stringify({ ...payrollForm, periodStart: periodStart.toISOString(), periodEnd: periodEnd.toISOString() }) }, true);
      setPayrollForm((current) => ({ ...current, userId: '', baseSalary: '', overtime: '0', allowance: '0', bonus: '0', deduction: '0' }));
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Payroll could not be created'); }
    finally { setSaving(false); }
  }

  function transitionPayroll(record: any, action: 'approve' | 'pay') {
    askReason(action === 'approve' ? 'Approve payroll' : 'Record payroll payment', `Confirm ${action} for ${record.userId} · ${money(record.netPay, currency)}?`, async (value) => {
      setSaving(true); setError(null);
      try { await apiRequest(`/api/admin/payroll/${record.id}/${action}`, { method: 'POST', body: JSON.stringify({ reason: value.trim() }) }, true); await load(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Payroll status could not be changed'); }
      finally { setSaving(false); }
    });
  }

  function openRefundReview(refund: any, decision: 'APPROVED' | 'REJECTED') {
    const payment = refundPayments.find((item) => item.id === refund.paymentId);
    const methods = payment?.methodCode === 'SPLIT' ? (payment.splitPayments ?? []).map((item: any) => item.methodCode) : [payment?.methodCode];
    const eligible = [...new Set(methods.filter((method: any) => ['CASH', 'UPI', 'CARD', 'OTHER'].includes(method)))];
    setRefundPayoutMethod(String(eligible[0] ?? 'CASH')); setRefundPayoutReference(''); setRefundReason(''); setRefundDecision(decision); setRefundReview(refund); setError(null);
  }

  async function submitRefundReview() {
    if (refundReason.trim().length < 3) { setError('Enter a reason with at least three characters.'); return; }
    const payment = refundPayments.find((item) => item.id === refundReview?.paymentId);
    const eligible = payment?.methodCode === 'SPLIT' ? (payment.splitPayments ?? []).map((item: any) => item.methodCode) : [payment?.methodCode];
    if (refundDecision === 'APPROVED' && !eligible.includes(refundPayoutMethod)) { setError('Choose an original payment tender for this refund.'); return; }
    if (refundDecision === 'APPROVED' && ['UPI', 'CARD'].includes(refundPayoutMethod) && !refundPayoutReference.trim()) { setError('Enter the manual refund payout reference.'); return; }
    setSaving(true); setError(null);
    try {
      const body = refundDecision === 'REJECTED' ? { decision: refundDecision, reason: refundReason.trim() } : { decision: refundDecision, reason: refundReason.trim(), payoutMethod: refundPayoutMethod, payoutReference: refundPayoutReference.trim() || undefined };
      await apiRequest(`/api/operations/${encodeURIComponent(refundReview.shopId)}/refunds/${encodeURIComponent(refundReview.id)}/approve`, { method: 'POST', body: JSON.stringify(body) }, true);
      setRefundReview(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Refund review could not be recorded'); }
    finally { setSaving(false); }
  }

  async function createExpense() {
    if (expenseForm.category.trim().length < 2 || !validDateKey(expenseForm.expenseDate) || !expenseForm.amount.trim()) { setError('Enter an expense category, amount, and valid date.'); return; }
    setSaving(true); setError(null);
    try {
      const zone = branches.find((branch) => branch.id === expenseForm.shopId)?.timezone ?? 'Asia/Kolkata';
      const body = { ...expenseForm, shopId: expenseForm.shopId || undefined, category: expenseForm.category.trim(), amount: expenseForm.amount.trim(), expenseDate: dateTimeInZone(expenseForm.expenseDate, '12:00', zone).toISOString(), vendorName: expenseForm.vendorName.trim() || undefined, notes: expenseForm.notes.trim() || undefined, reason: expenseForm.reason.trim() || undefined, paymentMethod: expenseForm.paymentStatus === 'PAID' ? expenseForm.paymentMethod : undefined };
      await apiRequest('/api/admin/expenses', { method: 'POST', body: JSON.stringify(body) }, true);
      setExpenseForm((current) => ({ ...current, category: '', amount: '', vendorName: '', notes: '', reason: '' })); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Expense could not be recorded'); }
    finally { setSaving(false); }
  }

  function approveExpense(expense: any) {
    askReason('Approve expense', `Approve ${expense.category} · ${money(expense.amount, currency)}?`, async (value) => {
      setSaving(true); setError(null);
      try { await apiRequest(`/api/admin/expenses/${expense.id}/approve`, { method: 'POST', body: JSON.stringify({ reason: value.trim() }) }, true); await load(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Expense could not be approved'); }
      finally { setSaving(false); }
    });
  }

  async function settleExpense() {
    if (expenseSettlementReason.trim().length < 5) { setError('Enter an audit reason with at least five characters.'); return; }
    if (['UPI', 'CARD'].includes(expenseSettlementMethod) && !expenseSettlementReference.trim()) { setError('Enter the payment reference.'); return; }
    setSaving(true); setError(null);
    try {
      await apiRequest(`/api/admin/expenses/${expenseSettlement.id}/settle`, { method: 'POST', body: JSON.stringify({ method: expenseSettlementMethod, reference: expenseSettlementReference.trim() || undefined, reason: expenseSettlementReason.trim() }) }, true);
      setExpenseSettlement(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Expense settlement could not be recorded'); }
    finally { setSaving(false); }
  }

  if (loading && !dashboard && !branches.length && !employees.length && !health) return <SafeAreaView style={styles.center}><ActivityIndicator color={colors.primary}/><Text style={styles.muted}>Loading admin workspace…</Text></SafeAreaView>;
  const filteredEmployees = employees.filter((employee) => `${employee.fullName} ${employee.email} ${employee.role?.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const payrollCandidates = employees.filter((employee) => employee.status === 'ACTIVE' && employee.role?.name !== 'ADMIN' && [...(employee.employeeAssignments ?? []), ...(employee.managerAssignments ?? [])].some((assignment: any) => assignment.shopId === payrollForm.shopId));
  const branchName = (id: string) => branches.find((branch) => branch.id === id)?.name ?? id;
  const branchFilterUI = <View style={styles.filterRow}><FilterChip label="All branches" active={branchFilter === 'all'} onPress={() => setBranchFilter('all')}/>{branches.filter((branch) => branch.active).map((branch) => <FilterChip key={branch.id} label={branch.name} active={branchFilter === branch.id} onPress={() => setBranchFilter(branch.id)}/>)}</View>;

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()}/> }>
      <View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.eyebrow}>RESTAURANTOS · ADMIN</Text><Text style={styles.heading}>{title}</Text><Text style={styles.muted}>Owner control centre · Live business data</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={() => void logout()} style={styles.profile}><Text style={styles.profileText}>{user?.name?.[0] ?? 'A'}</Text></Pressable></View>
      {!!error ? <Text style={styles.error}>{error}</Text> : null}

      {mode === 'Overview' || mode === 'Finance' ? <><View style={styles.row}><Text style={styles.sectionTitle}>{mode === 'Overview' ? 'Business pulse' : 'Report period'}</Text></View><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.periodSwitch}>{([['today','Today'],['yesterday','Yesterday'],['week','This week'],['month','This month'],['lastMonth','Last month'],['custom','Custom']] as const).map(([value,label]) => <FilterChip key={value} label={label} active={period === value} onPress={() => selectPeriod(value)}/>)}</ScrollView>{period === 'custom' ? <View style={styles.customRange}><TextInput accessibilityLabel="Report start date" value={customStart} onChangeText={setCustomStart} placeholder="Start date · YYYY-MM-DD" autoCapitalize="none" style={styles.input}/><TextInput accessibilityLabel="Report end date" value={customEnd} onChangeText={setCustomEnd} placeholder="End date · YYYY-MM-DD" autoCapitalize="none" style={styles.input}/><Pressable onPress={() => { if (!validDateKey(customStart) || !validDateKey(customEnd) || customStart > customEnd) { setError('Enter valid dates in YYYY-MM-DD order.'); return; } setError(null); setAppliedCustomRange({ start: customStart, end: customEnd }); }} style={styles.primarySmall}><Text style={styles.primaryText}>Apply date range</Text></Pressable></View> : null}<Text style={styles.muted}>Reporting timezone: {reportTimezone}{branchFilter === 'all' ? ' · business default' : ''}</Text>{branchFilterUI}
        {mode === 'Overview' ? <><View style={styles.metricGrid}><Metric label="Gross sales" value={money(dashboard?.sales?.grossSales, currency)} detail="Recognized orders"/><Metric label="Collections" value={money(dashboard?.sales?.collections, currency)} detail="Payments received"/><Metric label="Net profit" value={money(dashboard?.accounting?.sales?.netProfit, currency)} detail={`${dashboard?.accounting?.sales?.margin ?? '—'}% margin`}/><Metric label="Open branches" value={`${dashboard?.branches?.open ?? 0}/${dashboard?.branches?.total ?? 0}`} detail={`${dashboard?.branches?.active ?? 0} active`}/><Metric label="Employees" value={dashboard?.employees?.active ?? 0} detail={`${dashboard?.employees?.total ?? 0} total`}/><Metric label="Orders pending" value={dashboard?.orders?.pending ?? 0} detail={`${dashboard?.orders?.total ?? 0} in period`}/><Metric label="Low stock items" value={dashboard?.inventory?.lowStock ?? 0} detail={`${dashboard?.inventory?.items ?? 0} tracked`}/><Metric label="Tasks overdue" value={dashboard?.tasks?.overdue ?? 0} detail={`${dashboard?.tasks?.pending ?? 0} unfinished`}/></View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Branch performance</Text>{branches.filter((branch) => branchFilter === 'all' || branch.id === branchFilter).map((branch) => <View key={branch.id} style={styles.line}><View style={{ flex: 1 }}><Text style={styles.bodyText}>{branch.name}</Text><Text style={styles.muted}>{branch.active ? branch.isOpen ? 'Active · Open' : 'Active · Closed' : 'Archived'}</Text></View><Text style={styles.status}>{branch.managerAssignments?.[0]?.user?.fullName ?? 'No manager assigned'}</Text></View>)}{!branches.length ? <Text style={styles.muted}>No branches are configured.</Text> : null}</View>
          <View style={styles.card}><Text style={styles.sectionTitle}>Operational attention</Text><View style={styles.line}><Text style={styles.bodyText}>Low stock</Text><Text style={styles.status}>{dashboard?.inventory?.lowStock ?? 0}</Text></View><View style={styles.line}><Text style={styles.bodyText}>Pending orders</Text><Text style={styles.status}>{dashboard?.orders?.pending ?? 0}</Text></View><View style={styles.line}><Text style={styles.bodyText}>Pending tasks</Text><Text style={styles.status}>{dashboard?.tasks?.pending ?? 0}</Text></View><View style={styles.line}><Text style={styles.bodyText}>Audit events</Text><Text style={styles.status}>{dashboard?.auditCount ?? 0}</Text></View></View>
        </> : <><View style={styles.metricGrid}><Metric label="Gross sales" value={money(finance?.sales?.grossSales, currency)} detail="Accrual sales"/><Metric label="Cash receipts" value={money(finance?.cash?.receipts, currency)} detail="Recorded payments"/><Metric label="Net profit" value={money(finance?.sales?.netProfit, currency)} detail={`${finance?.sales?.margin ?? '—'}% margin`}/><Metric label="Stock value" value={money(finance?.stock?.currentKnownValue, currency)} detail={`${finance?.stock?.unknownItems ?? 0} unknown values`}/><Metric label="Purchases" value={money(dashboard?.expenses?.purchases, currency)} detail="Approved purchases"/><Metric label="Payroll" value={money(dashboard?.expenses?.payroll, currency)} detail="Paid payroll"/></View><View style={styles.card}><Text style={styles.sectionTitle}>Financial coverage</Text><Text style={styles.muted}>Based on recorded accounting entries for this period. Missing sale costs: {finance?.coverage?.unresolvedCosts ?? '—'} · Unpriced waste: {finance?.coverage?.unpricedWaste ?? '—'} · Legacy collections: {finance?.coverage?.legacyCollections ?? '—'}.</Text><View style={styles.line}><Text style={styles.bodyText}>Journal balanced</Text><Text style={styles.status}>{finance?.reconciliation?.balanced ? 'Yes' : 'Needs review'}</Text></View></View><View style={styles.card}><Text style={styles.sectionTitle}>Collections by method</Text>{(dashboard?.payments?.byMethod ?? []).map((row: any) => <View key={row.method} style={styles.line}><Text style={styles.bodyText}>{titleCase(row.method)}</Text><Text style={styles.status}>{money(row.amount, currency)}</Text></View>)}{!dashboard?.payments?.byMethod?.length ? <Text style={styles.muted}>No collected payments in this period.</Text> : null}</View></>}
      </> : null}

      {mode === 'Finance' ? <>
        <View style={styles.card}><Text style={styles.sectionTitle}>Record expense</Text><Text style={styles.fieldLabel}>Branch scope</Text><View style={styles.filterRow}><FilterChip label="Corporate / unassigned" active={!expenseForm.shopId} onPress={() => setExpenseForm((current) => ({ ...current, shopId: '', expenseDate: dateKeyInZone(new Date(), 'Asia/Kolkata') }))}/>{branches.filter((branch) => branch.active).map((branch) => <FilterChip key={branch.id} label={branch.name} active={expenseForm.shopId === branch.id} onPress={() => setExpenseForm((current) => ({ ...current, shopId: branch.id, expenseDate: current.shopId === branch.id ? current.expenseDate : dateKeyInZone(new Date(), branch.timezone ?? 'Asia/Kolkata') }))}/>)}</View>
          <Field label="Category" value={expenseForm.category} onChange={(value) => setExpenseField('category', value)}/><Field label="Amount" value={expenseForm.amount} onChange={(value) => setExpenseField('amount', value)} keyboard="decimal-pad"/><Field label="Expense date · YYYY-MM-DD" value={expenseForm.expenseDate} onChange={(value) => setExpenseField('expenseDate', value)}/><Field label="Vendor (optional)" value={expenseForm.vendorName} onChange={(value) => setExpenseField('vendorName', value)}/><Field label="Notes" value={expenseForm.notes} onChange={(value) => setExpenseField('notes', value)}/><Text style={styles.fieldLabel}>Initial payment state</Text><View style={styles.filterRow}><FilterChip label="Unpaid" active={expenseForm.paymentStatus === 'UNPAID'} onPress={() => setExpenseField('paymentStatus', 'UNPAID')}/><FilterChip label="Paid" active={expenseForm.paymentStatus === 'PAID'} onPress={() => setExpenseField('paymentStatus', 'PAID')}/></View>{expenseForm.paymentStatus === 'PAID' ? <><Text style={styles.fieldLabel}>Payment method</Text><View style={styles.filterRow}>{['CASH','UPI','CARD','OTHER'].map((method) => <FilterChip key={method} label={titleCase(method)} active={expenseForm.paymentMethod === method} onPress={() => setExpenseField('paymentMethod', method)}/>)}</View></> : null}<Field label="Creation reason (optional)" value={expenseForm.reason} onChange={(value) => setExpenseField('reason', value)}/><Pressable disabled={saving} onPress={() => void createExpense()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Submit expense for approval'}</Text></Pressable>
        </View>
        <Text style={styles.sectionTitle}>Expenses in selected report period · {expenses.length}</Text>{expenses.map((expense) => <View key={expense.id} style={styles.card}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{expense.category} · {money(expense.amount, currency)}</Text><Text style={styles.muted}>{expense.shopId ? branchName(expense.shopId) : 'Corporate'} · {new Date(expense.expenseDate).toLocaleDateString('en-IN')}{expense.vendorName ? ` · ${expense.vendorName}` : ''}</Text></View><Text style={[styles.statusBadge, expense.status === 'APPROVED' ? styles.good : expense.status === 'PENDING' ? styles.warn : null]}>{titleCase(expense.status)}</Text></View><Text style={styles.muted}>Payment: {titleCase(expense.paymentStatus)}{expense.paymentMethod ? ` · ${titleCase(expense.paymentMethod)}` : ''}</Text>{expense.notes ? <Text style={styles.bodyText}>{expense.notes}</Text> : null}{expense.status === 'PENDING' ? <Pressable disabled={saving} onPress={() => approveExpense(expense)} style={styles.primaryButton}><Text style={styles.primaryText}>Approve with audit reason</Text></Pressable> : expense.status === 'APPROVED' && expense.paymentStatus === 'UNPAID' ? <Pressable disabled={saving} onPress={() => { setExpenseSettlement(expense); setExpenseSettlementMethod('CASH'); setExpenseSettlementReference(''); setExpenseSettlementReason(''); setError(null); }} style={styles.primaryButton}><Text style={styles.primaryText}>Record payment</Text></Pressable> : null}</View>)}{!expenses.length ? <Empty label="No expenses were recorded in this reporting period."/> : null}
      </> : null}

      {mode === 'Branches' ? <><Pressable onPress={() => openBranch()} style={styles.primaryButton}><Text style={styles.primaryText}>＋ Add branch</Text></Pressable><Text style={styles.sectionTitle}>All branches · {branches.length}</Text>{branches.map((branch) => <View key={branch.id} style={styles.card}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{branch.name}</Text><Text style={styles.muted}>{branch.code} · {branch.timezone}</Text></View><Text style={[styles.statusBadge, branch.active ? styles.good : styles.warn]}>{branch.active ? branch.isOpen ? 'Active · Open' : 'Active · Closed' : 'Archived'}</Text></View><Text style={styles.muted}>{branch.address || 'No address'} · {branch.phone || 'No phone'}</Text><Text style={styles.muted}>Managers: {branch.managerAssignments?.map((entry: any) => entry.user?.fullName).join(', ') || 'None assigned'}</Text><View style={styles.actionRow}><Pressable onPress={() => openBranch(branch)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Edit details</Text></Pressable><Pressable disabled={saving} onPress={() => archiveBranch(branch)} style={styles.secondaryButton}><Text style={styles.secondaryText}>{branch.active ? 'Archive' : 'Restore'}</Text></Pressable></View></View>)}{!branches.length ? <Empty label="No branches configured yet."/> : null}</> : null}

      {mode === 'Employees' ? <><Pressable onPress={() => openEmployee()} style={styles.primaryButton}><Text style={styles.primaryText}>＋ Add employee</Text></Pressable><TextInput value={search} onChangeText={setSearch} placeholder="Search name, email, or role" style={styles.input}/><Text style={styles.sectionTitle}>Team · {filteredEmployees.length}</Text>{filteredEmployees.map((employee) => { const employeeShops = [...(employee.managerAssignments ?? []), ...(employee.employeeAssignments ?? [])]; return <View key={employee.id} style={styles.card}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{employee.fullName}</Text><Text style={styles.muted}>{employee.email} · {employee.phone || 'No phone'}</Text></View><Text style={[styles.statusBadge, employee.status === 'ACTIVE' ? styles.good : styles.warn]}>{employee.status}</Text></View><Text style={styles.muted}>{employee.role?.name} · {employeeShops.map((entry: any) => entry.shop?.name ?? branchName(entry.shopId)).join(', ') || (employee.role?.name === 'ADMIN' ? 'All business' : 'No branch assigned')}</Text><View style={styles.actionRow}><Pressable onPress={() => openEmployee(employee)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Edit</Text></Pressable><Pressable onPress={() => revokeSessions(employee)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Revoke sessions</Text></Pressable></View>{employee.forcePasswordChange ? <Text style={styles.warnText}>Password change required at next login</Text> : null}</View>; })}{!filteredEmployees.length ? <Empty label="No employees match this search."/> : null}</> : null}

      {mode === 'Payroll' ? <>
        <Text style={styles.sectionTitle}>Create payroll record</Text>
        <View style={styles.card}><Text style={styles.fieldLabel}>Branch</Text><View style={styles.filterRow}>{branches.filter((branch) => branch.active).map((branch) => <FilterChip key={branch.id} label={branch.name} active={payrollForm.shopId === branch.id} onPress={() => setPayrollForm((current) => ({ ...current, shopId: branch.id, userId: '' }))}/>)}</View>
          {!payrollForm.shopId ? <Text style={styles.muted}>Choose the employee’s assigned branch first.</Text> : <><Text style={styles.fieldLabel}>Employee</Text><View style={styles.filterRow}>{payrollCandidates.map((employee) => <FilterChip key={employee.id} label={employee.fullName} active={payrollForm.userId === employee.id} onPress={() => setPayrollField('userId', employee.id)}/>)}</View>{!payrollCandidates.length ? <Text style={styles.muted}>No active employees are assigned to this branch.</Text> : null}</>}
          <Field label="Period start · YYYY-MM-DD" value={payrollForm.periodStart} onChange={(value) => setPayrollField('periodStart', value)}/><Field label="Period end · YYYY-MM-DD" value={payrollForm.periodEnd} onChange={(value) => setPayrollField('periodEnd', value)}/>
          <View style={styles.payrollAmounts}><Field label="Base salary" value={payrollForm.baseSalary} onChange={(value) => setPayrollField('baseSalary', value)} keyboard="decimal-pad"/><Field label="Overtime" value={payrollForm.overtime} onChange={(value) => setPayrollField('overtime', value)} keyboard="decimal-pad"/><Field label="Allowance" value={payrollForm.allowance} onChange={(value) => setPayrollField('allowance', value)} keyboard="decimal-pad"/><Field label="Bonus" value={payrollForm.bonus} onChange={(value) => setPayrollField('bonus', value)} keyboard="decimal-pad"/><Field label="Deduction" value={payrollForm.deduction} onChange={(value) => setPayrollField('deduction', value)} keyboard="decimal-pad"/></View>
          <Pressable disabled={saving} onPress={() => void createPayroll()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Create draft payroll'}</Text></Pressable>
        </View>
        <Text style={styles.sectionTitle}>Payroll records · {payrollRecords.length}</Text>{payrollRecords.map((record) => { const employee = employees.find((person) => person.id === record.userId); return <View key={record.id} style={styles.card}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{record.user?.fullName ?? employee?.fullName ?? record.userId}</Text><Text style={styles.muted}>{record.shop?.name ?? branchName(record.shopId)} · {new Date(record.periodStart).toLocaleDateString('en-IN')} – {new Date(record.periodEnd).toLocaleDateString('en-IN')}</Text></View><Text style={[styles.statusBadge, record.status === 'PAID' ? styles.good : record.status === 'DRAFT' ? styles.warn : null]}>{titleCase(record.status)}</Text></View><View style={styles.line}><Text style={styles.bodyText}>Net pay</Text><Text style={styles.status}>{money(record.netPay, currency)}</Text></View>{record.status === 'DRAFT' ? <Pressable disabled={saving} onPress={() => transitionPayroll(record, 'approve')} style={styles.primaryButton}><Text style={styles.primaryText}>Approve with audit reason</Text></Pressable> : record.status === 'APPROVED' ? <Pressable disabled={saving} onPress={() => transitionPayroll(record, 'pay')} style={styles.primaryButton}><Text style={styles.primaryText}>Record payment with audit reason</Text></Pressable> : null}</View>; })}{!payrollRecords.length ? <Empty label="No payroll records match this branch filter."/> : null}
      </> : null}

      {mode === 'Refunds' ? <>
        <Text style={styles.sectionTitle}>Branch scope</Text><View style={styles.filterRow}><FilterChip label="All branches" active={branchFilter === 'all'} onPress={() => setBranchFilter('all')}/>{branches.map((branch) => <FilterChip key={branch.id} label={`${branch.name}${branch.active ? '' : ' · Archived'}`} active={branchFilter === branch.id} onPress={() => setBranchFilter(branch.id)}/>)}</View>
        <Text style={styles.sectionTitle}>Refund requests · {refundRecords.length}</Text>
        {refundRecords.map((refund) => {
          const payment = refundPayments.find((item) => item.id === refund.paymentId);
          return <View key={refund.id} style={styles.card}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.cardTitle}>{money(refund.amount, currency)} · {payment?.order?.orderNumber ?? refund.paymentId}</Text><Text style={styles.muted}>{branchName(refund.shopId)} · {new Date(refund.createdAt).toLocaleString('en-IN')} · {payment?.methodCode ?? 'Payment details unavailable'}</Text></View><Text style={[styles.statusBadge, refund.status === 'APPROVED' ? styles.good : refund.status === 'PENDING' ? styles.warn : null]}>{titleCase(refund.status)}</Text></View><Text style={styles.bodyText}>{refund.reason}</Text>{refund.status === 'PENDING' ? <View style={styles.actionRow}><Pressable disabled={saving} onPress={() => openRefundReview(refund, 'APPROVED')} style={styles.primarySmall}><Text style={styles.primaryText}>Review & approve</Text></Pressable><Pressable disabled={saving} onPress={() => openRefundReview(refund, 'REJECTED')} style={styles.secondaryButton}><Text style={styles.secondaryText}>Reject</Text></Pressable></View> : <Text style={styles.muted}>{refund.payoutMethod ? `Paid manually by ${titleCase(refund.payoutMethod)}${refund.payoutReference ? ` · ${refund.payoutReference}` : ''}` : refund.status === 'REJECTED' ? 'Request rejected' : ''}</Text>}</View>;
        })}
        {!refundRecords.length ? <Empty label="No refund requests are recorded for this branch scope."/> : null}
      </> : null}

      {mode === 'More' ? <>
        <View style={styles.card}><Text style={styles.sectionTitle}>System health</Text><View style={styles.healthRow}><Text style={styles.bodyText}>Backend · {health?.backend ?? '—'}</Text><Text style={styles.statusBadge}>{health?.database ?? 'Loading'}</Text></View><View style={styles.line}><Text style={styles.muted}>Database latency</Text><Text style={styles.status}>{health?.databaseLatencyMs ?? '—'} ms</Text></View><View style={styles.line}><Text style={styles.muted}>Active sessions</Text><Text style={styles.status}>{health?.activeSessions ?? '—'}</Text></View><View style={styles.line}><Text style={styles.muted}>Pending / stalled events</Text><Text style={styles.status}>{health?.pendingOutboxEvents ?? 0} / {health?.stalledOutboxEvents ?? 0}</Text></View><View style={styles.line}><Text style={styles.muted}>Printer jobs pending / failed</Text><Text style={styles.status}>{health?.pendingPrintJobs ?? 0} / {health?.failedPrintJobs ?? 0}</Text></View><View style={styles.line}><Text style={styles.muted}>Audit events · 24h</Text><Text style={styles.status}>{health?.auditEvents24h ?? 0}</Text></View></View>
        <View style={styles.card}><Text style={styles.sectionTitle}>Business record explorer</Text><ScrollView horizontal contentContainerStyle={styles.filterRow}>{entities.slice(0, 20).map((item) => <FilterChip key={item.id} label={item.title} active={entity === item.id} onPress={() => setEntity(item.id)}/>)}</ScrollView><TextInput value={explorerQuery} onChangeText={setExplorerQuery} placeholder={`Search ${entity}`} style={styles.input}/>{explorer.slice(0, 12).map((record, index) => <View key={String(record.id ?? index)} style={styles.line}><View style={{ flex: 1 }}><Text style={styles.bodyText}>{String(record.name ?? record.fullName ?? record.orderNumber ?? record.invoiceNumber ?? record.title ?? record.id ?? 'Record')}</Text><Text style={styles.muted}>{Object.entries(record).slice(1, 4).map(([key, value]) => `${titleCase(key)}: ${String(value ?? '—')}`).join(' · ')}</Text></View></View>)}{!explorer.length ? <Text style={styles.muted}>No records match these filters.</Text> : null}</View>
        <View style={styles.card}><Text style={styles.sectionTitle}>Access controls</Text>{permissions.slice(0, 24).map((permission) => <Pressable key={permission.id} onPress={() => updatePermission(permission)} style={styles.line}><View style={{ flex: 1 }}><Text style={styles.bodyText}>{permission.roleName} · {permission.module}</Text><Text style={styles.muted}>{permission.action}</Text></View><Text style={[styles.statusBadge, permission.allowed ? styles.good : styles.warn]}>{permission.allowed ? 'Allowed' : 'Blocked'} · Change</Text></Pressable>)}</View>
        <View style={styles.card}><Text style={styles.sectionTitle}>Business settings</Text>{settings.map((setting) => <View key={setting.key} style={styles.line}><View style={{ flex: 1 }}><Text style={styles.bodyText}>{setting.key}</Text><Text numberOfLines={2} style={styles.muted}>{JSON.stringify(setting.value)}</Text></View><Pressable onPress={() => editSetting(setting)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Edit</Text></Pressable></View>)}{settingKey ? <><Text style={styles.bodyText}>Edit {settingKey} value (JSON)</Text><TextInput multiline value={settingValue} onChangeText={setSettingValue} style={[styles.input, styles.jsonInput]}/><TextInput value={reason} onChangeText={setReason} placeholder="Reason for this change" style={styles.input}/><View style={styles.actionRow}><Pressable onPress={() => setSettingKey(null)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Cancel</Text></Pressable><Pressable disabled={saving} onPress={() => void saveSetting()} style={styles.primarySmall}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Save setting'}</Text></Pressable></View></> : null}</View>
        <View style={styles.card}><Text style={styles.sectionTitle}>Recent audit activity</Text>{audit.slice(0, 10).map((entry) => <View key={entry.id} style={styles.line}><View style={{ flex: 1 }}><Text style={styles.bodyText}>{titleCase(entry.action)}</Text><Text style={styles.muted}>{entry.actor?.fullName ?? 'System'} · {entry.shop?.name ?? entry.module} · {new Date(entry.createdAt).toLocaleString('en-IN')}</Text>{entry.reason ? <Text style={styles.muted}>Reason: {entry.reason}</Text> : null}</View></View>)}{!audit.length ? <Text style={styles.muted}>No audit events are available.</Text> : null}</View>
      </> : null}
    </ScrollView>

    <Modal visible={Boolean(modal)} animationType="slide" onRequestClose={() => setModal(null)}>
      <SafeAreaView style={styles.safe} edges={['top']}><ScrollView contentContainerStyle={styles.modalContent}><Pressable onPress={() => setModal(null)} style={styles.back}><Text style={styles.secondaryText}>‹  {mode}</Text></Pressable><Text style={styles.heading}>{modal === 'branch' ? editing ? 'Edit branch' : 'Add branch' : editing ? 'Edit employee' : 'Add employee'}</Text>
        {modal === 'branch' ? <><Field label="Branch code" value={form.code ?? ''} onChange={(value) => setField('code', value)}/><Field label="Branch name" value={form.name ?? ''} onChange={(value) => setField('name', value)}/><Field label="Address" value={form.address ?? ''} onChange={(value) => setField('address', value)}/><Field label="Phone" value={form.phone ?? ''} onChange={(value) => setField('phone', value)} keyboard="phone-pad"/><Field label="Timezone" value={form.timezone ?? ''} onChange={(value) => setField('timezone', value)}/><Pressable disabled={saving} onPress={() => void saveBranch()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Save branch'}</Text></Pressable></> : null}
        {modal === 'employee' ? <><Field label="Full name" value={form.fullName ?? ''} onChange={(value) => setField('fullName', value)}/><Field label={editing ? 'Email · read only' : 'Email'} value={form.email ?? ''} onChange={(value) => setField('email', value)} keyboard="email-address" editable={!editing}/><Field label="Phone" value={form.phone ?? ''} onChange={(value) => setField('phone', value)} keyboard="phone-pad"/><Text style={styles.fieldLabel}>Role</Text><View style={styles.filterRow}>{(editing?.role?.name === 'ADMIN' ? ['ADMIN', ...roles] : roles).map((role) => <FilterChip key={role} label={titleCase(role)} active={form.role === role} onPress={() => setField('role', role)}/>)}</View>{form.role !== 'ADMIN' ? <><Text style={styles.fieldLabel}>Assigned branches {form.role === 'MANAGER' ? '(one or more)' : '(select one)'}</Text><View style={styles.filterRow}>{branches.filter((branch) => branch.active).map((branch) => <FilterChip key={branch.id} label={branch.name} active={selectedShops.includes(branch.id)} onPress={() => setSelectedShops((ids) => ids.includes(branch.id) ? ids.filter((id) => id !== branch.id) : [...ids, branch.id])}/>)}</View></> : null}{!editing ? <Field label="Initial password · 12+ characters" value={form.password ?? ''} onChange={(value) => setField('password', value)} secure/> : <><Text style={styles.fieldLabel}>Status</Text><View style={styles.filterRow}>{['ACTIVE', 'INACTIVE', 'LOCKED'].map((status) => <FilterChip key={status} label={titleCase(status)} active={form.status === status} onPress={() => setField('status', status)}/>)}</View></>}<Pressable disabled={saving} onPress={() => void saveEmployee()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : editing ? 'Save employee' : 'Create employee'}</Text></Pressable></> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView></SafeAreaView>
    </Modal>
    <Modal visible={Boolean(reasonPrompt)} transparent animationType="fade" onRequestClose={() => setReasonPrompt(null)}>
      <View style={styles.promptBackdrop}><View style={styles.promptCard}><Text style={styles.sectionTitle}>{reasonPrompt?.title}</Text><Text style={styles.muted}>{reasonPrompt?.message}</Text><TextInput value={reasonPromptValue} onChangeText={setReasonPromptValue} placeholder="Reason" multiline style={[styles.input, styles.reasonInput]}/><View style={styles.actionRow}><Pressable onPress={() => setReasonPrompt(null)} style={styles.secondaryButton}><Text style={styles.secondaryText}>Cancel</Text></Pressable><Pressable onPress={() => void confirmReason()} style={styles.primarySmall}><Text style={styles.primaryText}>Continue</Text></Pressable></View></View></View>
    </Modal>
    <Modal visible={Boolean(refundReview)} animationType="slide" onRequestClose={() => setRefundReview(null)}>
      <SafeAreaView style={styles.safe} edges={['top']}><ScrollView contentContainerStyle={styles.modalContent}><Pressable onPress={() => setRefundReview(null)} style={styles.back}><Text style={styles.secondaryText}>‹  Refund requests</Text></Pressable><Text style={styles.heading}>{refundDecision === 'APPROVED' ? 'Approve refund' : 'Reject refund'}</Text><Text style={styles.muted}>{refundReview ? `${money(refundReview.amount, currency)} · ${branchName(refundReview.shopId)} · ${refundReview.reason}` : ''}</Text>
        {refundDecision === 'APPROVED' ? <><Text style={styles.fieldLabel}>Manual payout tender</Text><View style={styles.filterRow}>{(() => { const payment = refundPayments.find((item) => item.id === refundReview?.paymentId); const methods = payment?.methodCode === 'SPLIT' ? (payment.splitPayments ?? []).map((item: any) => item.methodCode) : [payment?.methodCode]; return [...new Set(methods.filter((method: any) => ['CASH', 'UPI', 'CARD', 'OTHER'].includes(method)))].map((method: any) => <FilterChip key={method} label={titleCase(method)} active={refundPayoutMethod === method} onPress={() => setRefundPayoutMethod(method)}/>); })()}</View>{['UPI', 'CARD'].includes(refundPayoutMethod) ? <Field label="Manual payout reference" value={refundPayoutReference} onChange={setRefundPayoutReference}/> : null}</> : <Text style={styles.warnText}>Rejecting the request does not change the original payment.</Text>}
        <Field label="Audit reason" value={refundReason} onChange={setRefundReason}/>{error ? <Text style={styles.error}>{error}</Text> : null}<Pressable disabled={saving} onPress={() => void submitRefundReview()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : refundDecision === 'APPROVED' ? 'Record manual refund payout' : 'Confirm rejection'}</Text></Pressable>
      </ScrollView></SafeAreaView>
    </Modal>
    <Modal visible={Boolean(expenseSettlement)} animationType="slide" onRequestClose={() => setExpenseSettlement(null)}>
      <SafeAreaView style={styles.safe} edges={['top']}><ScrollView contentContainerStyle={styles.modalContent}><Pressable onPress={() => setExpenseSettlement(null)} style={styles.back}><Text style={styles.secondaryText}>‹  Expenses</Text></Pressable><Text style={styles.heading}>Settle expense</Text><Text style={styles.muted}>{expenseSettlement ? `${expenseSettlement.category} · ${money(expenseSettlement.amount, currency)}` : ''}</Text><Text style={styles.fieldLabel}>Payment method</Text><View style={styles.filterRow}>{['CASH','UPI','CARD','OTHER'].map((method) => <FilterChip key={method} label={titleCase(method)} active={expenseSettlementMethod === method} onPress={() => setExpenseSettlementMethod(method)}/>)}</View>{['UPI','CARD'].includes(expenseSettlementMethod) ? <Field label="Payment reference" value={expenseSettlementReference} onChange={setExpenseSettlementReference}/> : null}<Field label="Audit reason · at least 5 characters" value={expenseSettlementReason} onChange={setExpenseSettlementReason}/>{error ? <Text style={styles.error}>{error}</Text> : null}<Pressable disabled={saving} onPress={() => void settleExpense()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Record settlement'}</Text></Pressable></ScrollView></SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

function Field({ label, value, onChange, keyboard, secure, editable = true }: { label: string; value: string; onChange: (value: string) => void; keyboard?: 'default' | 'email-address' | 'phone-pad' | 'decimal-pad'; secure?: boolean; editable?: boolean }) {
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput editable={editable} value={value} onChangeText={onChange} keyboardType={keyboard ?? 'default'} autoCapitalize={keyboard === 'email-address' ? 'none' : 'sentences'} secureTextEntry={secure} style={[styles.input, !editable && styles.readOnly]}/></View>;
}
function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]}><Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text></Pressable>;
}
function Metric({ label, value, detail }: { label: string; value: any; detail: string }) {
  return <View style={styles.metric}><Text style={styles.metricLabel}>{label}</Text><Text numberOfLines={1} style={styles.metricValue}>{value}</Text><Text style={styles.muted}>{detail}</Text></View>;
}
function Empty({ label }: { label: string }) { return <View style={styles.card}><Text style={styles.muted}>{label}</Text></View>; }

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:colors.background},center:{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.background},content:{padding:spacing.lg,paddingBottom:40},modalContent:{padding:spacing.lg,paddingBottom:48},header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:18},eyebrow:{fontSize:10,fontWeight:'900',letterSpacing:.7,color:colors.primary},heading:{fontSize:24,fontWeight:'900',color:colors.text,marginTop:3},muted:{fontSize:11,color:colors.muted,marginTop:4},profile:{width:42,height:42,borderRadius:21,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'},profileText:{fontSize:16,fontWeight:'900',color:colors.primary},row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,marginTop:9},sectionTitle:{fontSize:16,fontWeight:'900',color:colors.text},filterRow:{flexDirection:'row',alignItems:'center',gap:7,paddingVertical:8,flexWrap:'wrap'},periodSwitch:{flexDirection:'row',gap:5,paddingVertical:8},customRange:{gap:8},payrollAmounts:{gap:4},chip:{borderWidth:1,borderColor:colors.line,borderRadius:radius.pill,paddingHorizontal:10,paddingVertical:7,backgroundColor:colors.surface},chipActive:{backgroundColor:colors.primary,borderColor:colors.primary},chipText:{fontSize:10,color:colors.text,fontWeight:'700'},chipTextActive:{color:colors.white},metricGrid:{flexDirection:'row',flexWrap:'wrap',gap:9,marginTop:10},metric:{width:'48%',minHeight:105,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:12},metricLabel:{fontSize:11,color:colors.muted,fontWeight:'700'},metricValue:{fontSize:20,color:colors.text,fontWeight:'900',marginTop:7},card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.md,marginTop:10},cardTitle:{fontSize:14,fontWeight:'900',color:colors.text},bodyText:{fontSize:12,fontWeight:'700',color:colors.text},status:{fontSize:11,fontWeight:'800',color:colors.primary},line:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,paddingVertical:10,borderBottomWidth:1,borderBottomColor:colors.line},statusBadge:{fontSize:10,fontWeight:'900',color:colors.text,backgroundColor:colors.primarySoft,paddingHorizontal:8,paddingVertical:5,borderRadius:radius.pill,overflow:'hidden'},good:{color:colors.green,backgroundColor:colors.greenSoft},warn:{color:'#A5570A',backgroundColor:colors.amberSoft},warnText:{fontSize:11,color:'#A5570A',fontWeight:'800',marginTop:8},actionRow:{flexDirection:'row',gap:8,marginTop:10},secondaryButton:{flex:1,minHeight:40,alignItems:'center',justifyContent:'center',backgroundColor:colors.primarySoft,borderRadius:radius.md,paddingHorizontal:8},secondaryText:{fontSize:11,fontWeight:'800',color:colors.primary},back:{paddingVertical:12},primaryButton:{minHeight:46,alignItems:'center',justifyContent:'center',backgroundColor:colors.primary,borderRadius:radius.md,marginVertical:10,paddingHorizontal:14},primarySmall:{minHeight:40,alignItems:'center',justifyContent:'center',backgroundColor:colors.primary,borderRadius:radius.md,paddingHorizontal:14},primaryText:{fontSize:12,fontWeight:'900',color:colors.white},input:{minHeight:44,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:11,color:colors.text,backgroundColor:colors.white,marginTop:5},readOnly:{color:colors.muted,backgroundColor:'#F1F3F2'},jsonInput:{minHeight:100,textAlignVertical:'top'},field:{marginTop:8},fieldLabel:{fontSize:11,fontWeight:'800',color:colors.text,marginTop:11},error:{backgroundColor:colors.redSoft,color:colors.red,padding:10,borderRadius:radius.md,marginVertical:8,fontSize:12},healthRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingVertical:10},promptBackdrop:{flex:1,justifyContent:'center',padding:22,backgroundColor:'#0007'},promptCard:{backgroundColor:colors.surface,borderRadius:radius.lg,padding:18},reasonInput:{minHeight:86,textAlignVertical:'top'},
});
