import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { apiRequest } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { ManagerHeader } from '../components/ManagerHeader';
import { colors, radius, spacing } from '../theme/theme';
import { dateTimeInZone, dateKeyInZone } from '../utils/branchTime';
import { tasksForBranchDate } from '../utils/operationalSchedule';

type Task = { id: string; title: string; status: string; scheduledStart: string; scheduledEnd: string; operationalType?: string; description?: string; photoEvidence?: unknown[] };
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const nextDateKey = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};
const timeLabel = (value: string, timezone: string) => new Intl.DateTimeFormat('en-IN', { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(value));

export function ManagerHomeScreen() {
  const { selectedShopId } = useAuthStore();
  const navigation = useNavigation<any>();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [shifts, setShifts] = useState<any[]>([]);
  const [menu, setMenu] = useState<any[]>([]);
  const [foodReports, setFoodReports] = useState<any[]>([]);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [day, setDay] = useState(dateKey(new Date()));
  const dayManuallyChanged = useRef(false);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!selectedShopId) { setLoading(false); return; }
    setError(null);
    try {
      const [branchData] = await Promise.all([apiRequest<any>(`/api/shops/${selectedShopId}/settings`)]);
      const zone = branchData?.shop?.timezone ?? 'Asia/Kolkata';
      if (!dayManuallyChanged.current) setDay(dateKeyInZone(new Date(), zone));
      const dayStart = dateTimeInZone(day, '00:00', zone).toISOString();
      const dayEnd = dateTimeInZone(nextDateKey(day), '00:00', zone).toISOString();
      const [taskData, employeeData, shiftData, menuData, foodData] = await Promise.all([
        apiRequest<any>(`/api/tasks/${selectedShopId}`),
        apiRequest<any>(`/api/employees/${selectedShopId}?limit=50`),
        apiRequest<any>(`/api/employees/${selectedShopId}/shifts?start=${encodeURIComponent(dayStart)}&end=${encodeURIComponent(dayEnd)}`),
        apiRequest<any>(`/api/menu/${selectedShopId}`),
        apiRequest<any>(`/api/operations/${selectedShopId}/remaining-food`),
      ]);
      const list = Array.isArray(taskData) ? taskData : taskData?.items ?? [];
      setTasks(list);
      setEmployees(employeeData?.items ?? []);
      setShifts(Array.isArray(shiftData) ? shiftData : []);
      setMenu(Array.isArray(menuData) ? menuData : []);
      setFoodReports(foodData?.records ?? []);
      setTimezone(zone);
      setSelectedTask((current) => current && list.some((task: Task) => task.id === current.id) ? list.find((task: Task) => task.id === current.id) : null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load store operations'); }
    finally { setLoading(false); }
  }, [selectedShopId, day]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const dayTasks = tasksForBranchDate(tasks, timezone, day);
  const now = Date.now();
  const overdue = dayTasks.filter((task) => task.status === 'OVERDUE' || (!['COMPLETED', 'CANCELLED'].includes(task.status) && Date.parse(task.scheduledEnd) < now));
  const awaiting = dayTasks.filter((task) => task.status === 'AWAITING_APPROVAL');
  const onDuty = shifts.filter((shift) => shift.attendance?.checkedInAt && !shift.attendance?.checkedOutAt).length;
  const openCount = dayTasks.filter((task) => !['COMPLETED', 'CANCELLED'].includes(task.status)).length;
  const unavailable = menu.flatMap((category) => category.items ?? []).filter((item: any) => !item.active || item.soldOut).length;
  const pendingFood = foodReports.filter((report) => report.reviewStatus === 'PENDING');
  const needsAttention = [...overdue.map((task) => ({ task, detail: 'Overdue task' })), ...awaiting.map((task) => ({ task, detail: 'Task approval needed' }))];

  if (loading && !tasks.length) return <SafeAreaView style={styles.safe}><ManagerHeader title="Store overview"/><View style={styles.center}><ActivityIndicator color={colors.primary}/><Text style={styles.muted}>Loading branch activity…</Text></View></SafeAreaView>;
  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ManagerHeader title="Store overview"/>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={load}/> }>
      <Text style={styles.eyebrow}>MANAGER WORKSPACE</Text><Text style={styles.subtitle}>Manage your team and service.</Text>
      <View style={styles.dayRow}><Text style={styles.sectionTitle}>Store schedule</Text><TextInput accessibilityLabel="Schedule date, YYYY-MM-DD" value={day} onChangeText={(value) => { dayManuallyChanged.current = true; setDay(value); }} style={styles.dayInput} placeholder="YYYY-MM-DD"/></View>
      <View style={styles.metrics}>
        <Metric label="On duty now" value={String(onDuty)}/><Metric label="Open assignments" value={String(openCount)}/><Metric label="Awaiting review" value={String(awaiting.length + pendingFood.length)}/><Metric label="Overdue" value={String(overdue.length)} danger={overdue.length > 0}/>
      </View>
      <Pressable onPress={() => navigation.navigate('Tasks')} style={styles.primary}><Text style={styles.primaryText}>＋  Assign new task</Text></Pressable>
      <Text style={styles.sectionTitle}>Store controls</Text>
      <View style={styles.grid}>
        <Action label="Task assignments" icon="▤" onPress={() => navigation.navigate('Tasks')}/><Action label="Manage team & shifts" icon="♙" onPress={() => navigation.navigate('Team')}/><Action label="Menu & availability" icon="▦" onPress={() => navigation.navigate('Menu')}/><Action label="Review submissions" icon="✓" onPress={() => navigation.navigate('Review')}/>
      </View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Today’s schedule</Text>
        {dayTasks.length ? <FlatList horizontal data={dayTasks} keyExtractor={(item) => item.id} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.schedule} renderItem={({ item }) => {
          const status = item.status === 'COMPLETED' ? 'done' : overdue.some((task) => task.id === item.id) ? 'late' : Date.parse(item.scheduledStart) > now ? 'future' : 'active';
          return <Pressable onPress={() => setSelectedTask(item)} style={[styles.taskCard, status === 'done' && styles.done, status === 'late' && styles.late, status === 'active' && styles.active, selectedTask?.id === item.id && styles.selected]}><Text style={styles.taskTime}>{timeLabel(item.scheduledStart, timezone)} – {timeLabel(item.scheduledEnd, timezone)}</Text><Text numberOfLines={2} style={styles.taskTitle}>{item.title}</Text><Text style={styles.taskStatus}>{status === 'done' ? '✓ Completed' : status === 'late' ? '! Overdue' : status === 'future' ? '◷ Upcoming' : '◉ Ongoing'}</Text></Pressable>;
        }}/>:<Text style={styles.empty}>No tasks are scheduled for this date.</Text>}
        {selectedTask ? <View style={styles.detail}><Text style={styles.taskTitle}>{selectedTask.title}</Text><Text style={styles.muted}>{selectedTask.operationalType?.replaceAll('_', ' ') ?? 'Task'} · {timeLabel(selectedTask.scheduledStart, timezone)}–{timeLabel(selectedTask.scheduledEnd, timezone)}</Text><Text style={styles.body}>{selectedTask.description || 'No additional instructions.'}</Text></View> : null}
      </View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Requires your attention</Text>
        {needsAttention.map(({ task, detail }) => <Pressable key={task.id} onPress={() => navigation.navigate('Review')} style={styles.attention}><Text style={styles.attentionTitle}>{task.title}</Text><Text style={styles.muted}>{detail} · {task.status.replaceAll('_', ' ')}</Text></Pressable>)}
        {pendingFood.slice(0, 4).map((report) => <Pressable key={report.id} onPress={() => navigation.navigate('Review')} style={styles.attention}><Text style={styles.attentionTitle}>Food count needs review</Text><Text style={styles.muted}>Reported quantity {report.actual} · Difference {report.discrepancy}</Text></Pressable>)}
        {unavailable > 0 ? <Pressable onPress={() => navigation.navigate('Menu')} style={styles.attention}><Text style={styles.attentionTitle}>{unavailable} menu items unavailable</Text><Text style={styles.muted}>Review availability before service.</Text></Pressable> : null}
        {!needsAttention.length && !pendingFood.length && !unavailable ? <Text style={styles.empty}>No urgent branch items.</Text> : null}
      </View>
      <View style={styles.panel}><Text style={styles.panelTitle}>Team roster</Text>{employees.slice(0, 6).map((employee) => <View key={employee.id} style={styles.employee}><Text style={styles.taskTitle}>{employee.fullName}</Text><Text style={styles.muted}>{employee.role?.name?.replaceAll('_', ' ') ?? 'Team member'} · {employee.status}</Text></View>)}</View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  </SafeAreaView>;
}

