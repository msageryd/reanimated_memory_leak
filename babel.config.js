module.exports = {
  presets: ['module:@react-native/babel-preset'],
  // Reanimated 4 + worklets 0.8.x: the worklets babel plugin moved
  // from `react-native-reanimated/plugin` (v3) to here. Must be LAST.
  plugins: ['react-native-worklets/plugin'],
};
