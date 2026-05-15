# reanimated_memory_leak

Minimal reproduction of a `WorkletRuntime` lifecycle leak in
`react-native-reanimated` 4 / `react-native-worklets` 0.8.

## What this repro proves

Each Canvas mount allocates 40 fresh worklet runtimes (one per
`useDerivedValue` and `useAnimatedReaction` inside the Canvas). On
unmount, the runtimes are not released. Across mount cycles,
persistent `facebook::hermes::HermesRuntimeImpl`,
`worklets::SerializableJ*`, and `hermes::BacktrackingBumpPtrAllocator`
allocations grow linearly and monotonically.

## What this repro does NOT prove

This repro does not reproduce the continuous-growth memory chart from
the production app that motivated the issue. Reanimated's worklet
cache absorbs subsequent invocations when worklet source is identical,
so per-cycle growth is small (~1 MiB/cycle after the first burst).
The production pattern — worklets that close over per-frame-varying
Skia JSI handles, defeating the cache — cannot be cleanly modelled
in isolation. See the linked issue for the production-side A/B
isolation (JPG-vs-tile drawing) that triggers the continuous pattern.

## Versions

- react-native 0.85.3
- react-native-reanimated 4.3.1
- react-native-worklets 0.8.3
- @shopify/react-native-skia 2.6.2
- iOS, Hermes, new architecture

## Run

```
npm install
cd ios && pod install && cd ..
npm run ios
```

## Verify the leak

1. Xcode → Product → Profile → Allocations.
2. Start recording. Mark generation A (Cmd+Shift+M, or the
   camera-flag icon in the toolbar).
3. Tap **"Run 50 mount cycles"** in the app. Wait ~30 s for completion.
4. Mark generation B. Stop recording.
5. In the Allocations Statistics view, sort by **# Persistent**.

Expected: `facebook::hermes::HermesRuntimeImpl`,
`worklets::SerializableJ*`, and the `< non-object >` category each
show ~1,000+ persistent allocations attributable to generation B.
None drop during the unmount phase of each cycle.

In the Call Trees view:

```
hoost_make_fcontext
  → boost::context::detail::fiber_entry
    → hermes::StackExecutor
      → hermes::vm::Runtime construction
        → hermes::hbc::createBCProviderFromSrc
          → hermes::Context::Context
            → hermes::BacktrackingBumpPtrAllocator   ← ~250 KB per slab
```

Each slab is fresh Hermes runtime + compiler state. The 50-cycle
test yields ~1,100 persistent slabs (~275 MiB of Hermes runtime
allocations alone).
