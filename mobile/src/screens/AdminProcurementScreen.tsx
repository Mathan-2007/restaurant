import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest, apiRequestIdempotent } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { colors, radius, spacing } from '../theme/theme';
import { dateKeyInZone, dateTimeInZone } from '../utils/branchTime';

type Branch = { id: string; name: string; timezone: string; active: boolean; settings?: { currency?: string } | null };
type Supplier = { id: string; code: string; name: string; contactName?: string | null; email?: string | null; phone?: string | null; address?: string | null; active: boolean; _count?: { purchases: number } };
type InventoryItem = { id: string; name: string; unit: string; quantity: string; minimum: string };
type PurchaseLine = { inventoryItemId: string; name: string; unit: string; quantity: string; unitPrice: string };
type Purchase = { id: string; purchaseNumber: string; shopId: string; supplierId: string; supplier?: Supplier; purchaseDate: string; total: string; status: string; paymentStatus: string; supplierInvoice?: string | null; notes?: string | null; items: Array<PurchaseLine & { id: string; lineTotal: string }>; settlements: Array<{ id: string; amount: string; method: string; recordedAt: string }> };
type ReasonPrompt = { title: string; message: string; submit: (reason: string) => Promise<void> };

const money = (value: string | number | null | undefined, currency = 'INR') => value == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value));
const titleCase = (value: string) => value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const validDateKey = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export function AdminProcurementScreen() {
  const logout = useAuthStore((state) => state.logout);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [shopId, setShopId] = useState('');
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventorySearch, setInventorySearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [supplierModal, setSupplierModal] = useState(false);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [supplierForm, setSupplierForm] = useState({ code: '', name: '', contactName: '', email: '', phone: '', address: '' });
  const [purchaseDate, setPurchaseDate] = useState(dateKeyInZone(new Date(), 'Asia/Kolkata'));
  const [supplierForPurchase, setSupplierForPurchase] = useState('');
  const [supplierInvoice, setSupplierInvoice] = useState('');
  const [purchaseNotes, setPurchaseNotes] = useState('');
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLine[]>([]);
  const [lineItemId, setLineItemId] = useState('');
  const [lineQuantity, setLineQuantity] = useState('1');
  const [lineUnitPrice, setLineUnitPrice] = useState('');
  const [reasonPrompt, setReasonPrompt] = useState<ReasonPrompt | null>(null);
  const [reasonValue, setReasonValue] = useState('');
  const [settlement, setSettlement] = useState<Purchase | null>(null);
  const [settlementAmount, setSettlementAmount] = useState('');
  const [settlementMethod, setSettlementMethod] = useState('CASH');
  const [settlementReference, setSettlementReference] = useState('');
  const [settlementReason, setSettlementReason] = useState('');

  const loadBase = useCallback(async () => {
    setError(null);
    try {
      const [branchData, supplierData] = await Promise.all([
        apiRequest<any>('/api/admin/branches?limit=100'), apiRequest<any>('/api/admin/suppliers?limit=100'),
      ]);
      const nextBranches = branchData?.items ?? [];
      setBranches(nextBranches); setSuppliers(supplierData?.items ?? []);
      if (!shopId && nextBranches.length) setShopId((nextBranches.find((branch: Branch) => branch.active) ?? nextBranches[0]).id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Procurement data could not be loaded'); }
    finally { setLoading(false); }
  }, [shopId]);

  const loadBranch = useCallback(async () => {
    if (!shopId) { setPurchases([]); setInventory([]); return; }
    setLoading(true); setError(null);
    try {
      const [purchaseData, inventoryData] = await Promise.all([
        apiRequest<any>(`/api/admin/purchases?branchId=${encodeURIComponent(shopId)}&limit=100`),
        apiRequest<any>(`/api/inventory/${encodeURIComponent(shopId)}`),
      ]);
      setPurchases(purchaseData?.items ?? []); setInventory(inventoryData ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Branch procurement data could not be loaded'); }
    finally { setLoading(false); }
  }, [shopId]);

  useEffect(() => { void loadBase(); }, [loadBase]);
  useEffect(() => { void loadBranch(); }, [loadBranch]);

  const activeSuppliers = useMemo(() => suppliers.filter((supplier) => supplier.active), [suppliers]);
  const filteredInventory = useMemo(() => inventory.filter((item) => `${item.name} ${item.unit}`.toLowerCase().includes(inventorySearch.trim().toLowerCase())), [inventory, inventorySearch]);
  const branchName = (id: string) => branches.find((branch) => branch.id === id)?.name ?? id;
  const branchTimezone = branches.find((branch) => branch.id === shopId)?.timezone ?? 'Asia/Kolkata';
  const currency = branches.find((branch) => branch.id === shopId)?.settings?.currency ?? 'INR';

  async function refresh() { await Promise.all([loadBase(), loadBranch()]); }
  function askReason(title: string, message: string, submit: (value: string) => Promise<void>) { setReasonValue(''); setReasonPrompt({ title, message, submit }); }
  async function confirmReason() {
    const value = reasonValue.trim();
    if (value.length < 3) { setError('Enter a reason with at least three characters.'); return; }
    const submit = reasonPrompt?.submit; setReasonPrompt(null); if (submit) await submit(value);
  }
  function editSupplier(supplier?: Supplier) {
    setSupplierId(supplier?.id ?? null);
    setSupplierForm({ code: supplier?.code ?? '', name: supplier?.name ?? '', contactName: supplier?.contactName ?? '', email: supplier?.email ?? '', phone: supplier?.phone ?? '', address: supplier?.address ?? '' });
    setSupplierModal(true); setError(null);
  }
  async function saveSupplier() {
    if (supplierForm.code.trim().length < 2 || supplierForm.name.trim().length < 2) { setError('Enter a supplier code and name.'); return; }
    setSaving(true); setError(null);
    try {
      const method = supplierId ? 'PATCH' : 'POST';
      await apiRequest(supplierId ? `/api/admin/suppliers/${supplierId}` : '/api/admin/suppliers', { method, body: JSON.stringify({ ...supplierForm, code: supplierForm.code.trim(), name: supplierForm.name.trim(), contactName: supplierForm.contactName.trim() || undefined, email: supplierForm.email.trim() || undefined, phone: supplierForm.phone.trim() || undefined, address: supplierForm.address.trim() || undefined }) }, true);
      setSupplierModal(false); await loadBase();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Supplier could not be saved'); }
    finally { setSaving(false); }
  }
  function toggleSupplier(supplier: Supplier) {
    askReason(supplier.active ? 'Archive supplier' : 'Restore supplier', `${supplier.active ? 'Archive' : 'Restore'} ${supplier.name}?`, async (reason) => {
      setSaving(true); setError(null);
      try { await apiRequest(`/api/admin/suppliers/${supplier.id}/archive`, { method: 'POST', body: JSON.stringify({ active: !supplier.active, reason }) }, true); await loadBase(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Supplier status could not be changed'); }
      finally { setSaving(false); }
    });
  }
  function addPurchaseLine() {
    const item = inventory.find((entry) => entry.id === lineItemId);
    if (!item || !/^\d+(\.\d{1,3})?$/.test(lineQuantity) || Number(lineQuantity) <= 0 || !/^\d+(\.\d{1,2})?$/.test(lineUnitPrice) || Number(lineUnitPrice) < 0) { setError('Choose an ingredient and enter a valid quantity and unit price.'); return; }
    setPurchaseLines((current) => [...current, { inventoryItemId: item.id, name: item.name, unit: item.unit, quantity: lineQuantity, unitPrice: lineUnitPrice }]);
    setLineItemId(''); setLineQuantity('1'); setLineUnitPrice(''); setError(null);
  }
  function editLine(index: number, key: 'quantity' | 'unitPrice', value: string) { setPurchaseLines((current) => current.map((line, position) => position === index ? { ...line, [key]: value } : line)); }
  async function createPurchase() {
    if (!shopId || !branches.find((branch) => branch.id === shopId)?.active || !supplierForPurchase || !validDateKey(purchaseDate) || !purchaseLines.length || !supplierInvoice.trim()) { setError('Choose an active branch, supplier, invoice reference, purchase date, and at least one line item.'); return; }
    if (purchaseLines.some((line) => !/^\d+(\.\d{1,3})?$/.test(line.quantity) || Number(line.quantity) <= 0 || !/^\d+(\.\d{1,2})?$/.test(line.unitPrice))) { setError('Fix invalid line quantities or unit prices.'); return; }
    setSaving(true); setError(null);
    try {
      await apiRequestIdempotent('/api/admin/purchases', { method: 'POST', body: JSON.stringify({ shopId, supplierId: supplierForPurchase, purchaseDate: dateTimeInZone(purchaseDate, '12:00', branchTimezone).toISOString(), paymentStatus: 'UNPAID', supplierInvoice: supplierInvoice.trim() || undefined, notes: purchaseNotes.trim() || undefined, items: purchaseLines }) }, 'purchase_create');
      setPurchaseLines([]); setSupplierInvoice(''); setPurchaseNotes(''); await loadBranch();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Purchase could not be created'); }
    finally { setSaving(false); }
  }
  function reviewPurchase(purchase: Purchase, action: 'approve' | 'reject') {
    askReason(action === 'approve' ? 'Approve purchase' : 'Reject purchase', `${action === 'approve' ? 'Approve and receive' : 'Reject'} ${purchase.purchaseNumber} · ${money(purchase.total, currency)}?`, async (reason) => {
      setSaving(true); setError(null);
      try { await apiRequest(`/api/admin/purchases/${purchase.id}/${action}`, { method: 'POST', body: JSON.stringify({ reason }) }, true); await loadBranch(); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Purchase review failed'); }
      finally { setSaving(false); }
    });
  }
  function openSettlement(purchase: Purchase) {
    const paid = purchase.settlements.reduce((sum, entry) => sum + Number(entry.amount), 0);
    setSettlement(purchase); setSettlementAmount(Math.max(0, Number(purchase.total) - paid).toFixed(2)); setSettlementMethod('CASH'); setSettlementReference(''); setSettlementReason(''); setError(null);
  }
  async function recordSettlement() {
    if (!settlement || !/^\d+(\.\d{1,2})?$/.test(settlementAmount) || Number(settlementAmount) <= 0 || settlementReason.trim().length < 5) { setError('Enter a positive amount and an audit reason of at least five characters.'); return; }
    if (['UPI', 'CARD'].includes(settlementMethod) && !settlementReference.trim()) { setError('Enter the supplier payment reference.'); return; }
    setSaving(true); setError(null);
    try {
      await apiRequestIdempotent(`/api/admin/purchases/${settlement.id}/settlements`, { method: 'POST', body: JSON.stringify({ amount: settlementAmount, method: settlementMethod, reference: settlementReference.trim() || undefined, reason: settlementReason.trim() }) }, 'supplier_settlement');
      setSettlement(null); await loadBranch();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Supplier settlement failed'); }
    finally { setSaving(false); }
  }

  if (loading && !branches.length && !suppliers.length) return <SafeAreaView style={styles.center}><ActivityIndicator color={colors.primary}/><Text style={styles.muted}>Loading procurement…</Text></SafeAreaView>;
  return <SafeAreaView style={styles.safe} edges={['top']}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void refresh()}/> }>
      <View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.eyebrow}>RESTAURANTOS · ADMIN</Text><Text style={styles.heading}>Procurement</Text><Text style={styles.muted}>Suppliers, purchases, stock receiving and settlements</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={() => void logout()} style={styles.logout}><Text style={styles.logoutText}>↗</Text></Pressable></View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.card}><Text style={styles.title}>Purchase branch</Text><View style={styles.chips}>{branches.map((branch) => <Chip key={branch.id} label={`${branch.name}${branch.active ? '' : ' · Archived'}`} active={shopId === branch.id} onPress={() => { setShopId(branch.id); setPurchaseDate(dateKeyInZone(new Date(), branch.timezone)); setPurchaseLines([]); }}/>)}</View>{!branches.length ? <Text style={styles.muted}>Create a branch before recording purchases.</Text> : null}</View>

      <View style={styles.card}><View style={styles.row}><Text style={styles.title}>Suppliers · {suppliers.length}</Text><Pressable onPress={() => editSupplier()} style={styles.smallPrimary}><Text style={styles.primaryText}>＋ Add</Text></Pressable></View>{suppliers.map((supplier) => <View key={supplier.id} style={styles.record}><View style={{ flex: 1 }}><Text style={styles.recordTitle}>{supplier.name} · {supplier.code}</Text><Text style={styles.muted}>{supplier.contactName || 'No contact'} · {supplier.phone || supplier.email || 'No contact details'} · {supplier._count?.purchases ?? 0} purchases</Text></View><View style={styles.actions}><Pressable onPress={() => editSupplier(supplier)} style={styles.smallSecondary}><Text style={styles.secondaryText}>Edit</Text></Pressable><Pressable disabled={saving} onPress={() => toggleSupplier(supplier)} style={styles.smallSecondary}><Text style={styles.secondaryText}>{supplier.active ? 'Archive' : 'Restore'}</Text></Pressable></View></View>)}{!suppliers.length ? <Text style={styles.muted}>No suppliers configured.</Text> : null}</View>

      <View style={styles.card}><Text style={styles.title}>Create purchase draft</Text><Text style={styles.label}>Active supplier</Text><View style={styles.chips}>{activeSuppliers.map((supplier) => <Chip key={supplier.id} label={supplier.name} active={supplierForPurchase === supplier.id} onPress={() => setSupplierForPurchase(supplier.id)}/>)}</View>
        <Field label="Purchase date · YYYY-MM-DD" value={purchaseDate} onChange={setPurchaseDate}/><Field label="Supplier invoice · required for duplicate protection" value={supplierInvoice} onChange={setSupplierInvoice}/><Field label="Notes" value={purchaseNotes} onChange={setPurchaseNotes}/>
        <Text style={styles.label}>Inventory item</Text><TextInput value={inventorySearch} onChangeText={setInventorySearch} placeholder="Search branch inventory" style={styles.input}/><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{filteredInventory.slice(0, 40).map((item) => <Chip key={item.id} label={`${item.name} · ${item.unit}`} active={lineItemId === item.id} onPress={() => setLineItemId(item.id)}/>)}</ScrollView>
        {lineItemId ? <><Field label="Quantity" value={lineQuantity} onChange={setLineQuantity} keyboard="decimal-pad"/><Field label="Unit price" value={lineUnitPrice} onChange={setLineUnitPrice} keyboard="decimal-pad"/><Pressable onPress={addPurchaseLine} style={styles.secondaryButton}><Text style={styles.secondaryText}>＋ Add purchase line</Text></Pressable></> : null}
        {purchaseLines.map((line, index) => <View key={`${line.inventoryItemId}-${index}`} style={styles.record}><View style={{ flex: 1 }}><Text style={styles.recordTitle}>{line.name} · {line.unit}</Text><View style={styles.lineInputs}><TextInput value={line.quantity} onChangeText={(value) => editLine(index, 'quantity', value)} keyboardType="decimal-pad" placeholder="Qty" style={styles.lineInput}/><TextInput value={line.unitPrice} onChangeText={(value) => editLine(index, 'unitPrice', value)} keyboardType="decimal-pad" placeholder="Unit price" style={styles.lineInput}/></View></View><Pressable onPress={() => setPurchaseLines((current) => current.filter((_, position) => position !== index))} style={styles.smallSecondary}><Text style={styles.secondaryText}>Remove</Text></Pressable></View>)}
        <Text style={styles.muted}>The server calculates totals, validates units, and adds inventory only after approval. Supplier settlements are recorded separately.</Text><Pressable disabled={saving || !shopId || !branches.find((branch) => branch.id === shopId)?.active || !supplierForPurchase || !supplierInvoice.trim() || !purchaseLines.length} onPress={() => void createPurchase()} style={[styles.primaryButton, (saving || !shopId || !branches.find((branch) => branch.id === shopId)?.active || !supplierForPurchase || !supplierInvoice.trim() || !purchaseLines.length) && styles.disabled]}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Submit purchase for approval'}</Text></Pressable>
      </View>

      <View style={styles.card}><Text style={styles.title}>Purchases · {branchName(shopId)}</Text>{purchases.map((purchase) => <View key={purchase.id} style={styles.purchase}><View style={styles.row}><View style={{ flex: 1 }}><Text style={styles.recordTitle}>{purchase.purchaseNumber} · {money(purchase.total, currency)}</Text><Text style={styles.muted}>{purchase.supplier?.name ?? 'Supplier'} · {new Date(purchase.purchaseDate).toLocaleDateString('en-IN')} · {purchase.supplierInvoice || 'No invoice reference'}</Text></View><Text style={[styles.badge, purchase.status === 'APPROVED' ? styles.good : purchase.status === 'PENDING' ? styles.warn : null]}>{titleCase(purchase.status)}</Text></View>{purchase.items.map((item) => <Text key={item.id} style={styles.muted}>{item.name}: {item.quantity} {item.unit} × {money(item.unitPrice, currency)} = {money(item.lineTotal, currency)}</Text>)}<Text style={styles.muted}>Payment {titleCase(purchase.paymentStatus)}{purchase.settlements?.length ? ` · ${purchase.settlements.map((entry) => `${money(entry.amount, currency)} ${titleCase(entry.method)}`).join(', ')}` : ''}</Text>{purchase.notes ? <Text style={styles.muted}>{purchase.notes}</Text> : null}{purchase.status === 'PENDING' ? <View style={styles.actions}><Pressable disabled={saving} onPress={() => reviewPurchase(purchase, 'approve')} style={styles.smallPrimary}><Text style={styles.primaryText}>Approve & receive</Text></Pressable><Pressable disabled={saving} onPress={() => reviewPurchase(purchase, 'reject')} style={styles.smallSecondary}><Text style={styles.secondaryText}>Reject</Text></Pressable></View> : purchase.status === 'APPROVED' && purchase.paymentStatus !== 'PAID' ? <Pressable disabled={saving} onPress={() => openSettlement(purchase)} style={styles.primaryButton}><Text style={styles.primaryText}>Record supplier payment</Text></Pressable> : null}</View>)}{!purchases.length ? <Text style={styles.muted}>No purchases are recorded for this branch.</Text> : null}</View>
    </ScrollView>

    <Modal visible={supplierModal} animationType="slide" onRequestClose={() => setSupplierModal(false)}><SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.modalContent}><Pressable onPress={() => setSupplierModal(false)}><Text style={styles.secondaryText}>‹  Procurement</Text></Pressable><Text style={styles.heading}>{supplierId ? 'Edit supplier' : 'Add supplier'}</Text><Field label="Supplier code" value={supplierForm.code} onChange={(value) => setSupplierForm((current) => ({ ...current, code: value }))}/><Field label="Supplier name" value={supplierForm.name} onChange={(value) => setSupplierForm((current) => ({ ...current, name: value }))}/><Field label="Contact name" value={supplierForm.contactName} onChange={(value) => setSupplierForm((current) => ({ ...current, contactName: value }))}/><Field label="Email" value={supplierForm.email} onChange={(value) => setSupplierForm((current) => ({ ...current, email: value }))}/><Field label="Phone" value={supplierForm.phone} onChange={(value) => setSupplierForm((current) => ({ ...current, phone: value }))}/><Field label="Address" value={supplierForm.address} onChange={(value) => setSupplierForm((current) => ({ ...current, address: value }))}/>{error ? <Text style={styles.error}>{error}</Text> : null}<Pressable disabled={saving} onPress={() => void saveSupplier()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Save supplier'}</Text></Pressable></ScrollView></SafeAreaView></Modal>

    <Modal visible={Boolean(reasonPrompt)} transparent animationType="fade" onRequestClose={() => setReasonPrompt(null)}><View style={styles.backdrop}><View style={styles.dialog}><Text style={styles.title}>{reasonPrompt?.title}</Text><Text style={styles.muted}>{reasonPrompt?.message}</Text><TextInput value={reasonValue} onChangeText={setReasonValue} placeholder="Audit reason" multiline style={[styles.input, styles.multiline]}/>{error ? <Text style={styles.error}>{error}</Text> : null}<View style={styles.actions}><Pressable onPress={() => setReasonPrompt(null)} style={styles.smallSecondary}><Text style={styles.secondaryText}>Cancel</Text></Pressable><Pressable onPress={() => void confirmReason()} style={styles.smallPrimary}><Text style={styles.primaryText}>Continue</Text></Pressable></View></View></View></Modal>

    <Modal visible={Boolean(settlement)} animationType="slide" onRequestClose={() => setSettlement(null)}><SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.modalContent}><Pressable onPress={() => setSettlement(null)}><Text style={styles.secondaryText}>‹  Purchases</Text></Pressable><Text style={styles.heading}>Supplier settlement</Text><Text style={styles.muted}>{settlement?.purchaseNumber} · {money(settlement?.total, currency)}</Text><Field label="Payment amount" value={settlementAmount} onChange={setSettlementAmount} keyboard="decimal-pad"/><Text style={styles.label}>Payment method</Text><View style={styles.chips}>{['CASH','UPI','CARD','OTHER'].map((method) => <Chip key={method} label={titleCase(method)} active={settlementMethod === method} onPress={() => setSettlementMethod(method)}/>)}</View>{['UPI','CARD'].includes(settlementMethod) ? <Field label="Payment reference" value={settlementReference} onChange={setSettlementReference}/> : null}<Field label="Audit reason · at least 5 characters" value={settlementReason} onChange={setSettlementReason}/>{error ? <Text style={styles.error}>{error}</Text> : null}<Pressable disabled={saving} onPress={() => void recordSettlement()} style={styles.primaryButton}><Text style={styles.primaryText}>{saving ? 'Saving…' : 'Record supplier settlement'}</Text></Pressable></ScrollView></SafeAreaView></Modal>
  </SafeAreaView>;
}

function Field({ label, value, onChange, keyboard = 'default' }: { label: string; value: string; onChange: (value: string) => void; keyboard?: 'default' | 'decimal-pad' }) { return <View style={styles.field}><Text style={styles.label}>{label}</Text><TextInput value={value} onChangeText={onChange} keyboardType={keyboard} autoCapitalize="sentences" style={styles.input}/></View>; }
function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) { return <Pressable onPress={onPress} style={[styles.chip, active && styles.chipActive]}><Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text></Pressable>; }
const styles = StyleSheet.create({ safe:{flex:1,backgroundColor:colors.background},center:{flex:1,alignItems:'center',justifyContent:'center',backgroundColor:colors.background},content:{padding:spacing.lg,paddingBottom:48},modalContent:{padding:spacing.lg,paddingBottom:48},header:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:12},eyebrow:{fontSize:10,fontWeight:'900',letterSpacing:.7,color:colors.primary},heading:{fontSize:24,fontWeight:'900',color:colors.text,marginTop:3},muted:{fontSize:11,color:colors.muted,marginTop:4},logout:{width:40,height:40,borderRadius:20,alignItems:'center',justifyContent:'center',backgroundColor:colors.primarySoft},logoutText:{color:colors.primary,fontWeight:'900'},card:{backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:radius.lg,padding:spacing.md,marginTop:10},title:{fontSize:16,fontWeight:'900',color:colors.text},row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},chips:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:7,paddingVertical:8},chip:{borderWidth:1,borderColor:colors.line,borderRadius:radius.pill,paddingHorizontal:10,paddingVertical:7,backgroundColor:colors.white},chipActive:{backgroundColor:colors.primary,borderColor:colors.primary},chipText:{fontSize:10,color:colors.text,fontWeight:'700'},chipTextActive:{color:colors.white},label:{fontSize:11,fontWeight:'800',color:colors.text,marginTop:10},field:{marginTop:6},input:{minHeight:42,borderWidth:1,borderColor:colors.line,borderRadius:radius.md,paddingHorizontal:10,color:colors.text,backgroundColor:colors.white,marginTop:5},multiline:{minHeight:80,textAlignVertical:'top'},record:{flexDirection:'row',alignItems:'center',gap:7,borderTopWidth:1,borderTopColor:colors.line,paddingTop:10,marginTop:8},recordTitle:{fontSize:12,fontWeight:'900',color:colors.text},actions:{flexDirection:'row',gap:7,alignItems:'center'},smallPrimary:{minHeight:38,justifyContent:'center',alignItems:'center',backgroundColor:colors.primary,borderRadius:radius.md,paddingHorizontal:10},smallSecondary:{minHeight:38,justifyContent:'center',alignItems:'center',backgroundColor:colors.primarySoft,borderRadius:radius.md,paddingHorizontal:10},primaryText:{fontSize:10,fontWeight:'900',color:colors.white},secondaryText:{fontSize:10,fontWeight:'900',color:colors.primary},secondaryButton:{minHeight:42,alignItems:'center',justifyContent:'center',borderWidth:1,borderColor:colors.line,borderRadius:radius.md,marginTop:8},primaryButton:{minHeight:44,alignItems:'center',justifyContent:'center',backgroundColor:colors.primary,borderRadius:radius.md,marginTop:10,paddingHorizontal:12},disabled:{opacity:.5},purchase:{borderTopWidth:1,borderTopColor:colors.line,paddingTop:12,marginTop:9},badge:{fontSize:10,fontWeight:'900',paddingHorizontal:8,paddingVertical:5,borderRadius:radius.pill,overflow:'hidden',backgroundColor:colors.primarySoft,color:colors.text},good:{color:colors.green,backgroundColor:colors.greenSoft},warn:{color:'#A5570A',backgroundColor:colors.amberSoft},lineInputs:{flexDirection:'row',gap:8},lineInput:{flex:1,minHeight:36,borderWidth:1,borderColor:colors.line,borderRadius:radius.sm,paddingHorizontal:8,marginTop:5,color:colors.text},error:{backgroundColor:colors.redSoft,color:colors.red,padding:9,borderRadius:radius.md,marginVertical:8,fontSize:12},backdrop:{flex:1,justifyContent:'center',padding:20,backgroundColor:'#0007'},dialog:{backgroundColor:colors.surface,borderRadius:radius.lg,padding:16}});
