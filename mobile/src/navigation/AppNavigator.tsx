import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useAuthStore } from '../stores/authStore';
import { apiRequest, getSession } from '../services/api';
import { AuthScreen } from '../screens/AuthScreen';
import { DashboardScreen } from '../screens/DashboardScreen';
import { RoleScreen } from '../screens/RoleScreen';
import { ManagerHomeScreen } from '../screens/ManagerHomeScreen';
import { ManagerTasksScreen } from '../screens/ManagerTasksScreen';
import { ManagerTeamScreen } from '../screens/ManagerTeamScreen';
import { ManagerMenuScreen } from '../screens/ManagerMenuScreen';
import { ManagerReviewScreen } from '../screens/ManagerReviewScreen';
import { CashierHomeScreen } from '../screens/CashierHomeScreen';
import { ChefHomeScreen } from '../screens/ChefHomeScreen';
import { AdminScreen } from '../screens/AdminScreen';
import { AdminProcurementScreen } from '../screens/AdminProcurementScreen';
import { colors } from '../theme/theme';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

function TabIcon({ label, focused }: { label: string; focused: boolean }) {
  const glyph: Record<string,string> = { Home:'⌂', Tasks:'✓', Team:'◎', Operations:'▦', Profile:'◉', Tables:'▦', Orders:'☷', Alerts:'◔', Billing:'₹', Kitchen:'♨', Branches:'◆', Employees:'♙', Finance:'₹', Payroll:'₹', Refunds:'↩', Procurement:'▤', Business:'▣', Management:'◎', More:'⋯', Overview:'⌂' };
  return <Text style={{fontSize:20,color:focused?colors.primary:colors.muted}}>{glyph[label] ?? '•'}</Text>;
}

function tabsForRole(role: string) {
  if (role === 'ADMIN') return [{name:'Overview',title:'Overview',component:<AdminScreen title="Business overview" mode="Overview"/>},{name:'Branches',title:'Branches',component:<AdminScreen title="Branch management" mode="Branches"/>},{name:'Employees',title:'Employees',component:<AdminScreen title="Employee management" mode="Employees"/>},{name:'Finance',title:'Finance',component:<AdminScreen title="Financial reports" mode="Finance"/>},{name:'Payroll',title:'Payroll',component:<AdminScreen title="Payroll management" mode="Payroll"/>},{name:'Refunds',title:'Refunds',component:<AdminScreen title="Refund review" mode="Refunds"/>},{name:'Procurement',title:'Procurement',component:<AdminProcurementScreen/>},{name:'More',title:'More',component:<AdminScreen title="Business controls" mode="More"/>}];
  if (role === 'MANAGER') return [{name:'Home',title:'Home',component:<ManagerHomeScreen/>},{name:'Tasks',title:'Tasks',component:<ManagerTasksScreen/>},{name:'Team',title:'Team',component:<ManagerTeamScreen/>},{name:'Menu',title:'Menu',component:<ManagerMenuScreen/>},{name:'Review',title:'Review',component:<ManagerReviewScreen/>}];
  if (role === 'CASHIER') return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
  if (role === 'WAITER') return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
  if (role === 'KITCHEN_STAFF') return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
  return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
}

function MainApp() {
  const user = useAuthStore((state)=>state.user);
  const tabs = tabsForRole(user?.role ?? 'WAITER');
  // Frontline roles work from one time-aware operational dashboard. Their
  // account actions live in the dashboard header, so they do not need tabs.
  if (user?.role === 'CASHIER') return <CashierHomeScreen/>;
  if (user?.role === 'KITCHEN_STAFF') return <ChefHomeScreen/>;
  if (user?.role === 'WAITER') {
    return <DashboardScreen/>;
  }
  return <Tabs.Navigator screenOptions={({route})=>({headerShown:false,tabBarActiveTintColor:colors.primary,tabBarInactiveTintColor:colors.muted,tabBarStyle:{height:68,paddingTop:8,paddingBottom:8,borderTopColor:'#EEE8E1'},tabBarIcon:({focused})=><TabIcon label={route.name} focused={focused}/>})}>{tabs.map((tab)=><Tabs.Screen key={tab.name} name={tab.name} options={{title:tab.title}}>{() => tab.component}</Tabs.Screen>)}</Tabs.Navigator>;
}

export function AppNavigator() {
  const user = useAuthStore((state)=>state.user);
  const setUser = useAuthStore((state)=>state.setUser);
  const [restoring,setRestoring]=useState(true);
  useEffect(()=>{(async()=>{const session=await getSession();if(session){try{const me=await apiRequest<any>('/api/auth/me');setUser(me);}catch{setUser(null);}}setRestoring(false);})();},[setUser]);
  if(restoring) return <View style={{flex:1,alignItems:'center',justifyContent:'center'}}><ActivityIndicator color={colors.primary}/></View>;
  return <NavigationContainer><Stack.Navigator screenOptions={{headerShown:false}}>{user?<Stack.Screen name="Main" component={MainApp}/>:<Stack.Screen name="Auth" component={AuthScreen}/>}</Stack.Navigator></NavigationContainer>;
}
