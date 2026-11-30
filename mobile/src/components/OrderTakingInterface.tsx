import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { apiRequest, apiRequestIdempotent } from '../services/api';
import { SlideToComplete } from './SlideToComplete';
import { colors, radius, spacing } from '../theme/theme';

type MenuItem = { id: string; name: string; description?: string | null; price: string | number; active: boolean; soldOut: boolean };
type MenuCategory = { id: string; name: string; items: MenuItem[] };
type VisitOrderItem = { id: string; menuItemId: string; nameSnapshot: string; quantity: number; lineTotal: string | number; instructions?: string | null };
export type VisitOrder = {
  id: string; orderNumber: string; type: 'DINE_IN' | 'TAKEAWAY'; status: string;
  version: number; total: string | number; confirmedTotal: string | number | null; createdAt: string;
  items: VisitOrderItem[];
  paymentCollected?: boolean;
  kitchenTickets?: Array<{ id: string; revisionNumber: number; status: string }>;
};
export type CustomerVisit = {
  id: string; visitNumber: string; type: 'DINE_IN' | 'TAKEAWAY'; status: string;
  customerName: string; customerPhone: string; seatingReference: string | null;
  paidAmount: string | number; outstandingAmount: string | number; total: string | number;
  orders: VisitOrder[]; createdAt: string; updatedAt: string;
};
type CartLine = { item: MenuItem; quantity: number; instructions: string; orderItemId?: string };

