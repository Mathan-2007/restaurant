import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { colors, radius, spacing } from '../theme/theme';
import { SlideToComplete } from '../components/SlideToComplete';

const roleActions: Record<string, Record<string, string[]>> = {
  MANAGER: { Tasks:['Assign task','Review approvals','Recurring schedules'], Team:['View shifts','Attendance','Task assignments'], Operations:['Kitchen status','Active orders','Inventory alerts','Branch operations'], Profile:['Account','Security','Logout'] },
  CASHIER: { Orders:['New takeaway order','Pending bills','Unpaid invoices'], Billing:['Dine-in requests','Payment confirmation','Partial payments','Refunds'], Alerts:['Payment alerts','Kitchen handoff','Reconciliation'], Profile:['Cash session','Account','Logout'] },
  WAITER: { Tables:['Available','Occupied','Ordering','Preparing','Ready','Billing','Cleaning'], Orders:['Take dine-in order','Pending orders','Ready to serve','Billing requests'], Alerts:['Kitchen ready','Table alerts','Billing updates'], Profile:['Assigned tables','Shifts','Logout'] },
  KITCHEN_STAFF: { Kitchen:['Incoming orders','Preparing','Edited','Ready','Cancelled'], Tasks:['Preparation targets','Remaining food checks','Daily tasks'], Alerts:['New order','Edited order','Cancellation','Task assignments'], Profile:['Shift','Account','Logout'] },
  ADMIN: { Branches:['Create branch','Edit branch','Branch settings','UPI merchants','Printers'], Business:['Orders','Payments','Refunds','Menus','Inventory','Suppliers','Purchases','Expenses','Payroll'], Management:['Employees','Roles','Permissions','Shifts','Salary'], More:['Global search','Audit logs','Active sessions','System health','Backups','Settings'] },
};

