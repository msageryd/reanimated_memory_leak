/**
 * Reanimated 4 / worklets WorkletRuntime leak — minimal repro.
 *
 * Each Canvas mount creates fresh useDerivedValue + useAnimatedReaction
 * worklet runtimes via `hermes::hbc::createBCProviderFromSrc`. The
 * runtimes are never released — not on Canvas unmount, not on parent
 * component unmount, not by any JS-side API. Across mount cycles,
 * `BacktrackingBumpPtrAllocator` and `HermesRuntimeImpl` persistent
 * counts grow linearly and monotonically.
 *
 * The continuous-growth pattern seen in the bug-reporter's production
 * app cannot be reproduced here — Reanimated's worklet cache absorbs
 * subsequent invocations when worklet source is identical. This repro
 * isolates only the underlying framework-level leak (per-mount
 * runtime accumulation that never releases). See the issue body for
 * the production-side A/B isolation that triggers the continuous
 * pattern.
 *
 * Verify in Instruments:
 *   1. Xcode → Product → Profile → Allocations.
 *   2. Mark generation A.
 *   3. Tap "Run 50 mount cycles", wait ~30 s.
 *   4. Mark generation B. Stop recording.
 *   5. Sort Statistics by # Persistent. `facebook::hermes::HermesRu...`
 *      and `worklets::SerializableJ...` should show ~22 instances per
 *      cycle (1,100+ for 50 cycles), none released.
 */

