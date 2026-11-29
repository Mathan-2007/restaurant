import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuthStore } from '../stores/authStore';
import * as ImagePicker from 'expo-image-picker';
import { apiRequest, apiUpload } from '../services/api';
import { SlideToComplete } from '../components/SlideToComplete';
import { colors, radius, spacing } from '../theme/theme';
import { connectShopSocket, disconnectShopSocket } from '../services/socket';
import { CustomerVisitsPanel } from '../components/CustomerVisitsPanel';
import type { VisitOrder } from '../components/OrderTakingInterface';

export function DashboardScreen() {
  const { user, selectedShopId, setSelectedShop, logout } = useAuthStore();
  const [dashboard, setDashboard] = useState<any>(null);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [completing, setCompleting] = useState(false);
  const [selectedChecklistIds, setSelectedChecklistIds] = useState<string[]>([]);
  const [photoCount, setPhotoCount] = useState(0);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shopSettings, setShopSettings] = useState<any>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [servicingOrder, setServicingOrder] = useState<VisitOrder | null>(null);
  const [orderActionBusy, setOrderActionBusy] = useState(false);
  const [visitRefreshVersion, setVisitRefreshVersion] = useState(0);
  const [clockNow, setClockNow] = useState(() => new Date());
  const seenEventIds = useRef(new Set<string>());
  const scheduleListRef = useRef<FlatList>(null);
  const loadSequence = useRef(0);

  async function load() {
    if (!selectedShopId) { setLoading(false); setError('No branch is assigned to this account'); return; }
    const sequence = ++loadSequence.current;
    setError(null);
    try {
      const taskData = await apiRequest<any>(`/api/tasks/${selectedShopId}`);
      if (sequence !== loadSequence.current) return;
      setTasks(Array.isArray(taskData) ? taskData : taskData.tasks ?? []);
      if (user?.role === 'MANAGER' || user?.role === 'ADMIN') {
        const shopData = await apiRequest<any>(`/api/shops/${selectedShopId}/dashboard`);
        if (sequence !== loadSequence.current) return;
        setDashboard(shopData);
        setShopSettings(shopData?.shop?.settings ?? null);
      } else {
        const shops = await apiRequest<any>('/api/shops');
        if (sequence !== loadSequence.current) return;
        const selected = (Array.isArray(shops) ? shops : []).find((shop: any) => shop.id === selectedShopId);
        setShopSettings(selected?.settings ?? null);
        setDashboard(selected ?? null);
      }
    } catch (cause) { if (sequence === loadSequence.current) setError(cause instanceof Error ? cause.message : 'Unable to load operations'); }
    finally { if (sequence === loadSequence.current) setLoading(false); }
  }
  useEffect(() => {
    // Clear branch-bound content only on a branch switch, not on routine socket refreshes.
    setTasks([]); setDashboard(null); setShopSettings(null); setSelectedTaskId(null); setLoading(true);
    void load();
  }, [selectedShopId]);
  useEffect(() => {
    const timer = setInterval(() => setClockNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (loading || !tasks.length) return;
    const sorted = [...tasks].sort((a, b) => new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime());
    const nowMs = Date.now();
    const activeIndex = sorted.findIndex((task) => {
      if (task.status === 'COMPLETED' || task.status === 'CANCELLED') return false;
      if (task.status === 'OVERDUE') return true;
      const start = new Date(task.scheduledStart).getTime();
      const end = new Date(task.scheduledEnd).getTime();
      return (start <= nowMs && end >= nowMs) || ['IN_PROGRESS','AVAILABLE','AWAITING_APPROVAL','AWAITING_EVIDENCE'].includes(task.status);
    });
    if (activeIndex >= 0) {
      scheduleListRef.current?.scrollToIndex({ index: activeIndex, animated: true, viewPosition: 0.5 });
      const activeTask = sorted[activeIndex];
      setSelectedTaskId((id) => id && tasks.some((task) => task.id === id) ? id : activeTask.id);
    }
  }, [tasks, loading]);

  useEffect(() => {
    if (!selectedShopId) return;
    let unsubscribe = () => {};
    void connectShopSocket(selectedShopId, (_eventName, eventId) => {
      if (eventId && seenEventIds.current.has(eventId)) return;
      if (eventId) seenEventIds.current.add(eventId);
      void load();
    }).then((cleanup) => { unsubscribe = cleanup; });
    return () => { unsubscribe(); disconnectShopSocket(); };
  }, [selectedShopId]);

  async function captureEvidence(taskId: string) {
    if (!selectedShopId || evidenceBusy) return;
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) { setError('Camera permission is required for task evidence'); return; }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: false });
    if (result.canceled || !result.assets?.[0]) return;
    setEvidenceBusy(true); setError(null);
    try {
      const asset = result.assets[0];
      const form = new FormData();
      form.append('photos', { uri: asset.uri, name: asset.fileName ?? `task-${Date.now()}.jpg`, type: asset.mimeType ?? 'image/jpeg' } as any);
      await apiUpload(`/api/operations/${selectedShopId}/tasks/${taskId}/photo`, form);
      setPhotoCount((count) => count + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Evidence upload failed'); }
    finally { setEvidenceBusy(false); }
  }

  async function completeCurrent(taskId: string) {
    if (!selectedShopId || completing) return;
    setCompleting(true); setError(null);
    try {
      await apiRequest<any>(`/api/tasks/${selectedShopId}/${taskId}/complete`, { method: 'POST', body: JSON.stringify({ checklistIds: selectedChecklistIds }) }, true);
      setSelectedChecklistIds([]); setPhotoCount(0);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task completion failed'); }
    finally { setCompleting(false); }
  }

  function toggleChecklist(checklistId: string) {
    setSelectedChecklistIds((ids) => ids.includes(checklistId) ? ids.filter((id) => id !== checklistId) : [...ids, checklistId]);
  }

  async function openServiceOrder(order: VisitOrder) {
    if (!selectedShopId) return;
    try {
      const detail = await apiRequest<VisitOrder>(`/api/orders/${selectedShopId}/${order.id}`);
      setServicingOrder(detail);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to open this order'); }
  }

  async function updateServiceOrder(status: 'SERVED' | 'COMPLETED') {
    if (!selectedShopId || !servicingOrder || orderActionBusy) return;
    setOrderActionBusy(true); setError(null);
    try {
      await apiRequest(`/api/orders/${selectedShopId}/${servicingOrder.id}/status`, { method: 'POST', body: JSON.stringify({ status }) }, true);
      const detail = await apiRequest<VisitOrder>(`/api/orders/${selectedShopId}/${servicingOrder.id}`);
      setServicingOrder(detail); setVisitRefreshVersion((version) => version + 1); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Order status could not be updated'); }
    finally { setOrderActionBusy(false); }
  }

  async function requestOrderPayment() {
    if (!selectedShopId || !servicingOrder || orderActionBusy) return;
    setOrderActionBusy(true); setError(null);
    try {
      await apiRequest(`/api/payments/${selectedShopId}/${servicingOrder.id}/request`, { method: 'POST' }, true);
      const detail = await apiRequest<VisitOrder>(`/api/orders/${selectedShopId}/${servicingOrder.id}`);
      setServicingOrder(detail); setVisitRefreshVersion((version) => version + 1); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Payment request could not be sent'); }
    finally { setOrderActionBusy(false); }
  }

  if (loading) return <SafeAreaView style={styles.center}><ActivityIndicator size="large" color={colors.primary}/><Text style={styles.loadingText}>Loading today’s work…</Text></SafeAreaView>;

  const now = clockNow;
  const scheduleTasks = [...tasks].sort((a, b) => new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime());
  const completed = tasks.filter((task) => task.status === 'COMPLETED').length;
  const ongoing = scheduleTasks.filter((task) => {
    const active = ['IN_PROGRESS', 'AVAILABLE', 'AWAITING_APPROVAL', 'AWAITING_EVIDENCE'].includes(task.status);
    const started = task.status === 'SCHEDULED' && new Date(task.scheduledStart).getTime() <= now.getTime() && new Date(task.scheduledEnd).getTime() >= now.getTime();
    return active || started;
  });
  const currentTask = scheduleTasks.find((task) => task.id === selectedTaskId) ?? ongoing[0] ?? null;
  const nextTask = scheduleTasks.find((task) => task.status === 'SCHEDULED' && new Date(task.scheduledStart).getTime() > now.getTime()) ?? null;
  const branchName = [...(user?.managerShops ?? []), ...(user?.employeeShops ?? [])].find((shop) => shop.id === selectedShopId)?.name;
  const branchTimeZone = shopSettings?.timezone ?? 'Asia/Kolkata';
  const formatTime = (value: string | Date) => new Intl.DateTimeFormat('en-IN', { timeZone: branchTimeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(value));
  const formatDate = (value: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: branchTimeZone, weekday: 'short', day: 'numeric', month: 'short' }).format(value);

  const orderWindowActive = (user?.role === 'WAITER' || user?.role === 'CASHIER') && tasks.some((task) => {
    const member = task.members?.find((row: any) => row.userId === user.id);
    const activeStatuses = ['SCHEDULED', 'AVAILABLE', 'IN_PROGRESS'];
    return task.operationalType === 'ORDER_TAKING'
      && activeStatuses.includes(task.status)
      && activeStatuses.includes(member?.status)
      && new Date(task.scheduledStart).getTime() <= now.getTime()
      && now.getTime() < new Date(task.scheduledEnd).getTime();
  });

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={loading} onRefresh={load}/> }>
      <View style={styles.header}><View><Text style={styles.headerName}>{user?.name ?? 'Team member'}</Text><Text style={styles.meta}>{branchName ?? 'Branch'} · {user?.role.replace('_',' ')} · {formatDate(now)}</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={logout} style={styles.profile}><Text style={styles.profileText}>{user?.name?.[0] ?? 'R'}</Text></Pressable></View>

      {user?.role === 'MANAGER' && (user.managerShops.length > 1) ? <View style={styles.branchRow}>{user.managerShops.map((shop) => <Pressable key={shop.id} onPress={() => setSelectedShop(shop.id)} style={[styles.branchChip, selectedShopId === shop.id && styles.branchChipActive]}><Text style={[styles.branchChipText, selectedShopId === shop.id && styles.branchChipTextActive]}>{shop.name}</Text></Pressable>)}</View> : null}

      {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}

      <View style={styles.scheduleSection}><Text style={styles.sectionTitle}>Today’s schedule</Text><FlatList ref={scheduleListRef} data={scheduleTasks} horizontal showsHorizontalScrollIndicator={false} keyExtractor={(task) => task.id} getItemLayout={(_, index) => ({ length: 168, offset: 168 * index, index })} onScrollToIndexFailed={(info) => scheduleListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true })} contentContainerStyle={styles.scheduleList} renderItem={({ item: task }) => {
        const start = new Date(task.scheduledStart).getTime();
        const end = new Date(task.scheduledEnd).getTime();
        const completedTask = task.status === 'COMPLETED';
        const overdueTask = task.status === 'OVERDUE' || (!completedTask && task.status !== 'CANCELLED' && end < now.getTime());
        const upcomingTask = start > now.getTime() && task.status === 'SCHEDULED';
        const tone = completedTask ? colors.green : overdueTask ? colors.red : upcomingTask ? '#9A9A9A' : '#C87818';
        const soft = completedTask ? colors.greenSoft : overdueTask ? colors.redSoft : upcomingTask ? '#F1F1F1' : colors.primarySoft;
        const label = completedTask ? 'Completed' : overdueTask ? 'Overdue' : upcomingTask ? 'Upcoming' : 'Ongoing';
        const icon = completedTask ? '✓' : overdueTask ? '!' : upcomingTask ? '🔒' : '◉';
        return <Pressable onPress={() => setSelectedTaskId(task.id)} style={[styles.scheduleCard, { borderColor: selectedTaskId === task.id ? tone : colors.line, backgroundColor: soft }]} accessibilityRole="button" accessibilityLabel={`${task.title}, ${label}`} accessibilityState={{selected:selectedTaskId===task.id}}><View style={styles.scheduleCardTop}><Text style={[styles.scheduleIcon, { color: tone }]}>{icon}</Text><Text style={[styles.scheduleStatus, { color: tone }]}>{label}</Text></View><Text numberOfLines={2} style={styles.scheduleName}>{task.title}</Text><Text style={styles.scheduleTime}>{formatTime(task.scheduledStart)} – {formatTime(task.scheduledEnd)}</Text></Pressable>;
      }}/>
      </View>

      <View style={styles.section}><Text style={[styles.sectionLabel, { color: colors.primary }]}>CURRENT TASK</Text>
        {orderWindowActive ? <View style={styles.emptyCard}><Text style={styles.emptyTitle}>Order-taking task is active</Text><Text style={styles.emptyText}>Register a customer below to open their order workspace.</Text></View> : currentTask ? (() => {
          const task = currentTask;
          const isOverdue = task.status === 'OVERDUE' || (new Date(task.scheduledEnd).getTime() < now.getTime() && task.status !== 'COMPLETED');
          const completedTask = task.status === 'COMPLETED';
          const notStarted = new Date(task.scheduledStart).getTime() > now.getTime();
          const earliestCompletion = new Date(Math.max(new Date(task.scheduledStart).getTime(), new Date(task.scheduledEnd).getTime() - 5 * 60 * 1000));
          const tooEarly = now.getTime() < earliestCompletion.getTime();
          const ownEvidenceCount = task.photoEvidence?.filter((photo: any) => photo.userId === user?.id).length ?? photoCount;
          const requiredComplete = task.checklists?.every((item: any) => !item.isRequired || selectedChecklistIds.includes(item.id) || item.responses?.some((response: any) => response.userId === user?.id && response.completed)) ?? true;
          const evidenceComplete = !task.photoRequired || ownEvidenceCount >= Math.max(1, task.requiredPhotoCount ?? 1);
          return <View style={[styles.taskCard, isOverdue ? styles.overdueCard : null]}><View style={styles.cardTitleRow}><Text style={styles.cardTitle}>{task.title}</Text><Status tone={completedTask ? 'green' : isOverdue ? 'red' : notStarted ? 'orange' : 'amber'}>{completedTask ? 'Completed · read only' : isOverdue ? 'Overdue' : notStarted ? 'Locked · upcoming' : 'In progress'}</Status></View><Text style={styles.cardDescription}>{task.description ?? 'Follow the assigned instructions and complete every required step.'}</Text><Text style={styles.schedule}>{formatTime(task.scheduledStart)} — {formatTime(task.scheduledEnd)}</Text>
            {task.checklists?.length ? <View style={styles.checklist}>{task.checklists.map((item: any) => { const selected = selectedChecklistIds.includes(item.id) || item.responses?.some((response: any) => response.userId === user?.id && response.completed); return <Pressable key={item.id} disabled={notStarted || completedTask} onPress={() => toggleChecklist(item.id)} style={styles.checkRow} accessibilityRole="checkbox" accessibilityState={{checked:Boolean(selected),disabled:notStarted || completedTask}}><View style={[styles.checkBox, selected && styles.checkBoxDone]}><Text style={styles.checkMark}>{selected ? '✓' : ''}</Text></View><Text style={[styles.checkLabel, (notStarted || completedTask) && {color:colors.muted}]}>{item.label}{item.isRequired ? ' *' : ''}</Text></Pressable>; })}</View> : null}
            {task.photoAllowed || task.photoRequired ? <Pressable disabled={evidenceBusy || notStarted || completedTask} onPress={() => captureEvidence(task.id)} style={styles.evidenceButton}><Text style={styles.evidenceText}>{evidenceBusy ? 'Uploading evidence…' : `${task.photoRequired ? 'Required' : 'Optional'} camera evidence · ${ownEvidenceCount}${task.photoRequired ? `/${task.requiredPhotoCount ?? 1}` : ''}`}</Text></Pressable> : null}
            {tooEarly ? <Text style={styles.lockedNote}>Completion unlocks at {earliestCompletion.toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}.</Text> : null}
            {!completedTask ? <SlideToComplete label="Slide to complete" disabled={notStarted || isOverdue || tooEarly || !requiredComplete || !evidenceComplete} loading={completing} onComplete={() => completeCurrent(task.id)} /> : null}
          </View>;
        })() : <View style={styles.emptyCard}><Text style={styles.emptyTitle}>No active task</Text><Text style={styles.emptyText}>There is no scheduled task in progress right now.</Text></View>}
      </View>

      {(user?.role === 'WAITER' || user?.role === 'CASHIER') && selectedShopId ? <View style={styles.section}><CustomerVisitsPanel shopId={selectedShopId} role={user.role} enabled={orderWindowActive} refreshToken={visitRefreshVersion} onSelectOrder={(order) => void openServiceOrder(order)}/></View> : null}

      {nextTask ? <View style={styles.section}><Text style={styles.sectionLabel}>NEXT · UPCOMING TASK</Text><View style={styles.upcomingCard}><View><Text style={styles.cardTitle}>{nextTask.title}</Text><Text style={styles.cardMeta}>{formatTime(nextTask.scheduledStart)} – {formatTime(nextTask.scheduledEnd)}</Text></View><Text style={styles.lockIcon}>🔒</Text></View></View> : null}

      <View style={styles.section}><View style={styles.completedHeader}><Text style={styles.sectionTitle}>Completed task history</Text></View>{tasks.filter((task)=>task.status==='COMPLETED').slice(0,10).map((task)=><View key={task.id} style={styles.completedRow}><View style={styles.doneIcon}><Text style={styles.doneIconText}>✓</Text></View><View style={{flex:1}}><Text style={styles.completedName}>{task.title}</Text><Text style={styles.completedMeta}>{task.completedAt ? `Completed ${new Date(task.completedAt).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}` : 'Completed'}</Text></View></View>)}{completed === 0 ? <View style={styles.emptyCard}><Text style={styles.emptyText}>No completed tasks yet.</Text></View> : null}</View>

      <Text style={styles.connection}>{dashboard ? '● Live data connected' : '○ Waiting for backend'}</Text>
    </ScrollView>
    <Modal visible={Boolean(servicingOrder)} animationType="slide" onRequestClose={() => setServicingOrder(null)}>
      <SafeAreaView style={styles.safe} edges={['top']}><ScrollView contentContainerStyle={styles.modalOrder}>
        <Pressable accessibilityRole="button" onPress={() => setServicingOrder(null)} style={styles.back}><Text style={styles.backText}>‹  Customer workspace</Text></Pressable>
        {servicingOrder ? <>
          <View style={styles.taskCard}><View style={styles.cardTitleRow}><Text style={styles.cardTitle}>Order #{servicingOrder.orderNumber}</Text><Status tone={servicingOrder.status === 'COMPLETED' ? 'green' : servicingOrder.status === 'READY' ? 'orange' : 'amber'}>{servicingOrder.status.replaceAll('_', ' ')}</Status></View>
            <Text style={styles.cardDescription}>{servicingOrder.type === 'DINE_IN' ? 'Dine-in' : 'Takeaway'} · ₹{Number(servicingOrder.total).toFixed(2)}</Text>
            <Text style={styles.sectionTitle}>Kitchen progress</Text><Text style={styles.cardMeta}>{servicingOrder.kitchenTickets?.[0]?.status?.replaceAll('_', ' ') ?? servicingOrder.status.replaceAll('_', ' ')}</Text>
            {servicingOrder.items.map((item) => <View key={item.id} style={styles.orderLine}><Text style={styles.orderLineName}>{item.nameSnapshot} × {item.quantity}{item.instructions ? ` · ${item.instructions}` : ''}</Text><Text style={styles.orderLineMoney}>₹{Number(item.lineTotal).toFixed(2)}</Text></View>)}
            {servicingOrder.status === 'READY' && servicingOrder.type === 'DINE_IN' ? <Pressable disabled={orderActionBusy} onPress={() => void updateServiceOrder('SERVED')} style={styles.serviceButton}><Text style={styles.serviceButtonText}>{orderActionBusy ? 'Updating…' : 'Confirm served'}</Text></Pressable> : null}
            {servicingOrder.status === 'SERVED' && servicingOrder.type === 'DINE_IN' ? <Pressable disabled={orderActionBusy} onPress={() => void requestOrderPayment()} style={styles.serviceButton}><Text style={styles.serviceButtonText}>{orderActionBusy ? 'Sending…' : 'Request payment from cashier'}</Text></Pressable> : null}
            {servicingOrder.status === 'AWAITING_PAYMENT' ? <Text style={styles.cardMeta}>Payment requested · waiting for cashier verification</Text> : null}
            {servicingOrder.paymentCollected ? <Text style={styles.cardMeta}>Payment verified by cashier</Text> : null}
          </View>
          {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}
        </> : null}
      </ScrollView></SafeAreaView>
    </Modal>
  </SafeAreaView>;
}

function Status({ children, tone = 'amber' }: { children: React.ReactNode; tone?: 'amber' | 'green' | 'red' | 'orange' }) {
  const background = tone === 'green' ? colors.greenSoft : tone === 'red' ? colors.redSoft : tone === 'orange' ? colors.primarySoft : colors.amberSoft;
  const color = tone === 'green' ? colors.green : tone === 'red' ? colors.red : tone === 'orange' ? colors.primary : '#B97719';
  return <View style={[styles.status, { backgroundColor: background }]}><Text style={[styles.statusText, { color }]}>{children}</Text></View>;
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:colors.background},center:{flex:1,justifyContent:'center',alignItems:'center',backgroundColor:colors.background},loadingText:{marginTop:12,color:colors.muted},scroll:{padding:spacing.lg,paddingBottom:36},modalOrder:{padding:spacing.lg,paddingBottom:36},back:{paddingVertical:12},backText:{color:colors.primary,fontSize:14,fontWeight:'900'},serviceButton:{minHeight:46,alignItems:'center',justifyContent:'center',backgroundColor:colors.primary,borderRadius:radius.md,marginTop:12},serviceButtonText:{color:colors.white,fontWeight:'900'},orderLine:{flexDirection:'row',justifyContent:'space-between',gap:8,paddingVertical:8,borderBottomWidth:1,borderBottomColor:colors.line},orderLineName:{flex:1,color:colors.text,fontSize:12},orderLineMoney:{color:colors.text,fontSize:12,fontWeight:'800'},header:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:16},headerName:{fontSize:18,fontWeight:'900',color:colors.text},date:{color:colors.primary,fontSize:12,fontWeight:'800'},greeting:{fontSize:25,fontWeight:'900',color:colors.text,marginTop:2},meta:{color:colors.muted,marginTop:3,fontSize:12},profile:{width:40,height:40,borderRadius:20,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'},profileText:{color:colors.primary,fontWeight:'900'},evidenceButton:{height:44,borderRadius:radius.md,borderWidth:1,borderColor:colors.primary,alignItems:'center',justifyContent:'center',marginBottom:10},evidenceText:{color:colors.primary,fontWeight:'800'},
  progressCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg,marginBottom:16},progressTop:{flexDirection:'row',justifyContent:'space-between'},sectionTitle:{fontSize:16,fontWeight:'900',color:colors.text},progressCount:{color:colors.primary,fontWeight:'800',fontSize:12},progressTrack:{height:7,borderRadius:radius.pill,backgroundColor:'#F2EDE7',marginTop:12,overflow:'hidden'},progressFill:{height:'100%',backgroundColor:colors.primary,borderRadius:radius.pill},progressStats:{flexDirection:'row',justifyContent:'space-between',marginTop:10},statText:{color:colors.muted,fontSize:11},section:{marginBottom:16},sectionLabel:{fontSize:11,letterSpacing:.6,fontWeight:'900',color:colors.muted,marginBottom:8},compactCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg},cardTitleRow:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',gap:8},cardTitle:{flex:1,fontSize:16,fontWeight:'900',color:colors.text},cardMeta:{color:colors.muted,fontSize:12,marginTop:6},status:{borderRadius:radius.pill,paddingHorizontal:8,paddingVertical:4},statusText:{fontSize:10,fontWeight:'800'},taskCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:'#FFBEA0',borderRadius:radius.lg,padding:spacing.lg},overdueCard:{borderColor:colors.red},cardDescription:{color:colors.muted,marginTop:8,fontSize:13,lineHeight:19},schedule:{color:colors.text,marginTop:8,fontSize:12,fontWeight:'700'},checklist:{marginTop:10,marginBottom:14,gap:8},checkRow:{flexDirection:'row',alignItems:'center',gap:8},checkBox:{width:18,height:18,borderRadius:5,borderWidth:1.5,borderColor:'#BDB7B0',alignItems:'center',justifyContent:'center'},checkBoxDone:{borderColor:colors.primary,backgroundColor:colors.primary},checkMark:{color:'#fff',fontWeight:'900',fontSize:12},checkLabel:{fontSize:13,color:colors.text},branchRow:{flexDirection:'row',gap:8,marginBottom:12},branchChip:{borderWidth:1,borderColor:colors.line,borderRadius:radius.pill,paddingHorizontal:12,paddingVertical:8},branchChipActive:{backgroundColor:colors.primary,borderColor:colors.primary},branchChipText:{color:colors.muted,fontWeight:'700'},branchChipTextActive:{color:'#fff'},
  emptyCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.xl,alignItems:'center'},emptyTitle:{fontWeight:'900',color:colors.text},emptyText:{color:colors.muted,marginTop:5,textAlign:'center'},upcomingCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},chevron:{fontSize:24,color:colors.muted},completedHeader:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:8},viewAll:{color:colors.primary,fontSize:12,fontWeight:'800'},completedRow:{height:58,flexDirection:'row',alignItems:'center',backgroundColor:colors.surface,borderBottomWidth:1,borderBottomColor:colors.line,gap:10},doneIcon:{width:24,height:24,borderRadius:12,backgroundColor:colors.greenSoft,alignItems:'center',justifyContent:'center'},doneIconText:{color:colors.green,fontWeight:'900'},completedName:{fontWeight:'800',color:colors.text,fontSize:13},completedMeta:{color:colors.muted,fontSize:11,marginTop:2},connection:{textAlign:'center',color:colors.green,fontSize:11,marginTop:8},error:{backgroundColor:colors.redSoft,borderRadius:radius.md,padding:12,marginBottom:12},errorText:{color:colors.red},
  scheduleSection:{marginBottom:16},scheduleList:{paddingRight:spacing.lg},scheduleCard:{width:168,height:96,borderRadius:radius.lg,borderWidth:1,justifyContent:'center',padding:spacing.md,marginRight:12},scheduleCardTop:{flexDirection:'row',alignItems:'center',marginBottom:4,gap:6},scheduleIcon:{fontSize:15,fontWeight:'900'},scheduleStatus:{fontSize:11,fontWeight:'800'},scheduleName:{fontWeight:'800',color:colors.text,fontSize:13},scheduleTime:{color:colors.muted,fontSize:11,marginTop:4},lockedNote:{color:colors.red,fontSize:12,fontWeight:'700',marginBottom:8},lockIcon:{fontSize:20},
});