export function OrderTakingInterface({
  shopId, role, enabled = true, initialVisit, refreshToken = 0, onSubmitted, onClose, onSelectOrder,
}: {
  shopId: string;
  role: 'WAITER' | 'CASHIER';
  enabled?: boolean;
  initialVisit?: CustomerVisit;
  refreshToken?: number;
  onSubmitted?: () => void | Promise<void>;
  onClose?: () => void;
  onSelectOrder?: (order: VisitOrder) => void;
}) {
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [selectedCategoryId, setSelectedCategoryId] = useState('ALL');
  const [search, setSearch] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [seatingReference, setSeatingReference] = useState('');
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [editingOrder, setEditingOrder] = useState<VisitOrder | null>(null);
  const [editReason, setEditReason] = useState('');
  const [visit, setVisit] = useState<CustomerVisit | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [visitLoading, setVisitLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setLoading(true);
    void apiRequest<MenuCategory[]>(`/api/menu/${shopId}`)
      .then((menu) => { if (current) setCategories(Array.isArray(menu) ? menu : []); })
      .catch((cause: unknown) => { if (current) setError(cause instanceof Error ? cause.message : 'Unable to load the menu'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [shopId]);

  async function loadVisit(visitId: string) {
    if (!visitId) return;
    setVisitLoading(true);
    try {
      const result = await apiRequest<CustomerVisit>(`/api/orders/${shopId}/visits/${visitId}`);
      setVisit(result);
      setCustomerName(result.customerName);
      setCustomerPhone(result.customerPhone);
      setSeatingReference(result.seatingReference ?? '');
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load this customer workspace'); }
    finally { setVisitLoading(false); }
  }

  useEffect(() => {
    if (initialVisit?.id) void loadVisit(initialVisit.id);
    else setVisit(null);
  }, [shopId, initialVisit?.id, refreshToken]);

  const visibleItems = useMemo(() => categories
    .filter((category) => selectedCategoryId === 'ALL' || category.id === selectedCategoryId)
    .flatMap((category) => category.items
      .filter((item) => item.active && !item.soldOut && (!search.trim() || item.name.toLowerCase().includes(search.trim().toLowerCase())))
      .map((item) => ({ ...item, categoryName: category.name }))), [categories, selectedCategoryId, search]);

  function updateCart(item: MenuItem, delta: number) {
    setCart((current) => {
      const existing = current[item.id];
      const quantity = Math.max(0, (existing?.quantity ?? 0) + delta);
      const next = { ...current };
      if (!quantity) delete next[item.id];
      else next[item.id] = { item, quantity, instructions: existing?.instructions ?? '' };
      return next;
    });
  }

  async function createVisit() {
    if (!enabled) { setError('You are outside your assigned order-taking task'); return; }
    if (customerName.trim().length < 2 || !/^\+?[0-9 ()-]{7,20}$/.test(customerPhone.trim())) {
      setError('Enter the customer name and a valid mobile number'); return;
    }
    setMutating(true); setError(null); setSuccess(null);
    try {
      const created = await apiRequestIdempotent<CustomerVisit>(`/api/orders/${shopId}/visits`, {
        method: 'POST',
        body: JSON.stringify({ type: role === 'WAITER' ? 'DINE_IN' : 'TAKEAWAY', customerName: customerName.trim(), customerPhone: customerPhone.trim(), ...(role === 'WAITER' && seatingReference.trim() ? { seatingReference: seatingReference.trim() } : {}) }),
      }, 'customer-visit.create');
      setVisit(created);
      setCart({});
      setSuccess(`Visit ${created.visitNumber} is ready`);
      await loadVisit(created.id);
      await onSubmitted?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Customer visit could not be created'); }
    finally { setMutating(false); }
  }

  async function submitOrder() {
    if (!enabled && !editingOrder) { setError('You are outside your assigned order-taking task'); return; }
    if (!visit) { setError('Create or open a customer visit first'); return; }
    const items = Object.values(cart).map((line) => ({ menuItemId: line.item.id, quantity: line.quantity, instructions: line.instructions.trim() || undefined }));
    if (!items.length) { setError('Add at least one item'); return; }
    setMutating(true); setError(null); setSuccess(null);
    try {
      if (editingOrder) {
        await apiRequestIdempotent<VisitOrder>(`/api/orders/${shopId}/${editingOrder.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            version: editingOrder.version,
            reason: editReason.trim(),
            items: Object.values(cart).map((line) => ({ ...(line.orderItemId ? { id: line.orderItemId } : {}), menuItemId: line.item.id, quantity: line.quantity, instructions: line.instructions.trim() || undefined })),
          }),
        }, `order.edit.${editingOrder.id}`);
        setCart({}); setEditingOrder(null); setEditReason('');
        setSuccess(`Order ${editingOrder.orderNumber} revision sent to the kitchen`);
        await loadVisit(visit.id);
        await onSubmitted?.();
        return;
      }
      const created = await apiRequestIdempotent<VisitOrder>(`/api/orders/${shopId}`, {
        method: 'POST',
        body: JSON.stringify({ type: visit.type, visitId: visit.id, items }),
      }, 'order.create');
      setCart({});
      setSuccess(`Order ${created.orderNumber} added to this visit`);
      await loadVisit(visit.id);
      await onSubmitted?.();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Order could not be sent'); }
    finally { setMutating(false); }
  }

  function beginEdit(order: VisitOrder) {
    if (!visit) return;
    const menu = new Map(categories.flatMap((category) => category.items.map((item) => [item.id, item] as const)));
    const next: Record<string, CartLine> = {};
    for (const line of order.items) {
      const menuItem = menu.get(line.menuItemId);
      if (!menuItem) { setError(`Menu item for ${line.nameSnapshot} is unavailable; this order cannot be edited here.`); return; }
      next[menuItem.id] = { item: menuItem, quantity: line.quantity, instructions: line.instructions ?? '', orderItemId: line.id };
    }
    setEditingOrder(order); setEditReason(''); setCart(next); setError(null); setSuccess(null);
  }

  function renderOrder(order: VisitOrder) {
    const content = <View style={styles.orderCard}>
      <View style={styles.orderHeading}><Text style={styles.orderTitle}>#{order.orderNumber}</Text><Text style={styles.orderStatus}>{order.status.replaceAll('_', ' ')}</Text></View>
      {(order.items ?? []).map((item) => <View key={item.id} style={styles.orderLine}><Text style={styles.orderLineName}>{item.nameSnapshot} × {item.quantity}{item.instructions ? ` · ${item.instructions}` : ''}</Text><Text style={styles.orderLineMoney}>₹{Number(item.lineTotal).toFixed(2)}</Text></View>)}
      <View style={styles.orderTotal}><Text style={styles.orderLineName}>Total · ₹{Number(order.total).toFixed(2)}</Text><Text style={styles.orderLineName}>{Number(order.confirmedTotal ?? 0) > 0 ? `Paid ₹${Number(order.confirmedTotal).toFixed(2)}` : 'Payment pending'}</Text></View>
    </View>;
    const editableStatus = ['SUBMITTED', 'ACCEPTED', 'PREPARING', 'PARTIALLY_READY'].includes(order.status) || (order.type === 'TAKEAWAY' && order.status === 'AWAITING_PAYMENT');
    const canEdit = editableStatus && ((role === 'WAITER' && order.type === 'DINE_IN') || (role === 'CASHIER' && order.type === 'TAKEAWAY'));
    return <View key={order.id}>{content}<View style={styles.orderActions}>{canEdit ? <Pressable accessibilityRole="button" onPress={() => beginEdit(order)} style={styles.editButton}><Text style={styles.editButtonText}>Edit order</Text></Pressable> : null}{onSelectOrder ? <Pressable accessibilityRole="button" onPress={() => onSelectOrder(order)} accessibilityLabel={`Open payment and fulfillment for ${order.orderNumber}`} style={styles.openOrderButton}><Text style={styles.openOrderText}>{role === 'CASHIER' ? 'Open payment' : 'View service status'}</Text></Pressable> : null}</View></View>;
  }

  if (loading) return <View style={styles.loading}><ActivityIndicator color={colors.primary}/><Text style={styles.loadingText}>Loading customer workspace…</Text></View>;

  return <View style={styles.card}>
    <View style={styles.titleRow}><View style={{ flex: 1 }}><Text style={styles.title}>{visit ? 'Customer workspace' : role === 'WAITER' ? 'Register dine-in customer' : 'Register takeaway customer'}</Text>{visit ? <Text style={styles.subtitle}>{visit.visitNumber} · {visit.customerName}</Text> : <Text style={styles.subtitle}>A new visit is created for every customer arrival.</Text>}</View>{visit && onClose ? <Pressable accessibilityRole="button" onPress={onClose} style={styles.workspaceClose}><Text style={styles.workspaceCloseText}>Close</Text></Pressable> : null}</View>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {success ? <Text accessibilityRole="alert" style={styles.success}>{success}</Text> : null}
    {!enabled ? <Text style={styles.locked}>New visits and orders are locked outside your assigned ORDER_TAKING task. Existing customer orders remain available.</Text> : null}

    {!visit ? <>
      <TextInput value={customerName} onChangeText={(value) => { setCustomerName(value); setSuccess(null); }} placeholder="Customer name" placeholderTextColor={colors.muted} style={styles.search} accessibilityLabel="Customer name" returnKeyType="next"/>
      <TextInput value={customerPhone} onChangeText={(value) => { setCustomerPhone(value); setSuccess(null); }} placeholder="Mobile number" placeholderTextColor={colors.muted} keyboardType="phone-pad" style={styles.search} accessibilityLabel="Customer mobile number"/>
      {role === 'WAITER' ? <TextInput value={seatingReference} onChangeText={setSeatingReference} placeholder="Seating reference (optional)" placeholderTextColor={colors.muted} maxLength={80} style={styles.search} accessibilityLabel="Optional seating reference"/> : null}
      <SlideToComplete label="Slide to create customer visit" disabled={!enabled || mutating || customerName.trim().length < 2 || !/^\+?[0-9 ()-]{7,20}$/.test(customerPhone.trim())} loading={mutating} onComplete={() => void createVisit()}/>
    </> : <>
      <View style={styles.customerSummary}><Text style={styles.customerName}>{visit.customerName} · {visit.customerPhone}</Text><Text style={styles.subtitle}>{visit.type === 'TAKEAWAY' ? 'Takeaway' : 'Dine-in'}{visit.seatingReference ? ` · ${visit.seatingReference}` : ''}</Text><Text style={styles.visitMoney}>Total ₹{Number(visit.total).toFixed(2)} · Paid ₹{Number(visit.paidAmount).toFixed(2)} · Due ₹{Number(visit.outstandingAmount).toFixed(2)}</Text></View>
      <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Orders in this visit</Text>{visitLoading ? <ActivityIndicator color={colors.primary}/> : null}</View>
      {(visit.orders ?? []).length ? (visit.orders ?? []).map(renderOrder) : <Text style={styles.emptyText}>No orders yet. Search the menu below to start.</Text>}
      <Text style={styles.sectionTitle}>Add food</Text>
      <TextInput value={search} onChangeText={setSearch} placeholder="Search menu items" placeholderTextColor={colors.muted} accessibilityLabel="Search menu items" style={styles.search}/>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoryList}>
        <Pressable onPress={() => setSelectedCategoryId('ALL')} style={[styles.categoryChip, selectedCategoryId === 'ALL' && styles.categoryChipActive]}><Text style={[styles.categoryChipText, selectedCategoryId === 'ALL' && styles.categoryChipTextActive]}>All</Text></Pressable>
        {categories.map((category) => <Pressable key={category.id} onPress={() => setSelectedCategoryId(category.id)} style={[styles.categoryChip, selectedCategoryId === category.id && styles.categoryChipActive]}><Text style={[styles.categoryChipText, selectedCategoryId === category.id && styles.categoryChipTextActive]}>{category.name}</Text></Pressable>)}
      </ScrollView>
      <FlatList
        data={visibleItems}
        keyExtractor={(item) => item.id}
        extraData={cart}
        style={styles.menu}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        getItemLayout={(_, index) => ({ length: 68, offset: 68 * index, index })}
        ListEmptyComponent={<Text style={styles.emptyText}>No available menu items match your search.</Text>}
        renderItem={({ item }) => {
          const line = cart[item.id];
          return <View style={styles.menuItem}><View style={styles.itemInfo}><Text style={styles.categoryHint}>{item.categoryName}</Text><Text numberOfLines={1} style={styles.itemName}>{item.name}</Text>{item.description ? <Text numberOfLines={1} style={styles.itemDescription}>{item.description}</Text> : null}<Text style={styles.price}>₹{item.price}</Text></View><View style={styles.quantity}><Pressable accessibilityRole="button" accessibilityLabel={`Remove one ${item.name}`} onPress={() => updateCart(item, -1)} style={styles.quantityButton}><Text style={styles.quantityText}>−</Text></Pressable><Text style={styles.quantityValue}>{line?.quantity ?? 0}</Text><Pressable accessibilityRole="button" accessibilityLabel={`Add one ${item.name}`} onPress={() => updateCart(item, 1)} style={styles.quantityButton}><Text style={styles.quantityText}>+</Text></Pressable></View></View>;
        }}
      />
      {editingOrder ? <View style={styles.editingBanner}><Text style={styles.editingTitle}>Editing order #{editingOrder.orderNumber}</Text><TextInput value={editReason} onChangeText={setEditReason} placeholder="Reason for this change" placeholderTextColor={colors.muted} style={styles.search} accessibilityLabel="Reason for order change"/></View> : null}
      {Object.keys(cart).length ? <View style={styles.cart}><Text style={styles.sectionTitle}>Special instructions</Text>{Object.values(cart).map((line) => <TextInput key={line.item.id} value={line.instructions} onChangeText={(instructions) => setCart((current) => ({ ...current, [line.item.id]: { ...line, instructions } }))} placeholder={`${line.item.name} instructions`} placeholderTextColor={colors.muted} style={styles.input}/>)}</View> : null}
      {editingOrder ? <Pressable accessibilityRole="button" onPress={() => { setEditingOrder(null); setEditReason(''); setCart({}); }} style={styles.cancelEdit}><Text style={styles.cancelEditText}>Cancel editing</Text></Pressable> : null}
      <SlideToComplete label={editingOrder ? 'Slide to send revision' : role === 'WAITER' ? 'Slide to send order' : 'Slide to add order'} disabled={(!enabled && !editingOrder) || mutating || !Object.keys(cart).length || Boolean(editingOrder && editReason.trim().length < 3)} loading={mutating} onComplete={() => void submitOrder()}/>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg},loading:{alignItems:'center',padding:20},loadingText:{marginTop:8,color:colors.muted},title:{fontSize:18,fontWeight:'900',color:colors.text},titleRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},subtitle:{fontSize:11,color:colors.muted,marginTop:4},workspaceClose:{padding:8},workspaceCloseText:{fontWeight:'900',color:colors.primary},error:{color:colors.red,backgroundColor:colors.redSoft,padding:9,borderRadius:radius.md,marginVertical:8,fontSize:12},success:{color:colors.green,backgroundColor:colors.greenSoft,padding:9,borderRadius:radius.md,marginVertical:8,fontSize:12,fontWeight:'800'},locked:{color:'#9D5B00',backgroundColor:colors.amberSoft,padding:10,borderRadius:radius.md,marginVertical:10,fontSize:12},search:{height:44,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:12,marginTop:10,marginBottom:8,color:colors.text},customerSummary:{backgroundColor:colors.background,borderRadius:radius.md,padding:12,marginVertical:10},customerName:{fontSize:14,fontWeight:'900',color:colors.text},visitMoney:{fontSize:11,fontWeight:'800',color:colors.primary,marginTop:7},sectionRow:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginTop:12},sectionTitle:{fontSize:14,fontWeight:'900',color:colors.text,marginTop:12,marginBottom:6},emptyText:{fontSize:12,color:colors.muted,paddingVertical:12},orderCard:{backgroundColor:colors.background,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,padding:10,marginTop:7},orderHeading:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},orderTitle:{fontSize:12,fontWeight:'900',color:colors.text},orderStatus:{fontSize:9,fontWeight:'900',color:colors.primary},orderLine:{flexDirection:'row',justifyContent:'space-between',gap:8,marginTop:5},orderLineName:{flex:1,fontSize:10,color:colors.text},orderLineMoney:{fontSize:10,color:colors.text},orderTotal:{flexDirection:'row',justifyContent:'space-between',gap:8,borderTopWidth:1,borderTopColor:colors.line,marginTop:7,paddingTop:6},orderActions:{flexDirection:'row',gap:8,marginTop:8},editButton:{paddingHorizontal:12,paddingVertical:8,borderRadius:radius.md,backgroundColor:colors.primarySoft},editButtonText:{color:colors.primaryDark,fontSize:11,fontWeight:'900'},openOrderButton:{paddingHorizontal:12,paddingVertical:8,borderRadius:radius.md,backgroundColor:colors.background,borderWidth:1,borderColor:colors.line},openOrderText:{color:colors.text,fontSize:11,fontWeight:'800'},editingBanner:{marginTop:8,padding:10,borderRadius:radius.md,backgroundColor:colors.amberSoft},editingTitle:{fontSize:12,fontWeight:'900',color:'#875600'},cancelEdit:{alignItems:'center',padding:9},cancelEditText:{color:colors.muted,fontWeight:'800'},categoryList:{gap:7,paddingVertical:8},categoryChip:{paddingHorizontal:11,paddingVertical:7,borderRadius:radius.pill,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},categoryChipActive:{backgroundColor:colors.primary,borderColor:colors.primary},categoryChipText:{fontSize:10,fontWeight:'800',color:colors.text},categoryChipTextActive:{color:colors.white},menu:{height:272,flexGrow:0},menuItem:{height:68,flexDirection:'row',alignItems:'center',borderBottomWidth:1,borderBottomColor:colors.line},itemInfo:{flex:1,paddingRight:8},categoryHint:{fontSize:8,color:colors.muted},itemName:{fontSize:12,fontWeight:'800',color:colors.text},itemDescription:{fontSize:9,color:colors.muted},price:{fontSize:11,color:colors.primary,fontWeight:'900'},quantity:{flexDirection:'row',alignItems:'center'},quantityButton:{width:32,height:32,borderRadius:16,borderWidth:1,borderColor:colors.line,alignItems:'center',justifyContent:'center'},quantityText:{fontSize:17,fontWeight:'800',color:colors.text},quantityValue:{minWidth:26,textAlign:'center',fontWeight:'800',color:colors.text},cart:{marginTop:8,marginBottom:10},input:{minHeight:40,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:10,marginTop:6,color:colors.text},
});
