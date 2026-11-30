import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useAudioPlayer } from 'expo-audio';
import { apiRequest, apiUpload } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { SlideToComplete } from '../components/SlideToComplete';
import { colors, radius, spacing } from '../theme/theme';
import { connectShopSocket, disconnectShopSocket } from '../services/socket';
import { OperationalTaskSchedule } from '../components/OperationalTaskSchedule';
import { useLiveClock } from '../hooks/useLiveClock';
import { tasksForBranchDay } from '../utils/operationalSchedule';

const statusTitle = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const quantity = (value: string) => /^\d{1,9}(\.\d{1,3})?$/.test(value);

export function ChefHomeScreen() {
  const { user, selectedShopId, logout } = useAuthStore();
  const revisionPlayer = useAudioPlayer(require('../../assets/kitchen-revision.wav'));
  const revisionPlayerRef = useRef(revisionPlayer);
  const handledRevisionEvents = useRef(new Set<string>());
  revisionPlayerRef.current = revisionPlayer;
  useEffect(() => { revisionPlayer.volume = 0.65; }, [revisionPlayer]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [tickets, setTickets] = useState<any[]>([]);
  const [menu, setMenu] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [taskChecks, setTaskChecks] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const clockNow = useLiveClock(30_000, () => { void load(); });
  const [prepItemId, setPrepItemId] = useState('');
  const [prepPlanned, setPrepPlanned] = useState('');
  const [prepActual, setPrepActual] = useState('');
  const [prepWasted, setPrepWasted] = useState('0');
  const [prepNotes, setPrepNotes] = useState('');
  const [stockItemId, setStockItemId] = useState('');
  const [stockPrepared, setStockPrepared] = useState('');
  const [stockSold, setStockSold] = useState('');
  const [stockWasted, setStockWasted] = useState('');
  const [stockActual, setStockActual] = useState('');

  const load = useCallback(async () => {
    if (!selectedShopId) { setLoading(false); setError('No branch is assigned to this account'); return; }
    setError(null);
    try {
      const [taskData, ticketData, menuData, shopData] = await Promise.all([
        apiRequest<any>(`/api/tasks/${selectedShopId}`),
        apiRequest<any>(`/api/kitchen/${selectedShopId}/tickets`),
        apiRequest<any>(`/api/menu/${selectedShopId}`),
        apiRequest<any>('/api/shops'),
      ]);
      setTasks(Array.isArray(taskData) ? taskData : taskData?.tasks ?? []);
      setTickets(Array.isArray(ticketData) ? ticketData : ticketData?.items ?? []);
      const items = (Array.isArray(menuData) ? menuData : []).flatMap((category: any) => (category.items ?? []).map((item: any) => ({ ...item, categoryName: category.name })));
      setMenu(items);
      const shops = Array.isArray(shopData) ? shopData : shopData?.items ?? [];
      setSettings(shops.find((shop: any) => shop.id === selectedShopId)?.settings ?? null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load kitchen work'); }
    finally { setLoading(false); }
  }, [selectedShopId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);
  useEffect(() => {
    if (!selectedShopId) return;
    let unsubscribe = () => {};
    void connectShopSocket(selectedShopId, (eventName, eventId) => {
      if (eventName === 'order.revised' && (!eventId || !handledRevisionEvents.current.has(eventId))) {
        if (eventId) {
          handledRevisionEvents.current.add(eventId);
          if (handledRevisionEvents.current.size > 256) handledRevisionEvents.current.delete(handledRevisionEvents.current.values().next().value!);
        }
        setNotice('Order changed · review and acknowledge the latest kitchen ticket');
        void revisionPlayerRef.current.seekTo(0).then(() => revisionPlayerRef.current.play()).catch(() => {});
      }
      void load();
    }).then((cleanup) => { unsubscribe = cleanup; });
    return () => { unsubscribe(); disconnectShopSocket(); };
  }, [selectedShopId, load]);

  const sortedTasks = useMemo(() => [...tasks].sort((a, b) => new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime()), [tasks]);
  const menuAvailable = menu.filter((item) => item.active);
  const branch = [...(user?.employeeShops ?? []), ...(user?.managerShops ?? [])].find((shop) => shop.id === selectedShopId);
  const timezone = settings?.timezone ?? 'Asia/Kolkata';
  const scheduleTasks = useMemo(() => tasksForBranchDay(tasks, timezone, clockNow), [tasks, timezone, clockNow]);
  const time = (value: string | Date) => new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(value));
  const currentTask = sortedTasks.find((task) => !['COMPLETED', 'CANCELLED'].includes(task.status) && new Date(task.scheduledStart).getTime() <= clockNow.getTime() && new Date(task.scheduledEnd).getTime() > clockNow.getTime()) ?? null;
  const nextTask = sortedTasks.find((task) => task.status === 'SCHEDULED' && new Date(task.scheduledStart).getTime() > clockNow.getTime()) ?? null;
  const taskUnlock = currentTask ? Math.max(new Date(currentTask.scheduledStart).getTime(), new Date(currentTask.scheduledEnd).getTime() - 5 * 60_000) : Infinity;
  const completionLocked = clockNow.getTime() < taskUnlock;
  const requiredChecksDone = currentTask?.checklists?.every((item: any) => !item.isRequired || taskChecks.includes(item.id) || item.responses?.some((response: any) => response.userId === user?.id && response.completed)) ?? true;
  const ownPhotoCount = currentTask?.photoEvidence?.filter((photo: any) => photo.userId === user?.id).length ?? 0;
  const activeTickets = tickets.filter((ticket) => ['NEW', 'EDITED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY', 'READY'].includes(ticket.status));
  const visibleTickets = activeTickets.filter((ticket) => {
    const table = ticket.order?.tableSession?.table?.number ?? ticket.order?.tableSession?.table?.name ?? '';
    const text = `${ticket.order?.orderNumber ?? ''} ${ticket.order?.customerName ?? ''} ${table} ${ticket.order?.type ?? ''}`.toLowerCase();
    return text.includes(query.trim().toLowerCase());
  }).sort((a, b) => Number(a.status === 'READY') - Number(b.status === 'READY') || new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const selectedTicket = tickets.find((ticket) => ticket.id === selectedTicketId) ?? null;
  const selectedLines = (selectedTicket?.items ?? []).filter((item: any) => item.changeType !== 'REMOVED');
  const readyCount = selectedLines.filter((item: any) => item.status === 'READY').length;

  async function mutateTicket(ticketId: string, status: 'ACCEPTED' | 'PREPARING' | 'READY') {
    if (!selectedShopId || busy) return;
    setBusy(true); setError(null);
    try {
      await apiRequest(`/api/kitchen/${selectedShopId}/tickets/${ticketId}/status`, { method: 'POST', body: JSON.stringify({ status }) }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Kitchen ticket update failed'); }
    finally { setBusy(false); }
  }

  async function markItemReady(ticketId: string, itemId: string) {
    if (!selectedShopId || busy) return;
    setBusy(true); setError(null);
    try {
      await apiRequest(`/api/kitchen/${selectedShopId}/tickets/${ticketId}/items/${itemId}/ready`, { method: 'POST' }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not mark item ready'); }
    finally { setBusy(false); }
  }

  async function captureEvidence() {
    if (!selectedShopId || !currentTask || evidenceBusy) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) { setError('Camera permission is required for task evidence'); return; }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: false });
    if (result.canceled || !result.assets?.[0]) return;
    setEvidenceBusy(true); setError(null);
    try {
      const asset = result.assets[0]; const form = new FormData();
      form.append('photos', { uri: asset.uri, name: asset.fileName ?? `chef-task-${Date.now()}.jpg`, type: asset.mimeType ?? 'image/jpeg' } as any);
      await apiUpload(`/api/operations/${selectedShopId}/tasks/${currentTask.id}/photo`, form);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Evidence upload failed'); }
    finally { setEvidenceBusy(false); }
  }

  async function completeTask() {
    if (!selectedShopId || !currentTask || busy) return;
    setBusy(true); setError(null);
    try {
      await apiRequest(`/api/tasks/${selectedShopId}/${currentTask.id}/complete`, { method: 'POST', body: JSON.stringify({ checklistIds: taskChecks }) }, true);
      setTaskChecks([]); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task completion failed'); }
    finally { setBusy(false); }
  }

  async function submitPreparation() {
    if (!selectedShopId || !prepItemId || !quantity(prepPlanned) || !quantity(prepActual) || !quantity(prepWasted)) { setError('Choose an item and enter valid planned, actual and waste quantities'); return; }
    setBusy(true); setError(null);
    try {
      await apiRequest(`/api/operations/${selectedShopId}/preparation`, { method: 'POST', body: JSON.stringify({ menuItemId: prepItemId, planned: prepPlanned, actual: prepActual, wasted: prepWasted, completedAt: new Date().toISOString(), notes: prepNotes.trim() || undefined }) }, true);
      setPrepPlanned(''); setPrepActual(''); setPrepWasted('0'); setPrepNotes(''); setNotice('Preparation record submitted to the branch.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Preparation record failed'); }
    finally { setBusy(false); }
  }

  async function submitRemainingFood() {
    if (!selectedShopId || !stockItemId || ![stockPrepared, stockSold, stockWasted, stockActual].every(quantity)) { setError('Choose a menu item and enter valid prepared, sold, wasted and counted quantities'); return; }
    if (Number(stockSold) + Number(stockWasted) > Number(stockPrepared)) { setError('Sold and wasted quantities cannot exceed prepared quantity'); return; }
    setBusy(true); setError(null);
    try {
      await apiRequest(`/api/operations/${selectedShopId}/remaining-food`, { method: 'POST', body: JSON.stringify({ menuItemId: stockItemId, prepared: stockPrepared, sold: stockSold, wasted: stockWasted, actual: stockActual }) }, true);
      setStockPrepared(''); setStockSold(''); setStockWasted(''); setStockActual(''); setNotice('Remaining-food count submitted for manager review.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Remaining-food report failed'); }
    finally { setBusy(false); }
  }

  if (loading) return <SafeAreaView style={styles.center}><ActivityIndicator color={colors.primary}/><Text style={styles.muted}>Loading kitchen…</Text></SafeAreaView>;

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()}/> }>
      <View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.eyebrow}>RESTAURANTOS · {branch?.name ?? 'KITCHEN'}</Text><Text style={styles.heading}>Kitchen dashboard</Text><Text style={styles.muted}>Kitchen staff · {new Intl.DateTimeFormat('en-IN', { timeZone: timezone, day: 'numeric', month: 'short', weekday: 'short' }).format(clockNow)}</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={() => void logout()} style={styles.profile}><Text style={styles.profileText}>{user?.name?.[0] ?? 'K'}</Text></Pressable></View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {notice ? <Pressable onPress={() => setNotice(null)} style={styles.notice}><Text style={styles.noticeText}>{notice}  ·  Dismiss</Text></Pressable> : null}

      <OperationalTaskSchedule tasks={scheduleTasks} timeZone={timezone} now={clockNow} userId={user?.id} note="Manager assigned"/>

      <View style={styles.card}><View style={styles.row}><Text style={styles.sectionTitle}>Current task</Text><Text style={styles.muted}>Assigned by manager</Text></View>
        {currentTask ? <><Text style={styles.taskNameLarge}>{currentTask.title}</Text><Text style={styles.muted}>{time(currentTask.scheduledStart)} – {time(currentTask.scheduledEnd)}</Text>{currentTask.description ? <Text style={styles.bodyText}>{currentTask.description}</Text> : null}
          {(currentTask.checklists ?? []).map((item: any) => {
            const checked = taskChecks.includes(item.id) || item.responses?.some((response: any) => response.userId === user?.id && response.completed);
            return <Pressable key={item.id} disabled={currentTask.status === 'COMPLETED' || item.responses?.some((response: any) => response.userId === user?.id && response.completed)} onPress={() => setTaskChecks((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])} style={styles.checkRow}><View style={[styles.check, checked && styles.checkDone]}><Text style={styles.checkMark}>{checked ? '✓' : ''}</Text></View><Text style={styles.bodyText}>{item.label}{item.isRequired ? ' *' : ''}</Text></Pressable>;
          })}
          {currentTask.photoRequired || currentTask.photoAllowed ? <Pressable disabled={evidenceBusy} onPress={() => void captureEvidence()} style={styles.evidence}><Text style={styles.evidenceText}>{evidenceBusy ? 'Uploading evidence…' : `${currentTask.photoRequired ? 'Required' : 'Optional'} photo evidence · ${ownPhotoCount}${currentTask.photoRequired ? `/${currentTask.requiredPhotoCount ?? 1}` : ''}`}</Text></Pressable> : null}
          {completionLocked ? <Text style={styles.muted}>Task completion unlocks in the final five minutes.</Text> : null}
          <SlideToComplete label="Slide to complete task" disabled={completionLocked || !requiredChecksDone || (currentTask.photoRequired && ownPhotoCount < Math.max(1, currentTask.requiredPhotoCount ?? 1)) || busy} loading={busy} onComplete={() => void completeTask()}/>
        </> : <Text style={styles.muted}>No scheduled task is active now.</Text>}
      </View>
      {nextTask ? <View style={styles.upcoming}><Text style={styles.sectionTitle}>Next task · {nextTask.title}</Text><Text style={styles.muted}>{time(nextTask.scheduledStart)} – {time(nextTask.scheduledEnd)} · Locked until scheduled</Text></View> : null}

      <View style={styles.row}><Text style={styles.sectionTitle}>Kitchen orders</Text><Text style={styles.count}>{activeTickets.length} active</Text></View>
      <TextInput value={query} onChangeText={setQuery} placeholder="Search order, table, or customer" style={styles.search}/>
      <View style={styles.ticketGrid}>{visibleTickets.map((ticket) => {
        const table = ticket.order?.tableSession?.table?.number ?? ticket.order?.tableSession?.table?.name;
        const ref = ticket.order?.customerName ?? (table ? `Table ${table}` : ticket.order?.type === 'TAKEAWAY' ? 'Takeaway pickup' : 'Dine-in order');
        const lines = (ticket.items ?? []).filter((item: any) => item.changeType !== 'REMOVED');
        return <Pressable key={ticket.id} onPress={() => setSelectedTicketId(ticket.id)} style={[styles.ticket, ticket.status === 'EDITED' && styles.ticketEdited]} accessibilityRole="button" accessibilityLabel={`Order ${ticket.order?.orderNumber}, ${statusTitle(ticket.status)}`}><View style={styles.row}><Text style={styles.orderRef}>#{ticket.order?.orderNumber}</Text><Text style={styles.ticketStatus}>{statusTitle(ticket.status)}</Text></View><Text style={styles.ticketRef} numberOfLines={1}>{ref}</Text><Text style={styles.muted}>{lines.reduce((sum: number, item: any) => sum + item.quantity, 0)} items · {ticket.order?.type === 'TAKEAWAY' ? 'Takeaway' : 'Dine-in'}</Text>{ticket.status === 'EDITED' ? <Text style={styles.editedTag}>EDITED · Review changes</Text> : null}</Pressable>;
      })}</View>
      {!visibleTickets.length ? <View style={styles.card}><Text style={styles.muted}>{query ? 'No matching active kitchen orders.' : 'No active kitchen tickets.'}</Text></View> : null}
      <View style={styles.card}><Text style={styles.sectionTitle}>Record food preparation</Text><Text style={styles.muted}>Save actual production quantities for this branch.</Text><MenuPicker items={menuAvailable} selected={prepItemId} onSelect={setPrepItemId}/><View style={styles.inputRow}><QuantityInput label="Planned" value={prepPlanned} onChange={setPrepPlanned}/><QuantityInput label="Prepared" value={prepActual} onChange={setPrepActual}/><QuantityInput label="Waste" value={prepWasted} onChange={setPrepWasted}/></View><TextInput value={prepNotes} onChangeText={setPrepNotes} placeholder="Notes (optional)" style={styles.search}/><Pressable disabled={busy} onPress={() => void submitPreparation()} style={styles.primaryButton}><Text style={styles.primaryText}>{busy ? 'Saving…' : 'Save preparation record'}</Text></Pressable></View>
      <View style={styles.card}><Text style={styles.sectionTitle}>Remaining-food stock check</Text><Text style={styles.muted}>Counts are sent to the manager for review.</Text><MenuPicker items={menuAvailable} selected={stockItemId} onSelect={setStockItemId}/><View style={styles.inputRow}><QuantityInput label="Prepared" value={stockPrepared} onChange={setStockPrepared}/><QuantityInput label="Sold" value={stockSold} onChange={setStockSold}/></View><View style={styles.inputRow}><QuantityInput label="Wasted" value={stockWasted} onChange={setStockWasted}/><QuantityInput label="Counted" value={stockActual} onChange={setStockActual}/></View><Pressable disabled={busy} onPress={() => void submitRemainingFood()} style={styles.primaryButton}><Text style={styles.primaryText}>{busy ? 'Submitting…' : 'Submit remaining-food count'}</Text></Pressable></View>
    </ScrollView>

    <Modal visible={Boolean(selectedTicket)} animationType="slide" onRequestClose={() => setSelectedTicketId(null)}>
      <SafeAreaView style={styles.safe} edges={['top']}><ScrollView contentContainerStyle={styles.modalContent}>
        <Pressable onPress={() => setSelectedTicketId(null)} style={styles.back}><Text style={styles.backText}>‹  Kitchen dashboard</Text></Pressable>
        {selectedTicket ? <><View style={styles.card}><View style={styles.row}><Text style={styles.heading}>Order #{selectedTicket.order?.orderNumber}</Text><Text style={styles.ticketStatus}>{statusTitle(selectedTicket.status)}</Text></View><Text style={styles.muted}>{selectedTicket.order?.customerName ?? (selectedTicket.order?.tableSession?.table?.number ? `Table ${selectedTicket.order.tableSession.table.number}` : selectedTicket.order?.type === 'TAKEAWAY' ? 'Takeaway pickup' : 'Dine-in')} · {selectedTicket.order?.type === 'TAKEAWAY' ? 'Takeaway' : 'Dine-in'} · Ticket revision {selectedTicket.revisionNumber}</Text>
          {selectedTicket.status === 'EDITED' ? <View style={styles.revisionNotice}><Text style={styles.revisionTitle}>Order edited · review updated items</Text>{(selectedTicket.items ?? []).filter((item: any) => item.changeType && item.changeType !== 'UNCHANGED').map((item: any) => <Text key={item.id} style={styles.bodyText}>{item.changeType === 'ADDED' ? '+ Added: ' : item.changeType === 'CHANGED' ? '↻ Changed: ' : item.changeType === 'REMOVED' ? '− Removed: ' : ''}{item.name} × {item.quantity}{item.previousQuantity != null && item.previousQuantity !== item.quantity ? ` (was ${item.previousQuantity})` : ''}</Text>)}</View> : null}
          <Text style={styles.sectionTitle}>Food to prepare</Text>{selectedLines.map((item: any) => <View key={item.id} style={styles.line}><View style={{ flex: 1 }}><Text style={styles.bodyText}>{item.name} × {item.quantity}</Text>{item.instructions ? <Text style={styles.muted}>Note: {item.instructions}</Text> : null}</View><Text style={[styles.ticketStatus, item.status === 'READY' && styles.readyText]}>{item.status === 'READY' ? 'Ready' : 'Pending'}</Text>{['PREPARING', 'PARTIALLY_READY'].includes(selectedTicket.status) && item.status !== 'READY' ? <Pressable disabled={busy} onPress={() => void markItemReady(selectedTicket.id, item.id)} style={styles.itemReady}><Text style={styles.itemReadyText}>Mark ready</Text></Pressable> : null}</View>)}
          {selectedTicket.status === 'NEW' || selectedTicket.status === 'EDITED' ? <><Text style={styles.muted}>Accept this ticket to confirm the latest order revision.</Text><SlideToComplete label={selectedTicket.status === 'EDITED' ? 'Acknowledge changes & accept' : 'Accept kitchen ticket'} disabled={busy} loading={busy} onComplete={() => void mutateTicket(selectedTicket.id, 'ACCEPTED')}/></> : null}
          {selectedTicket.status === 'ACCEPTED' ? <SlideToComplete label="Slide to start preparation" disabled={busy} loading={busy} onComplete={() => void mutateTicket(selectedTicket.id, 'PREPARING')}/> : null}
          {['PREPARING', 'PARTIALLY_READY'].includes(selectedTicket.status) ? <Text style={styles.muted}>{readyCount} of {selectedLines.length} items ready. Mark each item ready as it leaves the kitchen.</Text> : null}
          {selectedTicket.status === 'READY' ? <View style={styles.readyPanel}><Text style={styles.readyText}>✓ All items are ready for handover.</Text></View> : null}
        </View></> : null}
      </ScrollView></SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

function MenuPicker({ items, selected, onSelect }: { items: any[]; selected: string; onSelect: (id: string) => void }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.picker}>{items.map((item) => <Pressable key={item.id} onPress={() => onSelect(item.id)} style={[styles.pill, selected === item.id && styles.pillActive]}><Text style={[styles.pillText, selected === item.id && styles.pillTextActive]}>{item.name}</Text></Pressable>)}{!items.length ? <Text style={styles.muted}>No active menu items to count.</Text> : null}</ScrollView>;
}

function QuantityInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <View style={styles.quantityField}><Text style={styles.fieldLabel}>{label}</Text><TextInput value={value} onChangeText={onChange} keyboardType="decimal-pad" placeholder="0" style={styles.input}/></View>;
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:colors.background},center:{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.background},content:{padding:spacing.lg,paddingBottom:40},modalContent:{padding:spacing.lg,paddingBottom:48},header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:18},eyebrow:{fontSize:10,fontWeight:'900',letterSpacing:.6,color:colors.primary},heading:{fontSize:24,fontWeight:'900',color:colors.text,marginTop:4},muted:{fontSize:12,color:colors.muted,marginTop:4},profile:{width:42,height:42,borderRadius:21,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'},profileText:{fontSize:16,fontWeight:'900',color:colors.primary},row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,marginTop:8},sectionTitle:{fontSize:16,fontWeight:'900',color:colors.text},schedule:{gap:8,paddingVertical:10},taskTile:{width:132,minHeight:100,padding:11,borderRadius:radius.lg,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},taskDone:{backgroundColor:colors.greenSoft,borderColor:'#B7DCC3'},taskActive:{backgroundColor:colors.amberSoft,borderColor:'#EFC98D'},taskUpcoming:{opacity:.65},taskTime:{fontSize:10,color:colors.muted,fontWeight:'700'},taskName:{fontSize:13,color:colors.text,fontWeight:'900',marginTop:7},taskState:{fontSize:10,color:colors.primary,fontWeight:'800',marginTop:6},taskNameLarge:{fontSize:17,fontWeight:'900',color:colors.text,marginTop:10},card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.md,marginVertical:10},upcoming:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.md,marginBottom:12},count:{backgroundColor:colors.amberSoft,color:'#995300',paddingHorizontal:9,paddingVertical:5,borderRadius:radius.pill,fontWeight:'900',fontSize:11,overflow:'hidden'},search:{height:44,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:11,color:colors.text,marginTop:10},ticketGrid:{flexDirection:'row',flexWrap:'wrap',gap:9,marginTop:10},ticket:{width:'48%',minHeight:112,padding:11,borderRadius:radius.lg,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},ticketEdited:{borderColor:colors.red,backgroundColor:colors.redSoft},orderRef:{fontSize:12,fontWeight:'900',color:colors.text},ticketStatus:{fontSize:10,fontWeight:'900',color:colors.primary},ticketRef:{fontSize:14,fontWeight:'900',color:colors.text,marginTop:8},editedTag:{fontSize:10,fontWeight:'900',color:colors.red,marginTop:7},checkRow:{flexDirection:'row',alignItems:'center',gap:10,marginTop:12},check:{width:20,height:20,borderRadius:5,borderWidth:1.5,borderColor:colors.line,alignItems:'center',justifyContent:'center'},checkDone:{backgroundColor:colors.primary,borderColor:colors.primary},checkMark:{fontSize:12,fontWeight:'900',color:colors.white},bodyText:{fontSize:13,color:colors.text,fontWeight:'700'},evidence:{height:42,borderRadius:radius.md,borderWidth:1,borderColor:colors.primary,alignItems:'center',justifyContent:'center',marginVertical:10},evidenceText:{fontSize:12,color:colors.primary,fontWeight:'800'},error:{color:colors.red,backgroundColor:colors.redSoft,padding:10,borderRadius:radius.md,marginVertical:8,fontSize:12},notice:{backgroundColor:colors.greenSoft,padding:12,borderRadius:radius.md},noticeText:{color:colors.green,fontWeight:'800',fontSize:12},primaryButton:{minHeight:44,alignItems:'center',justifyContent:'center',borderRadius:radius.md,backgroundColor:colors.primary,marginTop:12},primaryText:{fontSize:12,fontWeight:'900',color:colors.white},inputRow:{flexDirection:'row',gap:7},quantityField:{flex:1,marginTop:10},fieldLabel:{fontSize:10,fontWeight:'800',color:colors.text},input:{height:42,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:9,color:colors.text,marginTop:5},picker:{gap:7,paddingVertical:10},pill:{borderWidth:1,borderColor:colors.line,borderRadius:radius.pill,paddingHorizontal:11,paddingVertical:8,backgroundColor:colors.surface},pillActive:{backgroundColor:colors.primary,borderColor:colors.primary},pillText:{fontSize:11,color:colors.text,fontWeight:'700'},pillTextActive:{color:colors.white},back:{paddingVertical:12},backText:{color:colors.primary,fontSize:15,fontWeight:'900'},revisionNotice:{backgroundColor:colors.redSoft,borderRadius:radius.md,padding:12,marginTop:12},revisionTitle:{fontSize:13,fontWeight:'900',color:colors.red,marginBottom:8},line:{flexDirection:'row',alignItems:'center',gap:9,paddingVertical:11,borderBottomWidth:1,borderBottomColor:colors.line,flexWrap:'wrap'},itemReady:{paddingHorizontal:10,paddingVertical:7,borderRadius:radius.md,backgroundColor:colors.greenSoft},itemReadyText:{fontSize:10,fontWeight:'900',color:colors.green},readyText:{fontSize:12,fontWeight:'900',color:colors.green},readyPanel:{backgroundColor:colors.greenSoft,padding:12,borderRadius:radius.md,marginTop:12},
});
