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
import { colors } from '../theme/theme';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

function TabIcon({ label, focused }: { label: string; focused: boolean }) {
  const glyph: Record<string,string> = { Home:'⌂', Tasks:'✓', Team:'◎', Operations:'▦', Profile:'◉', Tables:'▦', Orders:'☷', Alerts:'◔', Billing:'₹', Kitchen:'♨', Branches:'◆', Business:'▣', Management:'◎', More:'⋯', Overview:'⌂' };
  return <Text style={{fontSize:20,color:focused?colors.primary:colors.muted}}>{glyph[label] ?? '•'}</Text>;
}

function tabsForRole(role: string) {
  if (role === 'ADMIN') return [{name:'Overview',title:'Overview',component:<RoleScreen title="Business overview" mode="Overview"/>},{name:'Branches',title:'Branches',component:<RoleScreen title="Branches" mode="Branches"/>},{name:'Business',title:'Business',component:<RoleScreen title="Business management" mode="Business"/>},{name:'Management',title:'Management',component:<RoleScreen title="People & controls" mode="Management"/>},{name:'More',title:'More',component:<RoleScreen title="Admin tools" mode="More"/>}];
  if (role === 'MANAGER') return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Tasks',title:'Tasks',component:<RoleScreen title="Tasks" mode="Tasks"/>},{name:'Team',title:'Team',component:<RoleScreen title="Team" mode="Team"/>},{name:'Operations',title:'Operations',component:<RoleScreen title="Operations" mode="Operations"/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
  if (role === 'CASHIER') return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Orders',title:'Orders',component:<RoleScreen title="Orders" mode="Orders"/>},{name:'Billing',title:'Billing',component:<RoleScreen title="Billing" mode="Billing"/>},{name:'Alerts',title:'Alerts',component:<RoleScreen title="Alerts" mode="Alerts"/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
  if (role === 'WAITER') return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Tables',title:'Tables',component:<RoleScreen title="Tables" mode="Tables"/>},{name:'Orders',title:'Orders',component:<RoleScreen title="Orders" mode="Orders"/>},{name:'Alerts',title:'Alerts',component:<RoleScreen title="Alerts" mode="Alerts"/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
  return [{name:'Home',title:'Home',component:<DashboardScreen/>},{name:'Kitchen',title:'Kitchen',component:<RoleScreen title="Kitchen display" mode="Kitchen"/>},{name:'Tasks',title:'Tasks',component:<RoleScreen title="Tasks" mode="Tasks"/>},{name:'Alerts',title:'Alerts',component:<RoleScreen title="Alerts" mode="Alerts"/>},{name:'Profile',title:'Profile',component:<RoleScreen title="Profile" mode="Profile"/>}];
}

function MainApp() {
  const user = useAuthStore((state)=>state.user);
  const tabs = tabsForRole(user?.role ?? 'WAITER');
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
