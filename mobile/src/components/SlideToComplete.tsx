import React, { useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { colors, radius } from '../theme/theme';

export function SlideToComplete({ label, disabled, onComplete, loading }: { label: string; disabled?: boolean; loading?: boolean; onComplete: () => void }) {
  const translate = useRef(new Animated.Value(0)).current;
  const [width, setWidth] = useState(300);
  const thumb = 44;
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => !disabled && !loading,
    onMoveShouldSetPanResponder: () => !disabled && !loading,
    onPanResponderMove: (_, gesture) => {
      if (disabled || loading) return;
      translate.setValue(Math.max(0, Math.min(width - thumb - 8, gesture.dx)));
    },
    onPanResponderRelease: (_, gesture) => {
      if (disabled || loading) return;
      if (gesture.dx >= width - thumb - 24) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onComplete();
      } else {
        Animated.spring(translate, { toValue: 0, useNativeDriver: true }).start();
      }
    },
  });

  const reset = () => Animated.spring(translate, { toValue: 0, useNativeDriver: true }).start();
  return <View>
    <View style={[styles.track, (disabled || loading) && styles.disabled]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Animated.View {...responder.panHandlers} style={[styles.thumb, { transform: [{ translateX: translate }] }]}>
        <Text style={styles.arrow}>›</Text>
      </Animated.View>
      <Text style={styles.label}>{loading ? 'Submitting…' : label}</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={`Alternative confirmation: ${label}`} onPress={() => !disabled && !loading && (onComplete(), reset())} style={styles.alternative}>
      <Text style={styles.alternativeText}>Tap to confirm instead</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  track: { height: 52, borderRadius: radius.pill, backgroundColor: colors.primary, justifyContent: 'center', padding: 4, overflow: 'hidden' },
  disabled: { opacity: 0.45 }, thumb: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center', zIndex: 2 },
  arrow: { color: colors.primary, fontSize: 28, lineHeight: 30, marginTop: -2 }, label: { position: 'absolute', left: 56, right: 12, textAlign: 'center', color: '#fff', fontWeight: '800', fontSize: 13 },
  alternative: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 12 }, alternativeText: { color: colors.muted, fontSize: 12, textDecorationLine: 'underline' },
});