function Metric({ label, value, danger }: { label: string; value: string; danger?: boolean }) { return <View style={styles.metric}><Text style={styles.muted}>{label}</Text><Text style={[styles.metricValue, danger && { color: colors.red }]}>{value}</Text></View>; }
function Action({ label, icon, onPress }: { label: string; icon: string; onPress: () => void }) { return <Pressable onPress={onPress} style={styles.action}><Text style={styles.actionIcon}>{icon}</Text><Text style={styles.actionLabel}>{label}</Text><Text style={styles.chevron}>›</Text></Pressable>; }
const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.lg, paddingBottom: 32 }, center: { flex: 1, alignItems: 'center', justifyContent: 'center' }, eyebrow: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1 }, subtitle: { color: colors.muted, marginTop: 4, marginBottom: 12 }, dayRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, sectionTitle: { fontSize: 17, color: colors.text, fontWeight: '900' }, dayInput: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 7, color: colors.text, minWidth: 112, textAlign: 'center' }, metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12, marginBottom: 14 }, metric: { width: '48%', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12 }, metricValue: { fontSize: 24, fontWeight: '900', color: colors.text, marginTop: 5 }, muted: { color: colors.muted, fontSize: 12 }, primary: { backgroundColor: colors.primary, borderRadius: radius.md, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginBottom: 18 }, primaryText: { color: colors.white, fontWeight: '900' }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10, marginBottom: 12 }, action: { width: '48%', minHeight: 78, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12 }, actionIcon: { fontSize: 18, color: colors.primary, fontWeight: '900' }, actionLabel: { color: colors.text, fontWeight: '800', fontSize: 12, marginTop: 6, paddingRight: 14 }, chevron: { position: 'absolute', right: 10, bottom: 8, color: colors.primary, fontSize: 22 }, panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: 14, marginTop: 8, marginBottom: 10 }, panelTitle: { fontWeight: '900', color: colors.text, fontSize: 15, marginBottom: 10 }, schedule: { gap: 8, paddingBottom: 4 }, taskCard: { width: 154, minHeight: 112, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: 11, backgroundColor: '#F1F3F4' }, active: { backgroundColor: colors.amberSoft, borderColor: '#E4B56F' }, done: { backgroundColor: colors.greenSoft, borderColor: '#B5DCC4' }, late: { backgroundColor: colors.redSoft, borderColor: '#EAB8B5' }, future: { backgroundColor: '#F1F3F4' }, selected: { borderWidth: 2, borderColor: colors.primary }, taskTime: { color: colors.muted, fontSize: 10 }, taskTitle: { color: colors.text, fontWeight: '900', fontSize: 13, marginTop: 6 }, taskStatus: { color: colors.muted, fontSize: 11, fontWeight: '800', marginTop: 8 }, detail: { borderTopWidth: 1, borderColor: colors.line, marginTop: 10, paddingTop: 10 }, body: { color: colors.text, fontSize: 13, marginTop: 7, lineHeight: 19 }, attention: { paddingVertical: 10, borderTopWidth: 1, borderColor: colors.line }, attentionTitle: { fontWeight: '800', color: colors.text }, empty: { color: colors.muted, backgroundColor: colors.background, borderRadius: radius.sm, padding: 12 }, employee: { borderTopWidth: 1, borderColor: colors.line, paddingVertical: 10 }, error: { color: colors.red, marginTop: 10 } });
