import React, { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { apiRequest, saveSession } from '../services/api';
import { useAuthStore, AuthUser } from '../stores/authStore';
import { colors, radius, spacing } from '../theme/theme';

export function AuthScreen() {
  const setUser = useAuthStore((state) => state.setUser);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function devLogin() {
    if (!__DEV__) return;
    setError(null); setBusy(true);
    try {
      const data = await apiRequest<any>('/api/auth/mobile/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      await saveSession(data.accessToken, data.csrfToken);
      setUser(data.user);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Login failed'); }
    finally { setBusy(false); }
  }

  async function googleLogin() {
    setError(null); setBusy(true);
    try {
      const google = await import('@react-native-google-signin/google-signin');
      google.GoogleSignin.configure({ webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '' });
      await google.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      await google.GoogleSignin.signOut();
      const result = await google.GoogleSignin.signIn();
      if (!result.data?.idToken) throw new Error('Google did not return an identity token');
      const data = await apiRequest<any>('/api/auth/google', { method: 'POST', body: JSON.stringify({ idToken: result.data.idToken }) });
      await saveSession(data.accessToken, data.csrfToken);
      setUser(data.user);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Google sign-in failed';
      setError(message.includes('RNGoogleSignin') ? 'Google Sign-In requires a rebuilt native app. Start a development build, not Expo Go.' : message);
    } finally { setBusy(false); }
  }

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.wrap} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.brand}><View style={styles.logoMark}><Text style={styles.logoText}>R</Text></View><Text style={styles.brandName}>RestaurantOS</Text></View>
      <View style={styles.card}>
        <Text style={styles.title}>Good afternoon</Text><Text style={styles.subtitle}>Sign in to continue operations</Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {__DEV__ ? <View style={styles.dev}><Text style={styles.devTitle}>Development login</Text>
          <TextInput value={email} onChangeText={setEmail} placeholder="Email" autoCapitalize="none" style={styles.input} />
          <TextInput value={password} onChangeText={setPassword} placeholder="Password" secureTextEntry style={styles.input} />
          <Pressable onPress={devLogin} style={styles.devButton}><Text style={styles.devButtonText}>Development sign in</Text></Pressable>
        </View> : null}
        <Pressable disabled={busy} onPress={googleLogin} style={({ pressed }) => [styles.google, pressed && styles.pressed]}>
          <Text style={styles.googleText}>{busy ? 'Connecting…' : 'Continue with Google'}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, wrap: { flex: 1, justifyContent: 'center', padding: spacing.xl },
  brand: { alignItems: 'center', marginBottom: spacing.xl }, logoMark: { width: 58, height: 58, borderRadius: 18, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }, logoText: { color: '#fff', fontSize: 32, fontWeight: '900' }, brandName: { marginTop: 8, color: colors.text, fontWeight: '900', fontSize: 18 },
  card: { backgroundColor: colors.surface, borderRadius: radius.xl, padding: spacing.xl, borderWidth: 1, borderColor: colors.line }, title: { fontSize: 24, fontWeight: '900', color: colors.text, textAlign: 'center' }, subtitle: { color: colors.muted, textAlign: 'center', marginTop: 6, marginBottom: 20 },
  google: { height: 54, backgroundColor: colors.primary, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' }, pressed: { opacity: 0.8 }, googleText: { color: '#fff', fontWeight: '800', fontSize: 16 }, error: { color: colors.red, marginTop: 12, textAlign: 'center' },
  dev: { marginTop: 24, paddingTop: 16, borderTopWidth: 1, borderColor: colors.line }, devTitle: { color: colors.muted, fontWeight: '700', marginBottom: 8 }, input: { height: 46, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, marginBottom: 8, backgroundColor: '#fff' }, devButton: { height: 44, borderRadius: radius.md, backgroundColor: colors.dark, alignItems: 'center', justifyContent: 'center' }, devButtonText: { color: '#fff', fontWeight: '700' },
});
