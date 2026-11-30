import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest } from '../services/api';
import { colors, radius, spacing } from '../theme/theme';
import { OrderTakingInterface, type CustomerVisit, type VisitOrder } from './OrderTakingInterface';

type VisitPage = { items: CustomerVisit[]; pagination: { page: number; pages: number; total: number } };

export function CustomerVisitsPanel({
  shopId,
  role,
  enabled,
  refreshToken = 0,
  onSelectOrder,
}: {
  shopId: string;
  role: 'WAITER' | 'CASHIER';
  enabled: boolean;
  refreshToken?: number;
  onSelectOrder?: (order: VisitOrder) => void;
}) {
  const [visits, setVisits] = useState<CustomerVisit[]>([]);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [workspaceVisit, setWorkspaceVisit] = useState<CustomerVisit | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);
  const fetchSequence = useRef(0);
  const sortedVisits = useMemo(() => [...visits].sort((a, b) => {
    const weight = (status: string) => status === 'COMPLETED' ? 1 : status === 'CANCELLED' ? 2 : 0;
    return weight(a.status) - weight(b.status) || b.updatedAt.localeCompare(a.updatedAt);
  }), [visits]);

  useEffect(() => {
    const sequence = ++fetchSequence.current;
    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      void apiRequest<VisitPage>(`/api/orders/${shopId}/visits?page=1&limit=20&search=${encodeURIComponent(search.trim())}`)
        .then((result) => {
          if (sequence !== fetchSequence.current) return;
          setVisits(result.items);
          setPage(result.pagination.page);
          setPages(result.pagination.pages);
          setTotal(result.pagination.total);
        })
        .catch((cause: unknown) => {
          if (sequence === fetchSequence.current) setError(cause instanceof Error ? cause.message : 'Unable to load customer visits');
        })
        .finally(() => { if (sequence === fetchSequence.current) setLoading(false); });
    }, 220);
    return () => clearTimeout(timer);
  }, [shopId, search, refreshToken, localRefresh]);

  useEffect(() => {
    if (!workspaceVisit?.id) return;
    let current = true;
    void apiRequest<CustomerVisit>(`/api/orders/${shopId}/visits/${workspaceVisit.id}`)
      .then((visit) => { if (current) setWorkspaceVisit(visit); })
      .catch((cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : 'Unable to refresh this visit'); });
    return () => { current = false; };
  }, [shopId, workspaceVisit?.id, refreshToken, localRefresh]);

  async function loadMore() {
    if (loadingMore || page >= pages) return;
    setLoadingMore(true);
    setError(null);
    const nextPage = page + 1;
    try {
      const result = await apiRequest<VisitPage>(`/api/orders/${shopId}/visits?page=${nextPage}&limit=20&search=${encodeURIComponent(search.trim())}`);
      if (search.trim()) setVisits((current) => [...current, ...result.items]);
      else setVisits((current) => {
        const merged = new Map(current.map((visit) => [visit.id, visit]));
        result.items.forEach((visit) => merged.set(visit.id, visit));
        return [...merged.values()];
      });
      setPage(result.pagination.page);
      setPages(result.pagination.pages);
      setTotal(result.pagination.total);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load more visits'); }
    finally { setLoadingMore(false); }
  }

  function closeWorkspace() {
    setWorkspaceVisit(null);
    setNewCustomerOpen(false);
  }

  const open = newCustomerOpen || workspaceVisit !== null;
  return <View style={styles.panel}>
    <View style={styles.titleRow}><View><Text style={styles.title}>Customer visits</Text><Text style={styles.muted}>{total} visits · search name, phone or reference</Text></View><Pressable accessibilityRole="button" disabled={!enabled} accessibilityState={{disabled:!enabled}} onPress={() => { setWorkspaceVisit(null); setNewCustomerOpen(true); }} style={[styles.newButton, !enabled && styles.disabled]}><Text style={[styles.newButtonText,!enabled && styles.newButtonTextDisabled]}>＋ New Customer</Text></Pressable></View>
    {!enabled ? <Text style={styles.lockedHint}>New visits open during your assigned order-taking task.</Text> : null}
    <TextInput value={search} onChangeText={setSearch} placeholder="Search customers or visit/order reference" placeholderTextColor={colors.muted} accessibilityLabel="Search customer visits" style={styles.search}/>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {loading ? <View style={styles.loading}><ActivityIndicator color={colors.primary}/><Text style={styles.muted}>Loading visits…</Text></View> : visits.length ? <View style={styles.grid}>
      {sortedVisits.map((visit) => {
        const completed = visit.status === 'COMPLETED';
        const cancelled = visit.status === 'CANCELLED';
        const paid = Number(visit.paidAmount ?? 0);
        const outstanding = Number(visit.outstandingAmount ?? 0);
        return <Pressable key={visit.id} onPress={() => { setNewCustomerOpen(false); setWorkspaceVisit(visit); }} accessibilityRole="button" accessibilityLabel={`${visit.customerName}, visit ${visit.visitNumber}, ${visit.status}`} style={[styles.visitCard, completed && styles.visitComplete, cancelled && styles.visitCancelled]}>
          <View style={styles.cardTop}><Text numberOfLines={1} style={styles.customerName}>{visit.customerName}</Text><Text style={[styles.dot, completed && styles.dotGreen, cancelled && styles.dotRed]}>●</Text></View>
          <Text numberOfLines={1} style={styles.cardMeta}>{visit.visitNumber} · {visit.type === 'TAKEAWAY' ? 'Takeaway' : 'Dine-in'}</Text>
          {visit.seatingReference ? <Text numberOfLines={1} style={styles.cardMeta}>{visit.seatingReference}</Text> : null}
          <Text style={styles.cardAmount}>{visit.orders.length} order{visit.orders.length === 1 ? '' : 's'} · ₹{Number(visit.total ?? 0).toFixed(2)}</Text>
          <Text style={[styles.cardState, completed && styles.greenText, cancelled && styles.redText]}>{cancelled ? 'Cancelled' : completed ? 'Completed' : paid > 0 ? `Part paid · ₹${outstanding.toFixed(2)} due` : visit.orders.length ? 'Ongoing · Payment due' : 'Open · No orders yet'}</Text>
        </Pressable>;
      })}
    </View> : <View style={styles.empty}><Text style={styles.customerName}>No customer visits found</Text><Text style={styles.muted}>Create a visit or try another search.</Text></View>}
    {page < pages ? <Pressable accessibilityRole="button" disabled={loadingMore} onPress={() => void loadMore()} style={styles.more}>{loadingMore ? <ActivityIndicator color={colors.primary}/> : <Text style={styles.moreText}>Load more visits</Text>}</Pressable> : null}

    <Modal visible={open} animationType="slide" onRequestClose={closeWorkspace} presentationStyle="fullScreen">
      <SafeAreaView style={styles.modalSafe} edges={['top']}>
        <View style={styles.modalHeader}><Text style={styles.modalTitle}>{workspaceVisit ? 'Customer workspace' : 'New customer visit'}</Text><Pressable accessibilityRole="button" accessibilityLabel="Close customer workspace" onPress={closeWorkspace} style={styles.close}><Text style={styles.closeText}>Close</Text></Pressable></View>
        <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
          <OrderTakingInterface
            key={workspaceVisit?.id ?? 'new-customer'}
            shopId={shopId}
            role={role}
            enabled={enabled}
            initialVisit={workspaceVisit ?? undefined}
            refreshToken={refreshToken + localRefresh}
            onSubmitted={() => setLocalRefresh((version) => version + 1)}
            onSelectOrder={onSelectOrder ? (order) => { closeWorkspace(); onSelectOrder(order); } : undefined}
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  panel:{marginVertical:10},titleRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:10},title:{fontSize:16,fontWeight:'900',color:colors.text},muted:{fontSize:11,color:colors.muted,marginTop:4},newButton:{paddingHorizontal:12,paddingVertical:10,borderRadius:radius.md,backgroundColor:colors.primary},newButtonText:{color:colors.white,fontSize:12,fontWeight:'900'},newButtonTextDisabled:{color:'#66615C'},disabled:{backgroundColor:'#E9E5E0'},lockedHint:{fontSize:10,color:colors.muted,marginTop:6},search:{height:44,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:12,marginTop:12,color:colors.text},error:{color:colors.red,backgroundColor:colors.redSoft,borderRadius:radius.md,padding:10,marginTop:8,fontSize:12},loading:{alignItems:'center',padding:22},grid:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',marginTop:8},visitCard:{width:'48.5%',minHeight:132,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:12,marginBottom:9},visitComplete:{backgroundColor:colors.greenSoft,borderColor:'#B7DCC3'},visitCancelled:{backgroundColor:colors.redSoft,borderColor:'#F1BDB7'},cardTop:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:5},customerName:{flex:1,color:colors.text,fontSize:13,fontWeight:'900'},dot:{color:colors.primary,fontSize:10},dotGreen:{color:colors.green},dotRed:{color:colors.red},cardMeta:{color:colors.muted,fontSize:10,marginTop:5},cardAmount:{color:colors.text,fontSize:11,fontWeight:'800',marginTop:9},cardState:{color:'#9D5B00',fontSize:10,fontWeight:'900',marginTop:6},greenText:{color:colors.green},redText:{color:colors.red},empty:{alignItems:'center',padding:24,marginTop:8,borderRadius:radius.lg,backgroundColor:colors.surface,borderColor:colors.line,borderWidth:1},more:{alignItems:'center',padding:12,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,marginTop:4},moreText:{color:colors.primary,fontWeight:'900'},modalSafe:{flex:1,backgroundColor:colors.background},modalHeader:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:spacing.lg,paddingVertical:12,borderBottomWidth:1,borderColor:colors.line},modalTitle:{fontSize:18,fontWeight:'900',color:colors.text},close:{padding:8},closeText:{color:colors.primary,fontWeight:'900'},modalBody:{padding:spacing.lg,paddingBottom:36},
});
