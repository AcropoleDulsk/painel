export type ControlVisualState = "normal" | "focused" | "pressed" | "disabled";

export function controlVisualState(input: {
  focused: boolean;
  pressed: boolean;
  disabled: boolean;
}): ControlVisualState {
  if (input.disabled) return "disabled";
  if (input.pressed) return "pressed";
  if (input.focused) return "focused";
  return "normal";
}

export function traverse(order: readonly string[], current: string, direction: 1 | -1): string {
  const index = order.indexOf(current);
  if (index < 0 || order.length === 0) return order[0] ?? current;
  return order[Math.max(0, Math.min(order.length - 1, index + direction))];
}
