import { create } from 'zustand';

export type RoleName = 'ADMIN' | 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN_STAFF';
export type Shop = { id: string; code: string; name: string };
export type AuthUser = { id: string; name: string; email: string; role: RoleName; employeeShops: Shop[]; managerShops: Shop[] };

type AuthState = {
  user: AuthUser | null;
  selectedShopId: string | null;
  setUser: (user: AuthUser | null) => void;
  setSelectedShop: (shopId: string | null) => void;
  logout: () => void;
};

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  selectedShopId: null,
  setUser: (user) => set({ user, selectedShopId: user ? (user.managerShops[0]?.id ?? user.employeeShops[0]?.id ?? null) : null }),
  setSelectedShop: (selectedShopId) => set({ selectedShopId }),
  logout: () => set({ user: null, selectedShopId: null }),
}));
