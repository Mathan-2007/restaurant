import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuthStore } from '../stores/authStore';
import { apiRequest } from '../services/api';
import { SlideToComplete } from '../components/SlideToComplete';
import { colors, radius, spacing } from '../theme/theme';

function Status({ children, tone = 'amber' }: { children: React.ReactNode; tone?: 'amber' | 'green' | 'red' | 'orange' }) {
  const background = tone === 'green' ? colors.greenSoft : tone === 'red' ? colors.redSoft : tone === 'orange' ? colors.primarySoft : colors.amberSoft;
  const color = tone === 'green' ? colors.green : tone === 'red' ? colors.red : tone === 'orange' ? colors.primary : '#B97719';
  return <View style={[styles.status, { backgroundColor: background }]}><Text style={[styles.statusText, { color }]}>{children}</Text></View>;
}

export function DashboardScreen() {
  const { user, selectedShopId, setSelectedShop, logout } = useAuthStore();
  const [dashboard, setDashboard] = useState<any>(null);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [completing, setCompleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!selectedShopId) { setLoading(false); setError('No branch is assigned to this account'); return; }
    setError(null);
    try {
      const [shopData, taskData] = await Promise.all([
        apiRequest<any>(`/api/shops/${selectedShopId}/dashboard`),
        apiRequest<any>(`/api/tasks/${selectedShopId}`),
      ]);
      setDashboard(shopData); setTasks(Array.isArray(taskData) ? taskData : taskData.tasks ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load operations'); }
    finally { setLoading(false); }
  }
  useEffect(() => { setLoading(true); load(); }, [selectedShopId]);

  async function completeCurrent(taskId: string) {
    if (!selectedShopId || completing) return;
    setCompleting(true);
    try {
      await apiRequest<any>(`/api/tasks/${selectedShopId}/${taskId}/complete`, { method: 'POST', body: JSON.stringify({ checklistResponses: [], evidenceIds: [] }) }, true);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Task completion failed'); }
    finally { setCompleting(false); }
  }

  if (loading) return <SafeAreaView style={styles.center}><ActivityIndicator size="large" color={colors.primary}/><Text style={styles.loadingText}>Loading today’s work…</Text></SafeAreaView>;

  const now = new Date();
  const completed = tasks.filter((task) => task.status === 'COMPLETED').length;
  const overdue = tasks.filter((task) => task.status === 'OVERDUE').length;
  const progress = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;
  const byStatus = (status: string) => tasks.find((task) => task.status === status);
  const ongoing = byStatus('IN_PROGRESS') ?? byStatus('AVAILABLE') ?? byStatus('AWAITING_EVIDENCE');
  const previous = tasks.find((task) => task.status === 'COMPLETED');
  const upcoming = tasks.find((task) => task.status === 'SCHEDULED');
  const branchName = [...(user?.managerShops ?? []), ...(user?.employeeShops ?? [])].find((shop) => shop.id === selectedShopId)?.name;

  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={loading} onRefresh={load}/> }>
      <View style={styles.header}><View><Text style={styles.date}>{now.toLocaleDateString('en-IN', { weekday:'long', day:'numeric', month:'long' })}</Text><Text style={styles.greeting}>Good {now.getHours() < 12 ? 'morning' : now.getHours() < 17 ? 'afternoon' : 'evening'}{user?.name ? `, ${user.name.split(' ')[0]}` : ''}</Text><Text style={styles.meta}>{user?.role.replace('_',' ')} · {branchName ?? 'Branch'}</Text></View><Pressable onPress={logout} style={styles.profile}><Text style={styles.profileText}>{user?.name?.[0] ?? 'R'}</Text></Pressable></View>

      {user?.role === 'MANAGER' && (user.managerShops.length > 1) ? <View style={styles.branchRow}>{user.managerShops.map((shop) => <Pressable key={shop.id} onPress={() => setSelectedShop(shop.id)} style={[styles.branchChip, selectedShopId === shop.id && styles.branchChipActive]}><Text style={[styles.branchChipText, selectedShopId === shop.id && styles.branchChipTextActive]}>{shop.name}</Text></Pressable>)}</View> : null}

      {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}

      <View style={styles.progressCard}><View style={styles.progressTop}><Text style={styles.sectionTitle}>Today’s progress</Text><Text style={styles.progressCount}>{completed} of {tasks.length} tasks</Text></View><View style={styles.progressTrack}><View style={[styles.progressFill, { width: `${progress}%` }]}/></View><View style={styles.progressStats}><Text style={styles.statText}>{tasks.length} assigned</Text><Text style={styles.statText}>{tasks.length-completed-overdue} pending</Text><Text style={[styles.statText, overdue ? {color: colors.red} : null]}>{overdue} overdue</Text></View></View>

      {previous ? <View style={styles.section}><Text style={styles.sectionLabel}>BEFORE · PREVIOUS TASK</Text><View style={styles.compactCard}><View style={styles.cardTitleRow}><Text style={styles.cardTitle}>{previous.title}</Text><Status tone="green">Completed</Status></View><Text style={styles.cardMeta}>{previous.completedAt ? `Completed ${new Date(previous.completedAt).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}` : 'Actual completion unavailable'}</Text></View></View> : null}

      <View style={styles.section}><Text style={[styles.sectionLabel, { color: colors.primary }]}>ONGOING · CURRENT TASK</Text>
        {ongoing ? <View style={[styles.taskCard, overdue ? styles.overdueCard : null]}><View style={styles.cardTitleRow}><Text style={styles.cardTitle}>{ongoing.title}</Text><Status tone={overdue ? 'red' : 'amber'}>{overdue ? 'Overdue' : 'In progress'}</Status></View><Text style={styles.cardDescription}>{ongoing.description ?? 'Follow the assigned instructions and complete every required step.'}</Text><Text style={styles.schedule}>{ongoing.scheduledStart ? new Date(ongoing.scheduledStart).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}) : 'Time not set'} — {ongoing.scheduledEnd ? new Date(ongoing.scheduledEnd).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}) : 'Deadline not set'}</Text>
          {ongoing.checklists?.length ? <View style={styles.checklist}>{ongoing.checklists.map((item:any) => <View key={item.id} style={styles.checkRow}><View style={[styles.checkBox, item.completed && styles.checkBoxDone]}><Text style={styles.checkMark}>{item.completed ? '✓' : ''}</Text></View><Text style={styles.checkLabel}>{item.label}</Text></View>)}</View> : null}
          <SlideToComplete label="Slide to complete" disabled={Boolean(ongoing.checklists?.some((item:any) => item.isRequired && !item.completed) || (ongoing.photoRequired && !ongoing.photoEvidenceCount))} loading={completing} onComplete={() => completeCurrent(ongoing.id)} />
        </View> : <View style={styles.emptyCard}><Text style={styles.emptyTitle}>No active task</Text><Text style={styles.emptyText}>There is no scheduled task in progress right now.</Text></View>}
      </View>

      {upcoming ? <View style={styles.section}><Text style={styles.sectionLabel}>NEXT · UPCOMING TASK</Text><Pressable style={styles.upcomingCard}><View><Text style={styles.cardTitle}>{upcoming.title}</Text><Text style={styles.cardMeta}>{new Date(upcoming.scheduledStart).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'})}</Text></View><Text style={styles.chevron}>›</Text></Pressable></View> : null}

      <View style={styles.section}><View style={styles.completedHeader}><Text style={styles.sectionTitle}>Completed tasks</Text><Text style={styles.viewAll}>View all</Text></View>{tasks.filter((task)=>task.status==='COMPLETED').slice(0,5).map((task)=><View key={task.id} style={styles.completedRow}><View style={styles.doneIcon}><Text style={styles.doneIconText}>✓</Text></View><View style={{flex:1}}><Text style={styles.completedName}>{task.title}</Text><Text style={styles.completedMeta}>{task.completedAt ? new Date(task.completedAt).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}) : 'Completed'}</Text></View><Text style={styles.chevron}>›</Text></View>)}</View>

      <Text style={styles.connection}>{dashboard ? '● Live data connected' : '○ Waiting for backend'}</Text>
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:colors.background},center:{flex:1,justifyContent:'center',alignItems:'center',backgroundColor:colors.background},loadingText:{marginTop:12,color:colors.muted},scroll:{padding:spacing.lg,paddingBottom:110},header:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',marginBottom:16},date:{color:colors.primary,fontSize:12,fontWeight:'800'},greeting:{fontSize:25,fontWeight:'900',color:colors.text,marginTop:2},meta:{color:colors.muted,marginTop:3,fontSize:13},profile:{width:44,height:44,borderRadius:22,backgroundColor:colors.primarySoft,alignItems:'center',justifyContent:'center'},profileText:{color:colors.primary,fontWeight:'900'},branchRow:{flexDirection:'row',gap:8,marginBottom:12},branchChip:{borderWidth:1,borderColor:colors.line,borderRadius:radius.pill,paddingHorizontal:12,paddingVertical:8},branchChipActive:{backgroundColor:colors.primary,borderColor:colors.primary},branchChipText:{color:colors.muted,fontWeight:'700'},branchChipTextActive:{color:'#fff'},
  progressCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg,marginBottom:16},progressTop:{flexDirection:'row',justifyContent:'space-between'},sectionTitle:{fontSize:16,fontWeight:'900',color:colors.text},progressCount:{color:colors.primary,fontWeight:'800',fontSize:12},progressTrack:{height:7,borderRadius:radius.pill,backgroundColor:'#F2EDE7',marginTop:12,overflow:'hidden'},progressFill:{height:'100%',backgroundColor:colors.primary,borderRadius:radius.pill},progressStats:{flexDirection:'row',justifyContent:'space-between',marginTop:10},statText:{color:colors.muted,fontSize:11},section:{marginBottom:16},sectionLabel:{fontSize:11,letterSpacing:.6,fontWeight:'900',color:colors.muted,marginBottom:8},compactCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg},cardTitleRow:{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',gap:8},cardTitle:{flex:1,fontSize:16,fontWeight:'900',color:colors.text},cardMeta:{color:colors.muted,fontSize:12,marginTop:6},status:{borderRadius:radius.pill,paddingHorizontal:8,paddingVertical:4},statusText:{fontSize:10,fontWeight:'800'},taskCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:'#FFBEA0',borderRadius:radius.lg,padding:spacing.lg},overdueCard:{borderColor:colors.red},cardDescription:{color:colors.muted,marginTop:8,fontSize:13,lineHeight:19},schedule:{color:colors.text,marginTop:8,fontSize:12,fontWeight:'700'},checklist:{marginTop:10,marginBottom:14,gap:8},checkRow:{flexDirection:'row',alignItems:'center',gap:8},checkBox:{width:18,height:18,borderRadius:5,borderWidth:1.5,borderColor:'#BDB7B0',alignItems:'center',justifyContent:'center'},checkBoxDone:{borderColor:colors.primary,backgroundColor:colors.primary},checkMark:{color:'#fff',fontWeight:'900',fontSize:12},checkLabel:{fontSize:13,color:colors.text},emptyCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.xl,alignItems:'center'},emptyTitle:{fontWeight:'900',color:colors.text},emptyText:{color:colors.muted,marginTop:5,textAlign:'center'},upcomingCard:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg,flexDirection:'row',justifyContent:'space-between',alignItems:'center'},chevron:{fontSize:24,color:colors.muted},completedHeader:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:8},viewAll:{color:colors.primary,fontSize:12,fontWeight:'800'},completedRow:{height:58,flexDirection:'row',alignItems:'center',backgroundColor:colors.surface,borderBottomWidth:1,borderBottomColor:colors.line,gap:10},doneIcon:{width:24,height:24,borderRadius:12,backgroundColor:colors.greenSoft,alignItems:'center',justifyContent:'center'},doneIconText:{color:colors.green,fontWeight:'900'},completedName:{fontWeight:'800',color:colors.text,fontSize:13},completedMeta:{color:colors.muted,fontSize:11,marginTop:2},connection:{textAlign:'center',color:colors.green,fontSize:11,marginTop:8},error:{backgroundColor:colors.redSoft,borderRadius:radius.md,padding:12,marginBottom:12},errorText:{color:colors.red},
});
