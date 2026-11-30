import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { apiRequest, apiRequestIdempotent, apiUpload } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { SlideToComplete } from '../components/SlideToComplete';
import { CustomerVisitsPanel } from '../components/CustomerVisitsPanel';
import { OperationalTaskSchedule } from '../components/OperationalTaskSchedule';
import { connectShopSocket, disconnectShopSocket } from '../services/socket';
import { useLiveClock } from '../hooks/useLiveClock';
import { tasksForBranchDay } from '../utils/operationalSchedule';
import { colors, radius, spacing } from '../theme/theme';

type Tender = 'CASH' | 'UPI' | 'CARD';
const money = (value: any) => `₹${Number(value ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const statusLabel = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());

export function CashierHomeScreen() {
  const { user, selectedShopId, logout } = useAuthStore();
  const [orders, setOrders] = useState<any[]>([]);
  const [visitRefreshVersion, setVisitRefreshVersion] = useState(0);
  const [tasks, setTasks] = useState<any[]>([]);
  const [shopSettings, setShopSettings] = useState<any>(null);
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [checkout, setCheckout] = useState<any | null>(null);
  const [tender, setTender] = useState<Tender>('CASH');
  const [amount, setAmount] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [reference, setReference] = useState('');
  const [verified, setVerified] = useState(false);
  const [paying, setPaying] = useState(false);
  const [taskChecks, setTaskChecks] = useState<string[]>([]);
  const [taskEvidenceBusy, setTaskEvidenceBusy] = useState(false);
  const [taskBusy, setTaskBusy] = useState(false);
  const clockNow = useLiveClock(30_000, () => { void load(); });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const handledPaymentEvents = useRef(new Set<string>());

  const load = useCallback(async () => {
    if (!selectedShopId) { setLoading(false); setError('No branch is assigned to this account'); return; }
    setError(null);
    try {
      const [orderData, taskData, shops] = await Promise.all([
        apiRequest<any>(`/api/orders/${selectedShopId}?limit=50`),
        apiRequest<any>(`/api/tasks/${selectedShopId}`),
        apiRequest<any>('/api/shops'),
      ]);
      setOrders(orderData?.items ?? (Array.isArray(orderData) ? orderData : []));
      setVisitRefreshVersion((version) => version + 1);
      setTasks(Array.isArray(taskData) ? taskData : taskData?.tasks ?? []);
      const shopList = Array.isArray(shops) ? shops : shops?.items ?? [];
      setShopSettings(shopList.find((shop: any) => shop.id === selectedShopId)?.settings ?? null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load cashier dashboard'); }
    finally { setLoading(false); }
  }, [selectedShopId]);

  useEffect(() => { setLoading(true); void load(); }, [load]);
  useEffect(() => {
    if (!selectedShopId) return;
    let active = true;
    let unsubscribe = () => {};
    void connectShopSocket(selectedShopId, (eventName, eventId) => {
      if (!active) return;
      if (eventName === 'payment.requested') {
        if (eventId && handledPaymentEvents.current.has(eventId)) return;
        if (eventId) {
          handledPaymentEvents.current.add(eventId);
          if (handledPaymentEvents.current.size > 200) handledPaymentEvents.current.clear();
        }
        void load();
        Alert.alert('Payment requested', 'A waiter has requested payment. The cashier dashboard is refreshing.');
      } else if (['order.created', 'order.updated', 'order.status', 'payment.confirmed'].includes(eventName)) {
        void load();
      }
    }).then((stop) => {
      if (active) unsubscribe = stop;
      else stop();
    }).catch(() => {});
    return () => {
      active = false;
      unsubscribe();
      disconnectShopSocket();
    };
  }, [selectedShopId, load]);
  const sortedTasks = useMemo(() => [...tasks].sort((a, b) => new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime()), [tasks]);
  const branch = [...(user?.employeeShops ?? []), ...(user?.managerShops ?? [])].find((shop) => shop.id === selectedShopId);
  const now = clockNow;
  const timeZone = shopSettings?.timezone ?? 'Asia/Kolkata';
  const scheduleTasks = useMemo(() => tasksForBranchDay(tasks, timeZone, now), [tasks, timeZone, now]);
  const time = (value: string) => new Intl.DateTimeFormat('en-IN', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(value));
  const orderWindowActive = tasks.some((task) => {
    const member = task.members?.find((row: any) => row.userId === user?.id);
    const activeStatuses = ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS'];
    return task.operationalType === 'ORDER_TAKING'
      && activeStatuses.includes(task.status)
      && activeStatuses.includes(member?.status)
      && new Date(task.scheduledStart).getTime() <= now.getTime()
      && now.getTime() < new Date(task.scheduledEnd).getTime();
  });
  const legacyOrders = orders.filter((order) => !order.visitId);
  const currentTask = sortedTasks.find((task) => !['COMPLETED', 'CANCELLED'].includes(task.status) && new Date(task.scheduledStart).getTime() <= now.getTime() && new Date(task.scheduledEnd).getTime() > now.getTime()) ?? null;
  const completionLocked = currentTask ? now.getTime() < Math.max(new Date(currentTask.scheduledStart).getTime(), new Date(currentTask.scheduledEnd).getTime() - 5 * 60_000) : true;
  const requiredChecksDone = currentTask?.checklists?.every((item: any) => !item.isRequired || taskChecks.includes(item.id) || item.responses?.some((response: any) => response.userId === user?.id && response.completed)) ?? true;
  const ownPhotoCount = currentTask?.photoEvidence?.filter((photo: any) => photo.userId === user?.id).length ?? 0;

  async function captureTaskEvidence() {
    if (!selectedShopId || !currentTask || taskEvidenceBusy) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) { setError('Camera permission is required for this task evidence'); return; }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: false });
    if (result.canceled || !result.assets?.[0]) return;
    setTaskEvidenceBusy(true); setError(null);
    try {
      const asset = result.assets[0]; const form = new FormData();
      form.append('photos', { uri: asset.uri, name: asset.fileName ?? `task-${Date.now()}.jpg`, type: asset.mimeType ?? 'image/jpeg' } as any);
      await apiUpload(`/api/operations/${selectedShopId}/tasks/${currentTask.id}/photo`, form);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task evidence upload failed'); }
    finally { setTaskEvidenceBusy(false); }
  }

  async function completeTask() {
    if (!selectedShopId || !currentTask || taskBusy) return;
    setTaskBusy(true); setError(null);
    try {
      await apiRequest(`/api/tasks/${selectedShopId}/${currentTask.id}/complete`, { method: 'POST', body: JSON.stringify({ checklistIds: taskChecks }) }, true);
      setTaskChecks([]); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task completion failed'); }
    finally { setTaskBusy(false); }
  }

  async function openOrder(order: any): Promise<any | undefined> {
    if (!selectedShopId) return;
    setSelectedOrder(order); setCheckout(null); setAmount(''); setCashReceived(''); setReference(''); setVerified(false); setTender('CASH');
    try {
      const detail = await apiRequest<any>(`/api/orders/${selectedShopId}/${order.id}`);
      setSelectedOrder(detail);
      const totals = await apiRequest<any>(`/api/payments/${selectedShopId}/${order.id}/checkout`);
      setCheckout(totals); setAmount(String(totals.outstanding ?? ''));
      setCashReceived(String(totals.outstanding ?? ''));
      return detail;
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to open order details'); }
  }

  async function collectPayment() {
    if (!selectedShopId || !selectedOrder || !checkout || !verified) { setError('Confirm that the payment was independently verified'); return; }
    const entered = Number(amount); const outstanding = Number(checkout.outstanding);
    if (!Number.isFinite(entered) || entered <= 0 || entered > outstanding) { setError('Enter an amount within the outstanding balance'); return; }
    if (tender === 'CASH' && (!Number.isFinite(Number(cashReceived)) || Number(cashReceived) < entered)) { setError('Cash received must cover the payment amount'); return; }
    if (tender !== 'CASH' && !reference.trim()) { setError('Enter the UPI or card reference'); return; }
    setPaying(true); setError(null);
    try {
      await apiRequestIdempotent(`/api/payments/${selectedShopId}/${selectedOrder.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ methodCode: tender, amount: String(entered), manualConfirmed: true, ...(tender === 'CASH' ? { receivedAmount: String(Number(cashReceived)) } : { reference: reference.trim() }) }),
      }, 'payment.collect');
      await openOrder(selectedOrder); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Payment could not be recorded'); }
    finally { setPaying(false); }
  }

  async function completeTakeawayHandover() {
    if (!selectedShopId || !selectedOrder || !checkout || paying) return;
    if (selectedOrder.type !== 'TAKEAWAY' || selectedOrder.status !== 'READY' || Number(checkout.outstanding) > 0) {
      setError('A takeaway can be handed over after it is ready and fully paid');
      return;
    }
    setPaying(true); setError(null);
    try {
      await apiRequest(`/api/orders/${selectedShopId}/${selectedOrder.id}/status`, {
        method: 'POST', body: JSON.stringify({ status: 'COMPLETED' }),
      }, true);
      await openOrder(selectedOrder);
      await load();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Takeaway handover could not be recorded';
      // The server may have committed even if the response was lost; refresh before
      // asking the cashier to retry so a completed handover is shown accurately.
      const refreshed = await openOrder(selectedOrder);
      await load();
      if (refreshed?.status === 'COMPLETED') return;
      setError(message);
    } finally { setPaying(false); }
  }

  if (loading) return <SafeAreaView style={styles.center}><ActivityIndicator color={colors.primary}/><Text style={styles.muted}>Loading cashier workspace…</Text></SafeAreaView>;

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()}/> }>
      <View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.eyebrow}>{branch?.name ?? 'BRANCH'} · CASHIER</Text><Text style={styles.heading}>My dashboard</Text><Text style={styles.muted}>{new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={() => void logout()} style={styles.profile}><Text style={styles.profileText}>{user?.name?.[0] ?? 'C'}</Text></Pressable></View>
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <OperationalTaskSchedule tasks={scheduleTasks} timeZone={timeZone} now={now} userId={user?.id} note="Manager assigned"/>
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Current task</Text>
        {currentTask ? <><Text style={styles.taskTitle}>{currentTask.title}</Text><Text style={styles.muted}>{time(currentTask.scheduledStart)} – {time(currentTask.scheduledEnd)} · Assigned by manager</Text>
          {(currentTask.checklists ?? []).map((item: any) => {
            const checked = taskChecks.includes(item.id) || item.responses?.some((response: any) => response.userId === user?.id && response.completed);
            return <Pressable key={item.id} disabled={currentTask.status === 'COMPLETED' || item.responses?.some((response: any) => response.userId === user?.id && response.completed)} onPress={() => setTaskChecks((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])} style={styles.checkRow}><View style={[styles.check, checked && styles.checkOn]}><Text style={styles.checkMark}>{checked ? '✓' : ''}</Text></View><Text style={styles.verifyText}>{item.label}{item.isRequired ? ' *' : ''}</Text></Pressable>;
          })}
          {currentTask.photoRequired || currentTask.photoAllowed ? <Pressable disabled={taskEvidenceBusy} onPress={() => void captureTaskEvidence()} style={styles.evidence}><Text style={styles.evidenceText}>{taskEvidenceBusy ? 'Uploading photo…' : `${currentTask.photoRequired ? 'Required' : 'Optional'} camera evidence · ${ownPhotoCount}${currentTask.photoRequired ? `/${currentTask.requiredPhotoCount ?? 1}` : ''}`}</Text></Pressable> : null}
          {completionLocked ? <Text style={styles.muted}>Completion unlocks during the final five minutes of the task.</Text> : null}
          <SlideToComplete label="Slide to complete task" disabled={completionLocked || !requiredChecksDone || (currentTask.photoRequired && ownPhotoCount < Math.max(1, currentTask.requiredPhotoCount ?? 1)) || taskBusy} loading={taskBusy} onComplete={() => void completeTask()}/>
        </> : <Text style={styles.muted}>No active task is scheduled right now.</Text>}
      </View>

      {selectedShopId ? <CustomerVisitsPanel shopId={selectedShopId} role="CASHIER" enabled={orderWindowActive} refreshToken={visitRefreshVersion} onSelectOrder={(order) => void openOrder(order)}/> : null}

      {legacyOrders.length ? <><View style={styles.row}><Text style={styles.sectionTitle}>Unlinked historical orders</Text><Text style={styles.muted}>{legacyOrders.length} recent</Text></View>{legacyOrders.map((order) => {
        const outstanding = order.paymentCollected ? 0 : order.total != null && order.confirmedTotal != null ? Math.max(0, Number(order.total) - Number(order.confirmedTotal)) : Number(order.total ?? 0);
        const paid = order.confirmedTotal != null ? Number(order.confirmedTotal) : 0;
        const settled = order.paymentCollected || ['COMPLETED', 'PAID'].includes(order.status);
        return <Pressable key={order.id} onPress={() => void openOrder(order)} style={styles.orderCard} accessibilityRole="button" accessibilityLabel={`Order ${order.orderNumber}, ${statusLabel(order.status)}, ${money(order.total)}`}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.orderName}>{order.customerName || `#${order.orderNumber}`}</Text><Text style={styles.muted}>#{order.orderNumber} · {statusLabel(order.status)} · {order.type === 'TAKEAWAY' ? 'Takeaway' : 'Dine-in'} · {new Date(order.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</Text>{order.customerPhone ? <Text style={styles.muted}>{order.customerPhone}</Text> : null}</View><Text style={[styles.badge, settled ? styles.badgeGreen : null]}>{settled ? 'Paid' : outstanding > 0 && paid > 0 ? 'Part paid' : 'Payment due'}</Text></View><View style={styles.row}><Text style={styles.muted}>{order.items?.length ?? 0} items · {money(order.total)}</Text><Text style={styles.amountSmall}>{settled ? 'Settled' : `${money(outstanding)} due`}</Text></View></Pressable>;
      })}</> : null}
    </ScrollView>

    <Modal visible={Boolean(selectedOrder)} animationType="slide" onRequestClose={() => setSelectedOrder(null)}>
      <SafeAreaView style={styles.safe} edges={['top']}><ScrollView contentContainerStyle={styles.modalContent}>
        <Pressable onPress={() => setSelectedOrder(null)} style={styles.back}><Text style={styles.backText}>‹  All orders</Text></Pressable>
        {selectedOrder ? <><View style={styles.card}><View style={styles.row}><Text style={styles.heading}>{selectedOrder.customerName || `#${selectedOrder.orderNumber}`}</Text><Text style={styles.badge}>{statusLabel(selectedOrder.status)}</Text></View><Text style={styles.muted}>Order #{selectedOrder.orderNumber} · {selectedOrder.type === 'TAKEAWAY' ? 'Takeaway' : 'Dine-in'} · {new Date(selectedOrder.createdAt).toLocaleString('en-IN')}</Text>{selectedOrder.customerPhone ? <Text style={styles.muted}>{selectedOrder.customerPhone}</Text> : null}<Text style={styles.sectionTitle}>Order items</Text>{(selectedOrder.items ?? []).map((item: any) => <View key={item.id} style={styles.line}><Text style={styles.itemName}>{item.nameSnapshot ?? item.name} × {item.quantity}</Text><Text style={styles.itemName}>{money(item.lineTotal)}</Text></View>)}<View style={styles.line}><Text style={styles.itemName}>Total</Text><Text style={styles.itemName}>{money(selectedOrder.total)}</Text></View><View style={styles.line}><Text style={styles.muted}>Paid</Text><Text style={styles.muted}>{money(checkout?.collected ?? selectedOrder.confirmedTotal)}</Text></View><View style={styles.line}><Text style={styles.itemName}>Outstanding</Text><Text style={styles.itemName}>{money(checkout?.outstanding ?? selectedOrder.total)}</Text></View></View>
        {checkout && Number(checkout.outstanding) > 0 && !['CANCELLED', 'COMPLETED'].includes(selectedOrder.status) ? <View style={styles.card}><Text style={styles.sectionTitle}>Collect payment</Text><Text style={styles.muted}>Record only after checking the actual tender.</Text><View style={styles.tenders}>{(['CASH', 'UPI', 'CARD'] as Tender[]).map((method) => <Pressable key={method} onPress={() => setTender(method)} style={[styles.tender, tender === method && styles.tenderActive]}><Text style={[styles.tenderText, tender === method && styles.tenderTextActive]}>{method}</Text></Pressable>)}</View><Text style={styles.label}>Amount · up to {money(checkout.outstanding)}</Text><TextInput keyboardType="decimal-pad" value={amount} onChangeText={setAmount} style={styles.input}/>{tender === 'CASH' ? <><Text style={styles.label}>Cash received</Text><TextInput keyboardType="decimal-pad" value={cashReceived} onChangeText={setCashReceived} style={styles.input}/></> : <><Text style={styles.label}>{tender} transaction reference</Text><TextInput value={reference} onChangeText={setReference} autoCapitalize="characters" style={styles.input}/></>}<Pressable onPress={() => setVerified((value) => !value)} style={styles.verify}><View style={[styles.check, verified && styles.checkOn]}><Text style={styles.checkMark}>{verified ? '✓' : ''}</Text></View><Text style={styles.verifyText}>I independently verified the actual payment</Text></Pressable><SlideToComplete label={selectedOrder.type === 'DINE_IN' && Number(amount) >= Number(checkout.outstanding) ? 'Collect Payment & Complete' : 'Slide to record payment'} disabled={!verified || paying || !amount} loading={paying} onComplete={() => void collectPayment()}/></View> : checkout ? <View style={styles.card}><Text style={styles.sectionTitle}>Payment settled</Text><Text style={styles.muted}>No outstanding balance remains.</Text></View> : null}
        {checkout && selectedOrder.type === 'TAKEAWAY' && Number(checkout.outstanding) === 0 && !['COMPLETED', 'CANCELLED'].includes(selectedOrder.status) ? <View style={styles.card}><Text style={styles.sectionTitle}>{selectedOrder.status === 'READY' ? 'Ready for customer handover' : 'Paid · awaiting kitchen handover'}</Text><Text style={styles.muted}>{selectedOrder.status === 'READY' ? 'Confirm handover only after the customer receives the food.' : 'Payment is settled. This visit stays ongoing until the food is ready and handed to the customer.'}</Text>{selectedOrder.status === 'READY' ? <SlideToComplete label="Confirm customer handover" disabled={paying} loading={paying} onComplete={() => void completeTakeawayHandover()}/> : null}</View> : null}
        </> : null}
      </ScrollView></SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:colors.background},center:{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.background},content:{padding:spacing.lg,paddingBottom:36},modalContent:{padding:spacing.lg,paddingBottom:48},header:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:20},eyebrow:{fontSize:10,fontWeight:'900',letterSpacing:.7,color:colors.primary},heading:{fontSize:25,fontWeight:'900',color:colors.text,marginTop:4},muted:{fontSize:12,color:colors.muted,marginTop:4},profile:{width:42,height:42,borderRadius:21,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'},profileText:{fontWeight:'900',color:colors.primary,fontSize:17},row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10,marginTop:10},sectionTitle:{fontSize:16,fontWeight:'900',color:colors.text},taskList:{gap:9,paddingVertical:10},taskTile:{width:142,minHeight:110,padding:12,borderRadius:radius.lg,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},taskDone:{backgroundColor:colors.greenSoft,borderColor:'#B7DCC3'},taskOverdue:{backgroundColor:colors.redSoft,borderColor:'#F1BDB7'},taskTime:{fontSize:10,color:colors.muted,fontWeight:'700'},taskTitle:{fontSize:13,color:colors.text,fontWeight:'900',marginTop:8},taskState:{fontSize:10,color:colors.primary,fontWeight:'800',marginTop:7},card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.md,marginVertical:10},badge:{fontSize:10,color:'#9D5B00',backgroundColor:colors.amberSoft,paddingHorizontal:8,paddingVertical:5,borderRadius:radius.pill,fontWeight:'900',overflow:'hidden'},badgeGreen:{color:colors.green,backgroundColor:colors.greenSoft},orderCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.md,marginTop:9},orderName:{fontSize:14,fontWeight:'900',color:colors.text},amountSmall:{fontSize:13,fontWeight:'900',color:colors.text},error:{backgroundColor:colors.redSoft,color:colors.red,padding:10,borderRadius:radius.md,marginVertical:8,fontSize:12},back:{paddingVertical:12},backText:{fontWeight:'900',fontSize:15,color:colors.primary},line:{flexDirection:'row',justifyContent:'space-between',gap:8,paddingVertical:10,borderBottomWidth:1,borderBottomColor:colors.line},itemName:{fontSize:13,fontWeight:'700',color:colors.text,flex:1},tenders:{flexDirection:'row',gap:8,marginTop:12},tender:{flex:1,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingVertical:10,alignItems:'center'},tenderActive:{backgroundColor:colors.primary,borderColor:colors.primary},tenderText:{fontSize:11,fontWeight:'900',color:colors.text},tenderTextActive:{color:colors.white},label:{fontSize:11,fontWeight:'800',color:colors.text,marginTop:12},input:{borderWidth:1,borderColor:colors.line,borderRadius:radius.md,padding:11,color:colors.text,marginTop:5},verify:{flexDirection:'row',alignItems:'center',gap:9,marginVertical:14},check:{width:20,height:20,borderWidth:1.5,borderColor:colors.line,borderRadius:5,alignItems:'center',justifyContent:'center'},checkOn:{backgroundColor:colors.primary,borderColor:colors.primary},checkMark:{color:colors.white,fontWeight:'900'},checkRow:{flexDirection:'row',alignItems:'center',gap:9,marginTop:12},evidence:{height:42,borderWidth:1,borderColor:colors.primary,borderRadius:radius.md,alignItems:'center',justifyContent:'center',marginVertical:10},evidenceText:{color:colors.primary,fontWeight:'800',fontSize:12},verifyText:{flex:1,color:colors.text,fontSize:12,fontWeight:'700'},
});