import React, {useCallback, useRef, useState} from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {Canvas, Circle, Group} from '@shopify/react-native-skia';
import {
  Easing,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

const WORKLET_FANOUT = 20;
const CYCLE_COUNT = 50;
const CYCLE_MOUNT_MS = 100;
const CYCLE_DRIVE_MS = 300;
const CYCLE_UNMOUNT_MS = 100;

function WorkletBatch({
  t,
  index,
}: {
  t: SharedValue<number>;
  index: number;
}) {
  const phase = (index / WORKLET_FANOUT) * Math.PI * 2;

  const opacity = useDerivedValue(() =>
    0.3 + 0.5 * Math.abs(Math.sin(t.value + phase)),
  );

  useAnimatedReaction(
    () => t.value,
    () => {
      // No-op; the worklet's existence is what creates the runtime.
    },
  );

  const cx = 50 + 35 * Math.cos(phase);
  const cy = 50 + 35 * Math.sin(phase);

  return (
    <Group opacity={opacity}>
      <Circle cx={cx} cy={cy} r={6} color="#3b82f6" />
    </Group>
  );
}

function LeakComponent({t}: {t: SharedValue<number>}) {
  const items: number[] = [];
  for (let i = 0; i < WORKLET_FANOUT; i++) {
    items.push(i);
  }
  return (
    <Canvas style={styles.canvas}>
      {items.map(i => (
        <WorkletBatch key={i} t={t} index={i} />
      ))}
    </Canvas>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <AppContent />
    </SafeAreaProvider>
  );
}

function AppContent() {
  const insets = useSafeAreaInsets();
  const t = useSharedValue(0);
  const [mounted, setMounted] = useState(true);
  const [running, setRunning] = useState(false);
  const [cycleCount, setCycleCount] = useState(0);
  const cancelRef = useRef(false);

  const runCycles = useCallback(async () => {
    setRunning(true);
    cancelRef.current = false;
    let completed = 0;
    for (let i = 0; i < CYCLE_COUNT; i++) {
      if (cancelRef.current) break;
      setMounted(true);
      await new Promise(r => setTimeout(r, CYCLE_MOUNT_MS));
      if (cancelRef.current) break;

      t.value = withTiming(Math.random() * Math.PI * 2, {
        duration: CYCLE_DRIVE_MS,
        easing: Easing.linear,
      });
      await new Promise(r => setTimeout(r, CYCLE_DRIVE_MS));
      if (cancelRef.current) break;

      setMounted(false);
      await new Promise(r => setTimeout(r, CYCLE_UNMOUNT_MS));

      completed += 1;
      setCycleCount(completed);
    }
    setRunning(false);
  }, [t]);

  const stop = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const reset = useCallback(() => {
    setCycleCount(0);
  }, []);

  const toggleMount = useCallback(() => {
    setMounted(m => !m);
  }, []);

  return (
    <View style={[styles.container, {paddingTop: insets.top + 12}]}>
      <Text style={styles.title}>Reanimated worklet runtime leak</Text>
      <Text style={styles.subtitle}>
        Each Canvas mount allocates {WORKLET_FANOUT * 2} fresh worklet
        runtimes (useDerivedValue × {WORKLET_FANOUT} + useAnimatedReaction
        × {WORKLET_FANOUT}). Unmount does not release them.
      </Text>

      <View style={styles.canvasSlot}>
        {mounted ? (
          <LeakComponent t={t} />
        ) : (
          <View style={styles.canvasPlaceholder}>
            <Text style={styles.placeholderText}>(Canvas unmounted)</Text>
          </View>
        )}
      </View>

      <Text style={styles.stat}>
        Cycles: {cycleCount} / {CYCLE_COUNT} — Canvas:{' '}
        {mounted ? 'mounted' : 'unmounted'}
      </Text>

      <View style={styles.buttonRow}>
        <Button
          label={`Run ${CYCLE_COUNT} mount cycles`}
          onPress={runCycles}
          disabled={running}
        />
        <Button label="Stop" onPress={stop} disabled={!running} variant="warn" />
      </View>

      <View style={styles.buttonRow}>
        <Button
          label={mounted ? 'Unmount' : 'Mount'}
          onPress={toggleMount}
          disabled={running}
        />
        <Button label="Reset count" onPress={reset} disabled={running} />
      </View>

      <View style={styles.instructions}>
        <Text style={styles.instructionsTitle}>How to verify the leak</Text>
        <Text style={styles.instructionsBody}>
          1. Xcode → Product → Profile → Allocations.{'\n'}
          2. Start recording, mark generation A.{'\n'}
          3. Tap "Run 50 mount cycles", wait ~30 s.{'\n'}
          4. Mark generation B. Stop recording.{'\n'}
          5. Sort Statistics by # Persistent. Look for{'\n'}
          {'   '}`facebook::hermes::HermesRu...` and{'\n'}
          {'   '}`worklets::SerializableJ...` — they grow{'\n'}
          {'   '}linearly with cycle count and never drop.{'\n\n'}
          6. In Call Trees, drill: hoost_make_fcontext →{'\n'}
          {'   '}hermes::vm::Runtime → createBCProviderFromSrc →{'\n'}
          {'   '}BacktrackingBumpPtrAllocator. Each persistent{'\n'}
          {'   '}slab is ~250 KB of Hermes runtime state.
        </Text>
      </View>
    </View>
  );
}

function Button({
  label,
  onPress,
  disabled,
  variant,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: 'warn';
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({pressed}) => [
        styles.button,
        variant === 'warn' && styles.buttonWarn,
        disabled && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
      ]}>
      <Text style={[styles.buttonText, disabled && styles.buttonTextDisabled]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 20,
    backgroundColor: '#f4f4f5',
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#111',
  },
  subtitle: {
    fontSize: 13,
    color: '#555',
    marginTop: 4,
    marginBottom: 16,
  },
  canvasSlot: {
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  canvas: {
    width: 100,
    height: 100,
  },
  canvasPlaceholder: {
    width: 100,
    height: 100,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#bbb',
    borderStyle: 'dashed',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderText: {
    color: '#999',
    fontSize: 11,
  },
  stat: {
    fontSize: 15,
    color: '#111',
    textAlign: 'center',
    marginBottom: 12,
    fontVariant: ['tabular-nums'],
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  button: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    backgroundColor: '#2563eb',
    borderRadius: 8,
    alignItems: 'center',
  },
  buttonWarn: {
    backgroundColor: '#dc2626',
  },
  buttonDisabled: {
    backgroundColor: '#cbd5e1',
  },
  buttonPressed: {
    opacity: 0.75,
  },
  buttonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 14,
  },
  buttonTextDisabled: {
    color: '#64748b',
  },
  instructions: {
    marginTop: 16,
    padding: 12,
    backgroundColor: '#fffbeb',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#f59e0b',
  },
  instructionsTitle: {
    fontWeight: '700',
    fontSize: 13,
    color: '#92400e',
    marginBottom: 6,
  },
  instructionsBody: {
    fontSize: 12,
    color: '#78350f',
    lineHeight: 18,
  },
});

export default App;