export function RoleScreen({ title, mode }: { title: string; mode: string }) {
  const { user, selectedShopId, logout } = useAuthStore();
  const [records, setRecords] = useState<any[]>([]);
  const [assignees, setAssignees] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [selectedAssignees, setSelectedAssignees] = useState<string[]>([]);
  const [checklistText, setChecklistText] = useState('');
  const [photoRequired, setPhotoRequired] = useState(false);
  const [requiredPhotos, setRequiredPhotos] = useState('1');
  const [error, setError] = useState<string|null>(null);
  const [menuCategories, setMenuCategories] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [cart, setCart] = useState<Record<string, { item: any; quantity: number; instructions: string }>>({});
  const [searchText, setSearchText] = useState('');
  const [mutating, setMutating] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'CARD'>('CASH');
  const [openingBalance, setOpeningBalance] = useState('');
  const [closingBalance, setClosingBalance] = useState('');
  const [menuCategoryName, setMenuCategoryName] = useState('');
  const [menuItemName, setMenuItemName] = useState('');
  const [menuItemPrice, setMenuItemPrice] = useState('');
  const [menuCategoryId, setMenuCategoryId] = useState<string | null>(null);
  const [showRecurring, setShowRecurring] = useState(false);
  const [templateTitle, setTemplateTitle] = useState('');

  async function load() {
    setLoading(true); setError(null);
    try {
      let data: any = null;
      if (mode === 'Tasks' && selectedShopId) {
        const [taskData, assigneeData] = await Promise.all([
          apiRequest<any>(`/api/tasks/${selectedShopId}`),
          user?.role === 'MANAGER' ? apiRequest<any>(`/api/tasks/${selectedShopId}/assignees`) : Promise.resolve(null),
        ]);
        data = taskData;
        if (assigneeData?.items) setAssignees(assigneeData.items);
      }
      else if (mode === 'Tables' && selectedShopId) {
        data = await apiRequest<any>(`/api/shops/${selectedShopId}/tables`);
        setTables(Array.isArray(data) ? data : []);
      }
      else if (mode === 'Orders' && selectedShopId) {
        const [orderData, menuData] = await Promise.all([
          apiRequest<any>(`/api/orders/${selectedShopId}?limit=50`),
          apiRequest<any>(`/api/menu/${selectedShopId}`),
        ]);
        data = orderData.items ?? orderData;
        setMenuCategories(Array.isArray(menuData) ? menuData : []);
        if (!selectedTableId) {
          const tableData = await apiRequest<any>(`/api/shops/${selectedShopId}/tables`);
          setTables(Array.isArray(tableData) ? tableData : []);
        }
      }
      else if (mode === 'Billing' && selectedShopId) {
        data = await apiRequest<any>(`/api/payments/${selectedShopId}/invoices?limit=50`);
      }
      else if (mode === 'Kitchen' && selectedShopId) data = await apiRequest<any>(`/api/kitchen/${selectedShopId}/tickets`);
      else if (mode === 'Alerts' && selectedShopId) data = await apiRequest<any>(`/api/notifications/${selectedShopId}?limit=50`);
      else if (mode === 'Team' && selectedShopId) data = await apiRequest<any>(`/api/employees/${selectedShopId}`);
      else if (mode === 'Operations' && selectedShopId) {
        const [inventoryData, menuData] = await Promise.all([
          apiRequest<any>(`/api/inventory/${selectedShopId}`),
          apiRequest<any>(`/api/menu/${selectedShopId}`),
        ]);
        data = inventoryData;
        setMenuCategories(Array.isArray(menuData) ? menuData : []);
      }
      else if (mode === 'Overview') data = await apiRequest<any>(`/api/admin/dashboard`);
      else if (mode === 'Branches') data = await apiRequest<any>(`/api/admin/branches`);
      else if (mode === 'Business') data = await apiRequest<any>(`/api/admin/dashboard`);
      else if (mode === 'Management') data = await apiRequest<any>(`/api/admin/users`);
      else if (mode === 'More') data = await apiRequest<any>(`/api/admin/system-health`);
      setRecords(Array.isArray(data) ? data : data?.items ?? data?.tickets ?? data?.tables ?? data?.employees ?? data?.orders ?? (data ? [data] : []));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load'); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [mode, selectedShopId]);

  const actions = roleActions[user?.role ?? 'WAITER']?.[mode] ?? [];
  async function createTask() {
    if (!selectedShopId || !taskTitle.trim() || !selectedAssignees.length) {
      setError('Enter a task title and select at least one employee');
      return;
    }
    setCreating(true); setError(null);
    try {
      const start = new Date();
      const end = new Date(start.getTime() + 60 * 60 * 1000);
      const checklist = checklistText.split('\n').map((label) => label.trim()).filter(Boolean).map((label) => ({ label, isRequired: true }));
      await apiRequest(`/api/tasks/${selectedShopId}`, {
        method: 'POST',
        body: JSON.stringify({
          title: taskTitle.trim(),
          description: taskDescription.trim() || undefined,
          scheduledStart: start.toISOString(),
          scheduledEnd: end.toISOString(),
          memberIds: selectedAssignees,
          completionMode: selectedAssignees.length > 1 ? 'COLLABORATIVE' : 'INDIVIDUAL',
          photoRequired,
          requiredPhotoCount: photoRequired ? Math.max(1, Number(requiredPhotos) || 1) : undefined,
          approvalRequired: true,
          checklist,
        }),
      }, true);
      setTaskTitle(''); setTaskDescription(''); setSelectedAssignees([]); setChecklistText(''); setPhotoRequired(false); setShowCreate(false);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create task'); }
    finally { setCreating(false); }
  }

  function updateCart(item: any, delta: number) {
    setCart((current) => {
      const existing = current[item.id];
      const quantity = Math.max(0, (existing?.quantity ?? 0) + delta);
      const next = { ...current };
      if (!quantity) delete next[item.id];
      else next[item.id] = { item, quantity, instructions: existing?.instructions ?? '' };
      return next;
    });
  }

  function setInstructions(itemId: string, instructions: string) {
    setCart((current) => current[itemId] ? { ...current, [itemId]: { ...current[itemId], instructions } } : current);
  }

  async function submitDineInOrder() {
    if (!selectedShopId || !selectedTableId || !Object.keys(cart).length) { setError('Select an available table and add at least one item'); return; }
    setMutating(true); setError(null);
    try {
      const items = Object.values(cart).map((line) => ({ menuItemId: line.item.id, quantity: line.quantity, instructions: line.instructions || undefined }));
      await apiRequest(`/api/orders/${selectedShopId}`, { method: 'POST', headers: { 'Idempotency-Key': `mobile-${Date.now()}-${Math.random()}` }, body: JSON.stringify({ type: 'DINE_IN', tableId: selectedTableId, items }) }, true);
      setCart({}); setSelectedTableId(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to submit order'); }
    finally { setMutating(false); }
  }

  async function submitTakeawayOrder() {
    if (!selectedShopId || !Object.keys(cart).length) { setError('Add at least one item'); return; }
    setMutating(true); setError(null);
    try {
      const items = Object.values(cart).map((line) => ({ menuItemId: line.item.id, quantity: line.quantity, instructions: line.instructions || undefined }));
      await apiRequest(`/api/orders/${selectedShopId}`, { method: 'POST', headers: { 'Idempotency-Key': `mobile-${Date.now()}-${Math.random()}` }, body: JSON.stringify({ type: 'TAKEAWAY', items }) }, true);
      setCart({}); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create takeaway'); }
    finally { setMutating(false); }
  }

  async function mutateOrder(orderId: string, action: 'SERVED' | 'COMPLETED' | 'CANCELLED' | 'BILL') {
    if (!selectedShopId) return;
    setMutating(true); setError(null);
    try {
      if (action === 'BILL') await apiRequest(`/api/payments/${selectedShopId}/${orderId}/request`, { method: 'POST' }, true);
      else await apiRequest(`/api/orders/${selectedShopId}/${orderId}/status`, { method: 'POST', body: JSON.stringify({ status: action, ...(action === 'CANCELLED' ? { reason: 'Cancelled from native device' } : {}) }) }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Order update failed'); }
    finally { setMutating(false); }
  }

  async function updateKitchen(ticketId: string, status: 'ACCEPTED' | 'PREPARING' | 'READY', itemId?: string) {
    if (!selectedShopId) return;
    setMutating(true); setError(null);
    try {
      if (itemId) await apiRequest(`/api/kitchen/${selectedShopId}/tickets/${ticketId}/items/${itemId}/ready`, { method: 'POST' }, true);
      else await apiRequest(`/api/kitchen/${selectedShopId}/tickets/${ticketId}/status`, { method: 'POST', body: JSON.stringify({ status }) }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Kitchen update failed'); }
    finally { setMutating(false); }
  }

  async function retryPrint(jobId: string) {
    if (!selectedShopId) return;
    setMutating(true); setError(null);
    try { await apiRequest(`/api/kitchen/${selectedShopId}/print-jobs/${jobId}/retry`, { method: 'POST' }, true); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Print retry failed'); }
    finally { setMutating(false); }
  }

  async function generateInvoice(orderId: string) {
    if (!selectedShopId) return;
    setMutating(true); setError(null);
    try { await apiRequest(`/api/payments/${selectedShopId}/${orderId}/invoice`, { method: 'POST' }, true); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Invoice creation failed'); }
    finally { setMutating(false); }
  }

  async function confirmPayment(orderId: string) {
    if (!selectedShopId) return;
    setMutating(true); setError(null);
    try {
      const body: any = { methodCode: paymentMethod };
      if (paymentAmount) body.amount = paymentAmount;
      if (paymentReference && paymentMethod !== 'CASH') body.reference = paymentReference;
      await apiRequest(`/api/payments/${selectedShopId}/${orderId}/pay`, { method: 'POST', headers: { 'Idempotency-Key': `mobile-pay-${Date.now()}-${Math.random()}` }, body: JSON.stringify(body) }, true);
      setPaymentAmount(''); setPaymentReference(''); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Manual payment confirmation failed'); }
    finally { setMutating(false); }
  }

  async function reviewTask(taskId: string, decision: 'APPROVE' | 'REJECT') {
    if (!selectedShopId) return;
    setMutating(true); setError(null);
    try {
      await apiRequest(`/api/tasks/${selectedShopId}/${taskId}/approve`, { method: 'POST', body: JSON.stringify({ decision, reason: decision === 'REJECT' ? 'Resubmission requested from native app' : undefined }) }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task review failed'); }
    finally { setMutating(false); }
  }

  async function openCashSession() {
    if (!selectedShopId || !openingBalance) { setError('Enter the opening cash balance'); return; }
    setMutating(true); setError(null);
    try { await apiRequest(`/api/operations/${selectedShopId}/cashier-sessions/open`, { method: 'POST', body: JSON.stringify({ openingBalance }) }, true); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to open cash session'); }
    finally { setMutating(false); }
  }

  async function closeCashSession() {
    if (!selectedShopId || !closingBalance) { setError('Enter the actual closing cash balance'); return; }
    setMutating(true); setError(null);
    try { await apiRequest(`/api/operations/${selectedShopId}/cashier-sessions/close`, { method: 'POST', body: JSON.stringify({ actualClosingBalance: closingBalance, closingNotes: 'Closed from native app' }) }, true); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to close cash session'); }
    finally { setMutating(false); }
  }

  async function createMenuCategory() {
    if (!selectedShopId || !menuCategoryName.trim()) { setError('Enter a category name'); return; }
    setMutating(true); setError(null);
    try { await apiRequest(`/api/menu/${selectedShopId}/categories`, { method: 'POST', body: JSON.stringify({ name: menuCategoryName.trim(), sortOrder: menuCategories.length }) }, true); setMenuCategoryName(''); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create category'); }
    finally { setMutating(false); }
  }

  async function createMenuItem() {
    if (!selectedShopId || !menuCategoryId || !menuItemName.trim() || !menuItemPrice) { setError('Choose a category and enter item name and price'); return; }
    setMutating(true); setError(null);
    try { await apiRequest(`/api/menu/${selectedShopId}/items`, { method: 'POST', body: JSON.stringify({ categoryId: menuCategoryId, name: menuItemName.trim(), price: menuItemPrice, active: true, soldOut: false }) }, true); setMenuItemName(''); setMenuItemPrice(''); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create menu item'); }
    finally { setMutating(false); }
  }

  async function createRecurringTemplate() {
    if (!selectedShopId || !templateTitle.trim()) { setError('Enter a recurring task name'); return; }
    setMutating(true); setError(null);
    try {
      const template: any = await apiRequest(`/api/tasks/${selectedShopId}/templates`, { method: 'POST', body: JSON.stringify({ title: templateTitle.trim(), recurrence: 'DAILY', checklist: [{ label: 'Complete the recurring task', isRequired: true }] }) }, true);
      const startsAt = new Date();
      const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
      await apiRequest(`/api/tasks/${selectedShopId}/templates/${template.id}/schedule`, { method: 'POST', body: JSON.stringify({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), recurrenceRule: 'EVERY_DAYS:1', allEmployees: true }) }, true);
      setTemplateTitle(''); setShowRecurring(false); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to create recurring task'); }
    finally { setMutating(false); }
  }

  return <SafeAreaView style={styles.safe} edges={['top']}><View style={styles.header}><Text style={styles.title}>{title}</Text><Text style={styles.subtitle}>{mode}</Text></View>
    {actions.length ? <View style={styles.actions}>{actions.map((action) => <Pressable key={action} onPress={() => { if (action === 'Assign task' && user?.role === 'MANAGER') setShowCreate((visible) => !visible); else if (action === 'Recurring schedules' && user?.role === 'MANAGER') setShowRecurring((visible) => !visible); else if (action === 'Logout') void logout(); else void load(); }} style={styles.action}><Text style={styles.actionText}>{action}</Text><Text style={styles.chevron}>›</Text></Pressable>)}</View> : null}
    {mode === 'Tasks' && user?.role === 'MANAGER' && showCreate ? <View style={styles.createCard}>
      <Text style={styles.formTitle}>Create task assignment</Text>
      <TextInput value={taskTitle} onChangeText={setTaskTitle} placeholder="Task name" style={styles.input} />
      <TextInput value={taskDescription} onChangeText={setTaskDescription} placeholder="Instructions / description" style={[styles.input, styles.textArea]} multiline />
      <Text style={styles.formLabel}>Assign employees</Text>
      <View style={styles.assigneeWrap}>{assignees.map((assignee) => { const selected = selectedAssignees.includes(assignee.id); return <Pressable key={assignee.id} onPress={() => setSelectedAssignees((ids) => selected ? ids.filter((id) => id !== assignee.id) : [...ids, assignee.id])} style={[styles.assigneeChip, selected && styles.assigneeChipActive]}><Text style={[styles.assigneeText, selected && styles.assigneeTextActive]}>{assignee.fullName}</Text></Pressable>; })}</View>
      <TextInput value={checklistText} onChangeText={setChecklistText} placeholder={'Checklist items (one per line)'} style={[styles.input, styles.textArea]} multiline />
      <View style={styles.toggleRow}><Pressable onPress={() => setPhotoRequired((value) => !value)} style={[styles.toggle, photoRequired && styles.toggleActive]}><Text style={[styles.toggleText, photoRequired && styles.toggleTextActive]}>{photoRequired ? 'Photo evidence required' : 'No photo evidence'}</Text></Pressable>{photoRequired ? <TextInput value={requiredPhotos} onChangeText={setRequiredPhotos} keyboardType="number-pad" placeholder="Photos" style={styles.photoCount} /> : null}</View>
      <Pressable disabled={creating} onPress={createTask} style={styles.createButton}><Text style={styles.createButtonText}>{creating ? 'Creating…' : 'Create assignment'}</Text></Pressable>
    </View> : null}
    {mode === 'Tables' && user?.role === 'WAITER' ? <View style={styles.operationalGrid}>{tables.map((table) => <Pressable key={table.id} onPress={() => { setSelectedTableId(table.id); setError(null); }} style={[styles.tableTile, selectedTableId === table.id && styles.tableTileActive]}><Text style={[styles.tableNumber, selectedTableId === table.id && styles.tableNumberActive]}>{table.number}</Text><Text style={[styles.tableStatus, selectedTableId === table.id && styles.tableStatusActive]}>{table.status}</Text></Pressable>)}</View> : null}

    {mode === 'Orders' && (user?.role === 'WAITER' || user?.role === 'CASHIER') ? <ScrollView style={styles.operationScroll} contentContainerStyle={{ paddingBottom: 120 }}>
      {user?.role === 'WAITER' ? <View style={styles.createCard}><Text style={styles.formTitle}>Create dine-in order</Text>
        <Text style={styles.formLabel}>Table</Text><View style={styles.assigneeWrap}>{tables.map((table) => <Pressable key={table.id} onPress={() => setSelectedTableId(table.id)} style={[styles.assigneeChip, selectedTableId === table.id && styles.assigneeChipActive]}><Text style={[styles.assigneeText, selectedTableId === table.id && styles.assigneeTextActive]}>{table.number} · {table.status}</Text></Pressable>)}</View>
      </View> : <View style={styles.createCard}><Text style={styles.formTitle}>Create takeaway order</Text></View>}
      <TextInput value={searchText} onChangeText={setSearchText} placeholder="Search menu" style={styles.searchInput} />
      {menuCategories.map((category) => {
        const items = (category.items ?? []).filter((item: any) => !item.soldOut && (!searchText || item.name.toLowerCase().includes(searchText.toLowerCase())));
        if (!items.length) return null;
        return <View key={category.id} style={styles.menuCategory}><Text style={styles.categoryTitle}>{category.name}</Text>{items.map((item: any) => {
          const line = cart[item.id];
          return <View key={item.id} style={styles.menuItem}><View style={{ flex: 1 }}><Text style={styles.menuName}>{item.name}</Text>{item.description ? <Text style={styles.menuDescription}>{item.description}</Text> : null}<Text style={styles.menuPrice}>₹{item.price}</Text></View>
            <View style={styles.quantityControls}><Pressable onPress={() => updateCart(item, -1)} style={styles.quantityButton}><Text style={styles.quantityText}>−</Text></Pressable><Text style={styles.quantityValue}>{line?.quantity ?? 0}</Text><Pressable onPress={() => updateCart(item, 1)} style={styles.quantityButton}><Text style={styles.quantityText}>+</Text></Pressable></View>
          </View>;
        })}</View>;
      })}
      {Object.keys(cart).length ? <View style={styles.createCard}><Text style={styles.formTitle}>Special instructions</Text>{Object.values(cart).map((line) => <TextInput key={line.item.id} value={line.instructions} onChangeText={(value) => setInstructions(line.item.id, value)} placeholder={`${line.item.name} instructions`} style={styles.input} />)}
        {user?.role === 'WAITER' ? <SlideToComplete label="Slide to confirm dine-in order" disabled={mutating || !selectedTableId} loading={mutating} onComplete={() => void submitDineInOrder()} /> : <SlideToComplete label="Slide to confirm takeaway order" disabled={mutating} loading={mutating} onComplete={() => void submitTakeawayOrder()} />}
      </View> : null}
    </ScrollView> : null}

    {mode === 'Kitchen' && user?.role === 'KITCHEN_STAFF' ? <ScrollView style={styles.operationScroll} contentContainerStyle={styles.operationContent}>{records.map((ticket: any) => <View key={ticket.id} style={styles.operationCard}><View style={styles.recordHeader}><Text style={styles.recordTitle}>{ticket.order?.orderNumber ?? 'Kitchen ticket'}</Text><Text style={styles.statusPill}>{ticket.status}</Text></View><Text style={styles.recordMeta}>{ticket.order?.type ?? ''} · Revision {ticket.revisionNumber}</Text>{ticket.items?.map((item: any) => <View key={item.id} style={styles.ticketItem}><View style={{ flex: 1 }}><Text style={styles.ticketName}>{item.quantity} × {item.name}</Text>{item.instructions ? <Text style={styles.menuDescription}>{item.instructions}</Text> : null}{item.changeType && item.changeType !== 'UNCHANGED' ? <Text style={styles.revisionText}>{item.changeType}{item.previousQuantity != null ? ` · ${item.previousQuantity} → ${item.quantity}` : ''}</Text> : null}</View>{item.status !== 'READY' ? <Pressable disabled={mutating} onPress={() => void updateKitchen(ticket.id, 'PREPARING', item.id)} style={styles.smallButton}><Text style={styles.smallButtonText}>Ready</Text></Pressable> : <Text style={styles.readyText}>✓ Ready</Text>}</View>)}
      <View style={styles.actionRow}>{ticket.status === 'ACCEPTED' || ticket.status === 'PENDING' ? <Pressable disabled={mutating} onPress={() => void updateKitchen(ticket.id, 'PREPARING')} style={styles.smallButton}><Text style={styles.smallButtonText}>Start preparing</Text></Pressable> : null}{ticket.status === 'PREPARING' || ticket.status === 'PARTIALLY_READY' ? <Pressable disabled={mutating} onPress={() => void updateKitchen(ticket.id, 'READY')} style={styles.smallButton}><Text style={styles.smallButtonText}>Mark ready</Text></Pressable> : null}</View>
    </View>)}</ScrollView> : null}

    {mode === 'Billing' && user?.role === 'CASHIER' ? <ScrollView style={styles.operationScroll} contentContainerStyle={styles.operationContent}><View style={styles.createCard}><Text style={styles.formTitle}>Cash reconciliation</Text><TextInput value={openingBalance} onChangeText={setOpeningBalance} placeholder="Opening cash balance" keyboardType="decimal-pad" style={styles.input} /><Pressable disabled={mutating} onPress={() => void openCashSession()} style={styles.smallButton}><Text style={styles.smallButtonText}>Open cash drawer</Text></Pressable><TextInput value={closingBalance} onChangeText={setClosingBalance} placeholder="Actual closing cash balance" keyboardType="decimal-pad" style={styles.input} /><Pressable disabled={mutating} onPress={() => void closeCashSession()} style={styles.smallButtonSecondary}><Text style={styles.smallButtonText}>Close cash drawer</Text></Pressable></View><View style={styles.createCard}><Text style={styles.formTitle}>Manual payment confirmation</Text><View style={styles.assigneeWrap}>{(['CASH','UPI','CARD'] as const).map((method) => <Pressable key={method} onPress={() => setPaymentMethod(method)} style={[styles.assigneeChip, paymentMethod === method && styles.assigneeChipActive]}><Text style={[styles.assigneeText, paymentMethod === method && styles.assigneeTextActive]}>{method}</Text></Pressable>)}</View><TextInput value={paymentAmount} onChangeText={setPaymentAmount} placeholder="Amount (leave blank for outstanding)" keyboardType="decimal-pad" style={styles.input} />{paymentMethod !== 'CASH' ? <TextInput value={paymentReference} onChangeText={setPaymentReference} placeholder="Verified UPI/card reference" autoCapitalize="characters" style={styles.input} /> : null}</View>{records.map((invoice: any) => <View key={invoice.id} style={styles.operationCard}><View style={styles.recordHeader}><Text style={styles.recordTitle}>{invoice.invoiceNumber ?? invoice.order?.orderNumber ?? 'Invoice'}</Text><Text style={styles.statusPill}>{invoice.status ?? invoice.order?.status ?? 'OPEN'}</Text></View><Text style={styles.recordMeta}>Amount ₹{invoice.total ?? invoice.order?.total ?? '0.00'}</Text><Pressable disabled={mutating} onPress={() => void generateInvoice(invoice.orderId)} style={styles.smallButton}><Text style={styles.smallButtonText}>Generate / open invoice</Text></Pressable>{invoice.orderId ? <View style={{ marginTop: 10 }}><SlideToComplete label="Confirm verified payment" disabled={mutating || (paymentMethod !== 'CASH' && !paymentReference.trim())} loading={mutating} onComplete={() => void confirmPayment(invoice.orderId)} /></View> : null}</View>)}</ScrollView> : null}
    {loading ? <ActivityIndicator style={{marginTop:20}} color={colors.primary}/> : null}
    {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}
    {!loading && records.length ? <FlatList data={records} keyExtractor={(item,index)=>item.id ?? item.orderNumber ?? String(index)} refreshControl={<RefreshControl refreshing={loading} onRefresh={load}/>} contentContainerStyle={styles.list} renderItem={({item})=> <View style={styles.record}><Text style={styles.recordTitle}>{item.title ?? item.name ?? item.orderNumber ?? item.number ?? 'Record'}</Text><Text style={styles.recordMeta}>{item.status ?? item.description ?? item.type ?? ''}</Text></View>} /> : !loading ? <View style={styles.empty}><Text style={styles.emptyTitle}>No records available</Text><Text style={styles.emptyText}>This view is connected to live backend data.</Text></View> : null}
    {mode === 'Tasks' && user?.role === 'MANAGER' ? <ScrollView style={styles.operationScroll} contentContainerStyle={styles.operationContent}>{records.filter((task: any) => task.status === 'AWAITING_APPROVAL').map((task: any) => <View key={task.id} style={styles.operationCard}><Text style={styles.recordTitle}>{task.title}</Text><Text style={styles.recordMeta}>Submitted evidence: {task.photoEvidence?.length ?? 0} photo(s)</Text><View style={styles.actionRow}><Pressable disabled={mutating} onPress={() => void reviewTask(task.id, 'APPROVE')} style={styles.smallButton}><Text style={styles.smallButtonText}>Approve</Text></Pressable><Pressable disabled={mutating} onPress={() => void reviewTask(task.id, 'REJECT')} style={styles.smallButtonSecondary}><Text style={styles.smallButtonText}>Reject / resubmit</Text></Pressable></View></View>)}</ScrollView> : null}
    {mode === 'Orders' && user?.role === 'WAITER' ? <ScrollView style={styles.operationScroll} contentContainerStyle={styles.operationContent}>{records.map((order: any) => <View key={order.id} style={styles.operationCard}><View style={styles.recordHeader}><Text style={styles.recordTitle}>{order.orderNumber}</Text><Text style={styles.statusPill}>{order.status}</Text></View><Text style={styles.recordMeta}>₹{order.total} · {order.items?.length ?? 0} items</Text>{order.items?.slice(0,5).map((item: any) => <Text key={item.id} style={styles.ticketName}>{item.quantity} × {item.nameSnapshot ?? item.name}</Text>)}<View style={styles.actionRow}>{order.status === 'READY' || order.status === 'PARTIALLY_READY' ? <SlideToComplete label="Slide to confirm served" disabled={mutating} loading={mutating} onComplete={() => void mutateOrder(order.id, 'SERVED')} /> : null}{order.status === 'SERVED' ? <SlideToComplete label="Slide to request bill" disabled={mutating} loading={mutating} onComplete={() => void mutateOrder(order.id, 'BILL')} /> : null}{!['PAID','COMPLETED','CANCELLED'].includes(order.status) ? <Pressable disabled={mutating} onPress={() => void mutateOrder(order.id, 'CANCELLED')} style={styles.smallButtonSecondary}><Text style={styles.smallButtonText}>Cancel</Text></Pressable> : null}</View></View>)}</ScrollView> : null}
    {mode === 'Overview' && user?.role === 'ADMIN' ? <ScrollView style={styles.operationScroll} contentContainerStyle={styles.operationContent}><View style={styles.operationCard}><Text style={styles.formTitle}>Business overview</Text><Text style={styles.recordMeta}>All authorized branch operations</Text></View>{records.map((record: any, index: number) => <View key={record.id ?? String(index)} style={styles.operationCard}><Text style={styles.recordTitle}>{record.name ?? record.title ?? record.metric ?? 'Business metric'}</Text><Text style={styles.recordMeta}>{record.value ?? record.status ?? record.description ?? 'Live backend record'}</Text></View>)}</ScrollView> : null}
    {mode === 'Operations' && user?.role === 'MANAGER' ? <ScrollView style={styles.operationScroll} contentContainerStyle={styles.operationContent}><View style={styles.createCard}><Text style={styles.formTitle}>Menu management</Text><TextInput value={menuCategoryName} onChangeText={setMenuCategoryName} placeholder="New category name" style={styles.input} /><Pressable disabled={mutating} onPress={() => void createMenuCategory()} style={styles.smallButton}><Text style={styles.smallButtonText}>Create category</Text></Pressable><Text style={styles.formLabel}>Category</Text><View style={styles.assigneeWrap}>{menuCategories.map((category) => <Pressable key={category.id} onPress={() => setMenuCategoryId(category.id)} style={[styles.assigneeChip, menuCategoryId === category.id && styles.assigneeChipActive]}><Text style={[styles.assigneeText, menuCategoryId === category.id && styles.assigneeTextActive]}>{category.name}</Text></Pressable>)}</View><TextInput value={menuItemName} onChangeText={setMenuItemName} placeholder="Food item name" style={styles.input} /><TextInput value={menuItemPrice} onChangeText={setMenuItemPrice} placeholder="Price" keyboardType="decimal-pad" style={styles.input} /><Pressable disabled={mutating} onPress={() => void createMenuItem()} style={styles.smallButton}><Text style={styles.smallButtonText}>Create menu item</Text></Pressable></View>{records.map((record: any) => <View key={record.id ?? record.name} style={styles.operationCard}><Text style={styles.recordTitle}>{record.name ?? record.title ?? 'Inventory record'}</Text><Text style={styles.recordMeta}>Quantity: {record.quantity ?? 'Real backend value unavailable'}</Text></View>)}</ScrollView> : null}
    {mode === 'Tasks' && user?.role === 'MANAGER' && showRecurring ? <View style={styles.createCard}><Text style={styles.formTitle}>Create daily recurring task</Text><TextInput value={templateTitle} onChangeText={setTemplateTitle} placeholder="Recurring task name" style={styles.input} /><Pressable disabled={mutating} onPress={() => void createRecurringTemplate()} style={styles.createButton}><Text style={styles.createButtonText}>{mutating ? 'Scheduling…' : 'Create daily schedule for all employees'}</Text></Pressable></View> : null}
  </SafeAreaView>;
}

const styles = StyleSheet.create({safe:{flex:1,backgroundColor:colors.background},header:{paddingHorizontal:spacing.lg,paddingTop:spacing.lg,paddingBottom:12},title:{fontSize:24,fontWeight:'900',color:colors.text},subtitle:{color:colors.muted,marginTop:2},actions:{flexDirection:'row',flexWrap:'wrap',gap:8,paddingHorizontal:spacing.lg,paddingBottom:12},action:{width:'48.5%',minHeight:70,borderRadius:radius.lg,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,padding:12,justifyContent:'space-between',flexDirection:'row',alignItems:'center'},actionText:{flex:1,fontWeight:'800',color:colors.text},chevron:{color:colors.primary,fontSize:22},list:{paddingHorizontal:spacing.lg,paddingBottom:100},record:{backgroundColor:colors.surface,borderRadius:radius.md,borderWidth:1,borderColor:colors.line,padding:14,marginBottom:8},recordTitle:{fontWeight:'900',color:colors.text},recordMeta:{color:colors.muted,fontSize:12,marginTop:4},error:{marginHorizontal:spacing.lg,backgroundColor:colors.redSoft,borderRadius:radius.md,padding:12},errorText:{color:colors.red},empty:{alignItems:'center',padding:30},emptyTitle:{fontWeight:'900',color:colors.text},emptyText:{color:colors.muted,marginTop:6,textAlign:'center'},createCard:{marginHorizontal:spacing.lg,marginTop:12,padding:16,borderRadius:radius.md,backgroundColor:colors.surface,elevation:1},formTitle:{fontWeight:'700',fontSize:18,color:colors.text},input:{borderWidth:1,borderColor:colors.line,borderRadius:radius.sm,padding:12,marginTop:8,backgroundColor:colors.white},textArea:{minHeight:100,maxHeight:200},formLabel:{marginTop:12,fontWeight:'500',color:colors.text},assigneeWrap:{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:8},assigneeChip:{borderWidth:1,borderColor:colors.line,borderRadius:radius.sm,paddingVertical:6,paddingHorizontal:12,backgroundColor:colors.white},assigneeChipActive:{backgroundColor:colors.primary},assigneeText:{color:colors.text},assigneeTextActive:{color:colors.white},toggleRow:{flexDirection:'row',alignItems:'center',gap:8,marginTop:12},toggle:{flex:1,height:50,borderRadius:radius.sm,backgroundColor:colors.surface,justifyContent:'center',alignItems:'center',borderWidth:1,borderColor:colors.line},toggleActive:{backgroundColor:colors.primary},toggleText:{color:colors.text},toggleTextActive:{color:colors.white},photoCount:{width:60,height:40,borderRadius:radius.sm,borderWidth:1,borderColor:colors.line,backgroundColor:colors.white,textAlign:'center',padding:0,margin:0},createButton:{marginTop:16,height:50,borderRadius:radius.sm,backgroundColor:colors.primary,justifyContent:'center',alignItems:'center'},createButtonText:{color:colors.white,fontWeight:'700'},operationalGrid:{paddingHorizontal:spacing.lg,flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:12},tableTile:{flex:1,minHeight:80,borderRadius:radius.md,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,padding:12,justifyContent:'center',alignItems:'center'},tableTileActive:{backgroundColor:colors.primary},tableNumber:{fontSize:18,fontWeight:'700',color:colors.text},tableNumberActive:{color:colors.white},tableStatus:{fontSize:14,color:colors.muted},tableStatusActive:{color:colors.white},operationScroll:{flex:1},operationContent:{paddingHorizontal:spacing.lg,paddingBottom:110},operationCard:{backgroundColor:colors.surface,borderRadius:radius.lg,borderWidth:1,borderColor:colors.line,padding:spacing.lg,marginBottom:12},recordHeader:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',gap:8},statusPill:{borderRadius:radius.pill,backgroundColor:colors.primarySoft,color:colors.primary,fontSize:11,fontWeight:'800',paddingHorizontal:8,paddingVertical:4},searchInput:{height:48,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:12,marginHorizontal:spacing.lg,marginBottom:8,backgroundColor:colors.white},quantityControls:{flexDirection:'row',alignItems:'center',gap:8},quantityButton:{width:40,height:40,borderRadius:radius.sm,backgroundColor:colors.surface,justifyContent:'center',alignItems:'center',borderWidth:1,borderColor:colors.line},quantityText:{fontSize:18,color:colors.text},quantityValue:{fontSize:16,color:colors.text,marginHorizontal:8},menuCategory:{marginHorizontal:spacing.lg,marginBottom:12},categoryTitle:{fontSize:16,fontWeight:'900',color:colors.text,marginBottom:8},menuItem:{flexDirection:'row',alignItems:'center',backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,padding:12,marginBottom:8},menuName:{fontSize:14,fontWeight:'800',color:colors.text},menuDescription:{fontSize:12,color:colors.muted,marginTop:3},menuPrice:{fontSize:13,color:colors.primary,fontWeight:'800',marginTop:5},ticketItem:{flexDirection:'row',alignItems:'center',borderBottomWidth:1,borderBottomColor:colors.line,paddingVertical:10},ticketName:{fontSize:14,fontWeight:'800',color:colors.text},revisionText:{fontSize:11,color:colors.primary,marginTop:3},readyText:{fontSize:12,color:colors.green,fontWeight:'800'},smallButton:{height:44,borderRadius:radius.md,backgroundColor:colors.primary,justifyContent:'center',alignItems:'center',paddingHorizontal:12,marginTop:8},smallButtonSecondary:{height:44,borderRadius:radius.md,backgroundColor:colors.redSoft,justifyContent:'center',alignItems:'center',paddingHorizontal:12,marginTop:8},smallButtonText:{fontSize:13,fontWeight:'800',color:colors.text},actionRow:{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:10}});
