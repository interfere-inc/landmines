export function jsxPlugins(filename: string) {
  return /\.[cm]?ts$/u.test(filename) ? [] : (["jsx"] as const);
}
