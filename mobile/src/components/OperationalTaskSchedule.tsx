import React, { useEffect, useMemo, useRef } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '../theme/theme';
import { tasksForBranchDay, taskTiming, type OperationalTask } from '../utils/operationalSchedule';

type Props<T extends OperationalTask> = {
  tasks: T[];
  timeZone: string;
  now: Date;
  userId?: string;
  selectedTaskId?: string | null;
  onSelectTask?: (task: T) => void;
  title?: string;
  note?: string;
};

const CARD_WIDTH = 154;
const CARD_GAP = spacing.sm;

export function OperationalTaskSchedule<T extends OperationalTask>({
  tasks, timeZone, now, userId, selectedTaskId, onSelectTask,
  title = 'Today’s schedule', note,
}: Props<T>) {
  const list = useRef<FlatList<T>>(null);
  const autoScrolledTask = useRef<string | null>(null);
  const data = useMemo(() => tasksForBranchDay(tasks, timeZone, now), [tasks, timeZone, now]);

  useEffect(() => {
    const index = data.findIndex((task) => taskTiming(task, userId, now) === 'ONGOING');
    if (index < 0) {
      autoScrolledTask.current = null;
      return;
    }
    const task = data[index];
    if (autoScrolledTask.current === task.id) return;
    autoScrolledTask.current = task.id;
    const timer = setTimeout(() => list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 }), 40);
    return () => clearTimeout(timer);
  }, [data, now, userId]);

  const timeLabel = (value: string | Date) => new Intl.DateTimeFormat('en-IN', {
    timeZone, hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));

  return <View style={styles.section}>
    <View style={styles.header}><Text style={styles.title}>{title}</Text>{note ? <Text style={styles.note}>{note}</Text> : null}</View>
    {data.length ? <FlatList
      ref={list}
      data={data}
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      keyExtractor={(task) => task.id}
      getItemLayout={(_, index) => ({ length: CARD_WIDTH + CARD_GAP, offset: (CARD_WIDTH + CARD_GAP) * index, index })}
      onScrollToIndexFailed={(info) => list.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true })}
      contentContainerStyle={styles.list}
      renderItem={({ item: task }) => {
        const timing = taskTiming(task, userId, now);
        const tone = timing === 'COMPLETED' ? colors.green : timing === 'OVERDUE' ? colors.red : timing === 'ONGOING' ? '#C87818' : timing === 'CANCELLED' ? colors.muted : '#92979D';
        const background = timing === 'COMPLETED' ? colors.greenSoft : timing === 'OVERDUE' ? colors.redSoft : timing === 'ONGOING' ? colors.primarySoft : '#F1F2F3';
        const label = timing === 'COMPLETED' ? 'Completed' : timing === 'OVERDUE' ? 'Overdue' : timing === 'ONGOING' ? 'Ongoing' : timing === 'CANCELLED' ? 'Cancelled' : 'Locked';
        const icon = timing === 'COMPLETED' ? '✓' : timing === 'OVERDUE' ? '!' : timing === 'ONGOING' ? '◉' : timing === 'CANCELLED' ? '×' : '🔒';
        const card = <View style={[styles.card, { backgroundColor: background, borderColor: selectedTaskId === task.id ? tone : colors.line }]}>
          <View style={styles.cardTop}><Text style={[styles.icon, { color: tone }]}>{icon}</Text><Text style={[styles.status, { color: tone }]}>{label}</Text></View>
          <Text numberOfLines={2} style={styles.taskTitle}>{task.title}</Text>
          <Text style={styles.time}>{timeLabel(task.scheduledStart)} – {timeLabel(task.scheduledEnd)}</Text>
        </View>;
        return onSelectTask ? <Pressable accessibilityRole="button" accessibilityLabel={`${task.title}, ${label}`} accessibilityState={{ selected: selectedTaskId === task.id }} onPress={() => onSelectTask(task)}>{card}</Pressable> : card;
      }}
    /> : <Text style={styles.empty}>No tasks scheduled for this branch-local date.</Text>}
  </View>;
}

const styles = StyleSheet.create({
  section: { marginBottom: spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.sm },
  title: { fontSize: 16, fontWeight: '900', color: colors.text },
  note: { fontSize: 11, color: colors.muted },
  list: { gap: CARD_GAP, paddingBottom: spacing.xs },
  card: { width: CARD_WIDTH, minHeight: 108, borderRadius: radius.md, borderWidth: 1, padding: spacing.sm },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  icon: { fontSize: 12, fontWeight: '900' },
  status: { fontSize: 10, fontWeight: '900' },
  taskTitle: { color: colors.text, fontWeight: '900', fontSize: 12, marginTop: 7 },
  time: { color: colors.muted, fontSize: 10, marginTop: 7 },
  empty: { color: colors.muted, backgroundColor: colors.surface, borderRadius: radius.sm, padding: spacing.sm },
});
