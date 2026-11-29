import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { apiRequest } from '../services/api';
import { SlideToComplete } from './SlideToComplete';
import { colors, radius, spacing } from '../theme/theme';

export function OrderTakingInterface({ shopId, role, enabled = true }: { shopId: string; role: 'WAITER' | 'CASHIER'; enabled?: boolean }) {
  const [categories, setCategories] = useState<any[]>([]);
  const [tables, setTables] = useState<any[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [cart, setCart] = useState<Record<string, { item: any; quantity: number; instructions: string }>>({});
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true); setError(null);
    try {
      const requests: Promise<any>[] = [apiRequest<any>(`/api/menu/${shopId}`)];
      if (role === 'WAITER') requests.push(apiRequest<any>(`/api/shops/${shopId}/tables`));
      const [menu, tableData] = await Promise.all(requests);
      setCategories(Array.isArray(menu) ? menu : []);
      if (tableData) setTables(Array.isArray(tableData) ? tableData : []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load ordering data'); }
    finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, [shopId, role]);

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

  async function submit() {
    if (!enabled) { setError('Order-taking hours are closed for this branch'); return; }
    if (role === 'WAITER' && !selectedTableId) { setError('Select a table'); return; }
    if (role === 'CASHIER' && (customerName.trim().length < 2 || !/^\+?[0-9 ()-]{7,20}$/.test(customerPhone.trim()))) { setError('Enter the customer name and a valid phone number'); return; }
    const items = Object.values(cart).map((line) => ({ menuItemId: line.item.id, quantity: line.quantity, instructions: line.instructions || undefined }));
    if (!items.length) { setError('Add at least one item'); return; }
    setMutating(true); setError(null);
    try {
      await apiRequest(`/api/orders/${shopId}`, { method: 'POST', headers: { 'Idempotency-Key': `mobile-order-${Date.now()}-${Math.random()}` }, body: JSON.stringify({ type: role === 'WAITER' ? 'DINE_IN' : 'TAKEAWAY', ...(role === 'WAITER' ? { tableId: selectedTableId } : { customerName: customerName.trim(), customerPhone: customerPhone.trim() }), items }) }, true);
      setCart({}); setSelectedTableId(null); setCustomerName(''); setCustomerPhone('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Order submission failed'); }
    finally { setMutating(false); }
  }

  if (loading) return <View style={styles.loading}><ActivityIndicator color={colors.primary}/><Text style={styles.loadingText}>Loading ordering menu…</Text></View>;

  return <View style={styles.card}>
    <Text style={styles.title}>{role === 'WAITER' ? 'Take dine-in order' : 'Take takeaway order'}</Text>
    {error ? <Text style={styles.error}>{error}</Text> : null}
    {role === 'CASHIER' ? <><TextInput value={customerName} onChangeText={setCustomerName} placeholder="Customer name" style={styles.search}/><TextInput value={customerPhone} onChangeText={setCustomerPhone} placeholder="Mobile number" keyboardType="phone-pad" style={styles.search}/></> : null}
    {role === 'WAITER' ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tables}>{tables.map((table) => <Pressable key={table.id} onPress={() => setSelectedTableId(table.id)} style={[styles.table, selectedTableId === table.id && styles.tableActive]}><Text style={[styles.tableText, selectedTableId === table.id && styles.tableTextActive]}>{table.number}</Text><Text style={[styles.tableStatus, selectedTableId === table.id && styles.tableTextActive]}>{table.status}</Text></Pressable>)}</ScrollView> : null}
    <TextInput value={search} onChangeText={setSearch} placeholder="Search menu" style={styles.search}/>
    <ScrollView style={styles.menu} nestedScrollEnabled>{categories.map((category) => {
      const items = (category.items ?? []).filter((item: any) => item.active && !item.soldOut && (!search || item.name.toLowerCase().includes(search.toLowerCase())));
      if (!items.length) return null;
      return <View key={category.id} style={styles.category}><Text style={styles.categoryName}>{category.name}</Text>{items.map((item: any) => {
        const line = cart[item.id];
        return <View key={item.id} style={styles.item}><View style={styles.itemInfo}><Text style={styles.itemName}>{item.name}</Text>{item.description ? <Text style={styles.itemDescription}>{item.description}</Text> : null}<Text style={styles.price}>₹{item.price}</Text></View><View style={styles.quantity}><Pressable onPress={() => updateCart(item, -1)} style={styles.quantityButton}><Text style={styles.quantityText}>−</Text></Pressable><Text style={styles.quantityValue}>{line?.quantity ?? 0}</Text><Pressable onPress={() => updateCart(item, 1)} style={styles.quantityButton}><Text style={styles.quantityText}>+</Text></Pressable></View></View>;
      })}</View>;
    })}</ScrollView>
    {Object.keys(cart).length ? <View style={styles.cart}><Text style={styles.cartTitle}>Special instructions</Text>{Object.values(cart).map((line) => <TextInput key={line.item.id} value={line.instructions} onChangeText={(instructions) => setCart((current) => ({ ...current, [line.item.id]: { ...line, instructions } }))} placeholder={`${line.item.name} instructions`} style={styles.input}/>)}</View> : null}
    {!enabled ? <Text style={styles.error}>Order-taking hours are closed for this branch.</Text> : null}
    <SlideToComplete label="Slide to confirm order" disabled={!enabled || mutating || !Object.keys(cart).length || (role === 'WAITER' && !selectedTableId)} loading={mutating} onComplete={() => void submit()}/>
  </View>;
}

const styles = StyleSheet.create({
  card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.lg},loading:{alignItems:'center',padding:20},loadingText:{marginTop:8,color:colors.muted},title:{fontSize:18,fontWeight:'900',color:colors.text,marginBottom:12},error:{color:colors.red,marginBottom:8},tables:{gap:8,paddingBottom:10},table:{width:76,height:68,borderRadius:radius.md,borderWidth:1,borderColor:colors.line,alignItems:'center',justifyContent:'center',backgroundColor:colors.surface},tableActive:{backgroundColor:colors.primary,borderColor:colors.primary},tableText:{fontSize:16,fontWeight:'900',color:colors.text},tableStatus:{fontSize:9,color:colors.muted,marginTop:3},tableTextActive:{color:'#fff'},search:{height:46,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:12,marginBottom:10},menu:{maxHeight:320},category:{marginBottom:10},categoryName:{fontSize:13,fontWeight:'900',color:colors.muted,marginBottom:6},item:{flexDirection:'row',alignItems:'center',borderBottomWidth:1,borderBottomColor:colors.line,paddingVertical:10},itemInfo:{flex:1,paddingRight:8},itemName:{fontSize:14,fontWeight:'800',color:colors.text},itemDescription:{fontSize:11,color:colors.muted,marginTop:2},price:{fontSize:13,color:colors.primary,fontWeight:'900',marginTop:4},quantity:{flexDirection:'row',alignItems:'center'},quantityButton:{width:36,height:36,borderRadius:18,borderWidth:1,borderColor:colors.line,alignItems:'center',justifyContent:'center'},quantityText:{fontSize:18,fontWeight:'800',color:colors.text},quantityValue:{minWidth:28,textAlign:'center',fontWeight:'800',color:colors.text},cart:{marginTop:8,marginBottom:10},cartTitle:{fontSize:13,fontWeight:'800',color:colors.text,marginBottom:4},input:{height:42,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:10,marginTop:6}
});
