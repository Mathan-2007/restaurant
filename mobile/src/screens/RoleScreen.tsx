import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { colors, radius, spacing } from '../theme/theme';

const roleActions: Record<string, Record<string, string[]>> = {
  MANAGER: { Tasks:['Assign task','Review approvals','Recurring schedules'], Team:['View shifts','Attendance','Task assignments'], Operations:['Kitchen status','Active orders','Inventory alerts','Branch operations'], Profile:['Account','Security','Logout'] },
  CASHIER: { Orders:['New takeaway order','Pending bills','Unpaid invoices'], Billing:['Dine-in requests','Payment confirmation','Partial payments','Refunds'], Alerts:['Payment alerts','Kitchen handoff','Reconciliation'], Profile:['Cash session','Account','Logout'] },
  WAITER: { Tables:['Available','Occupied','Ordering','Preparing','Ready','Billing','Cleaning'], Orders:['Take dine-in order','Pending orders','Ready to serve','Billing requests'], Alerts:['Kitchen ready','Table alerts','Billing updates'], Profile:['Assigned tables','Shifts','Logout'] },
  KITCHEN_STAFF: { Kitchen:['Incoming orders','Preparing','Edited','Ready','Cancelled'], Tasks:['Preparation targets','Remaining food checks','Daily tasks'], Alerts:['New order','Edited order','Cancellation','Task assignments'], Profile:['Shift','Account','Logout'] },
  ADMIN: { Branches:['Create branch','Edit branch','Branch settings','UPI merchants','Printers'], Business:['Orders','Payments','Refunds','Menus','Inventory','Suppliers','Purchases','Expenses','Payroll'], Management:['Employees','Roles','Permissions','Shifts','Salary'], More:['Global search','Audit logs','Active sessions','System health','Backups','Settings'] },
};

export function RoleScreen({ title, mode }: { title: string; mode: string }) {
  const { user, selectedShopId } = useAuthStore();
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string|null>(null);

  async function load() {
    setLoading(true); setError(null);
    try {
      let data: any = null;
      if (mode === 'Tasks' && selectedShopId) data = await apiRequest<any>(`/api/tasks/${selectedShopId}`);
      else if ((mode === 'Orders' || mode === 'Billing') && selectedShopId) data = await apiRequest<any>(`/api/orders/${selectedShopId}`);
      else if ((mode === 'Kitchen' || mode === 'Tables') && selectedShopId) data = mode === 'Kitchen' ? await apiRequest<any>(`/api/kitchen/${selectedShopId}/tickets`) : await apiRequest<any>(`/api/shops/${selectedShopId}/tables`);
      else if (mode === 'Team' && selectedShopId) data = await apiRequest<any>(`/api/employees/${selectedShopId}`);
      else if (mode === 'Operations' && selectedShopId) data = await apiRequest<any>(`/api/inventory/${selectedShopId}`);
      else if (mode === 'Overview') data = await apiRequest<any>(`/api/admin/overview`);
      else if (mode === 'Branches') data = await apiRequest<any>(`/api/shops`);
      setRecords(Array.isArray(data) ? data : data?.items ?? data?.tickets ?? data?.tables ?? data?.employees ?? data?.orders ?? (data ? [data] : []));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load'); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [mode, selectedShopId]);

  const actions = roleActions[user?.role ?? 'WAITER']?.[mode] ?? [];
  return <SafeAreaView style={styles.safe} edges={['top']}><View style={styles.header}><Text style={styles.title}>{title}</Text><Text style={styles.subtitle}>{mode}</Text></View>
    {actions.length ? <View style={styles.actions}>{actions.map((action) => <Pressable key={action} style={styles.action}><Text style={styles.actionText}>{action}</Text><Text style={styles.chevron}>›</Text></Pressable>)}</View> : null}
    {loading ? <ActivityIndicator style={{marginTop:20}} color={colors.primary}/> : null}
    {error ? <View style={styles.error}><Text style={styles.errorText}>{error}</Text></View> : null}
    {!loading && records.length ? <FlatList data={records} keyExtractor={(item,index)=>item.id ?? item.orderNumber ?? String(index)} refreshControl={<RefreshControl refreshing={loading} onRefresh={load}/>} contentContainerStyle={styles.list} renderItem={({item})=> <View style={styles.record}><Text style={styles.recordTitle}>{item.title ?? item.name ?? item.orderNumber ?? item.number ?? 'Record'}</Text><Text style={styles.recordMeta}>{item.status ?? item.description ?? item.type ?? ''}</Text></View>} /> : !loading ? <View style={styles.empty}><Text style={styles.emptyTitle}>No records available</Text><Text style={styles.emptyText}>This view is connected to live backend data.</Text></View> : null}
  </SafeAreaView>;
}

const styles = StyleSheet.create({safe:{flex:1,backgroundColor:colors.background},header:{paddingHorizontal:spacing.lg,paddingTop:spacing.lg,paddingBottom:12},title:{fontSize:24,fontWeight:'900',color:colors.text},subtitle:{color:colors.muted,marginTop:2},actions:{flexDirection:'row',flexWrap:'wrap',gap:8,paddingHorizontal:spacing.lg,paddingBottom:12},action:{width:'48.5%',minHeight:70,borderRadius:radius.lg,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,padding:12,justifyContent:'space-between',flexDirection:'row',alignItems:'center'},actionText:{flex:1,fontWeight:'800',color:colors.text},chevron:{color:colors.primary,fontSize:22},list:{paddingHorizontal:spacing.lg,paddingBottom:100},record:{backgroundColor:colors.surface,borderRadius:radius.md,borderWidth:1,borderColor:colors.line,padding:14,marginBottom:8},recordTitle:{fontWeight:'900',color:colors.text},recordMeta:{color:colors.muted,fontSize:12,marginTop:4},error:{marginHorizontal:spacing.lg,backgroundColor:colors.redSoft,borderRadius:radius.md,padding:12},errorText:{color:colors.red},empty:{alignItems:'center',padding:30},emptyTitle:{fontWeight:'900',color:colors.text},emptyText:{color:colors.muted,marginTop:6,textAlign:'center'}});
