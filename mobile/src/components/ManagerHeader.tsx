import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAuthStore } from '../stores/authStore';
import { colors, radius, spacing } from '../theme/theme';

export function ManagerHeader({ title }: { title: string }) {
  const { user, selectedShopId, setSelectedShop, logout } = useAuthStore();
  const shops = user?.managerShops ?? [];
  const selected = shops.find((shop) => shop.id === selectedShopId);
  return <View style={styles.wrap}>
    <View style={styles.top}><View style={{ flex: 1 }}><Text style={styles.brand}>RestaurantOS <Text style={styles.role}>/ Manager</Text></Text><Text style={styles.title}>{title}</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={() => void logout()} style={styles.avatar}><Text style={styles.avatarText}>{user?.name?.[0] ?? 'M'}</Text></Pressable></View>
    <View style={styles.branchLine}><Text style={styles.branchName}>{selected?.name ?? 'Select store'}</Text><Text style={styles.date}>{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</Text></View>
    {shops.length > 1 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.shops}>{shops.map((shop) => <Pressable key={shop.id} onPress={() => setSelectedShop(shop.id)} style={[styles.shopChip, selectedShopId === shop.id && styles.shopChipActive]}><Text style={[styles.shopText, selectedShopId === shop.id && styles.shopTextActive]}>{shop.name}</Text></Pressable>)}</ScrollView> : null}
  </View>;
}

const styles = StyleSheet.create({ wrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.line }, top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, brand: { color: colors.text, fontSize: 14, fontWeight: '900' }, role: { color: colors.muted, fontWeight: '600' }, title: { color: colors.text, fontSize: 22, fontWeight: '900', marginTop: 8 }, avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }, avatarText: { color: colors.primary, fontWeight: '900' }, branchLine: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }, branchName: { color: colors.primary, fontWeight: '800', fontSize: 13 }, date: { color: colors.muted, fontSize: 12 }, shops: { gap: 8, paddingTop: 10 }, shopChip: { borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, paddingVertical: 7, paddingHorizontal: 11 }, shopChipActive: { backgroundColor: colors.primary, borderColor: colors.primary }, shopText: { color: colors.muted, fontWeight: '700', fontSize: 12 }, shopTextActive: { color: colors.white } });
