import type { ComputerUseArgs } from "./computer-use-actions";

export interface NativeRunStep {
  tool: string;
  args: Record<string, unknown>;
}

function splitHotkey(keys: string): string[] {
  return keys
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function buildDriverElementTarget(input: {
  element?: number;
  elementToken?: string;
  snapshotId?: string;
  prefersElementToken: boolean;
}): Record<string, unknown> {
  const explicitToken = input.elementToken?.trim();
  if (explicitToken) {
    if (input.prefersElementToken) {
      return { element_token: explicitToken };
    }
    const suffix = explicitToken.split(":").pop();
    const parsedIndex = suffix !== undefined ? Number(suffix) : Number.NaN;
    if (Number.isInteger(parsedIndex) && parsedIndex >= 0) {
      return { element_index: parsedIndex };
    }
    return { element_token: explicitToken };
  }
  if (typeof input.element === "number" && Number.isFinite(input.element)) {
    if (input.prefersElementToken && input.snapshotId) {
      return { element_token: `${input.snapshotId}:${input.element}` };
    }
    return { element_index: input.element };
  }
  return {};
}

export function buildNativeRunSteps(
  subActions: readonly ComputerUseArgs[],
  options: {
    defaultApp?: string;
    snapshotId?: string;
    prefersElementToken: boolean;
  }
): NativeRunStep[] | null {
  if (subActions.length === 0 || subActions.length > 64) return null;
  const normalizedDefaultApp = options.defaultApp?.trim().toLowerCase();
  const steps: NativeRunStep[] = [];

  for (const sub of subActions) {
    const subApp = sub.app?.trim().toLowerCase();
    if (subApp && normalizedDefaultApp && subApp !== normalizedDefaultApp) {
      return null;
    }
    if (subApp && !normalizedDefaultApp) {
      return null;
    }

    const elementArgs = buildDriverElementTarget({
      element: sub.element,
      elementToken: sub.elementToken,
      snapshotId: options.snapshotId,
      prefersElementToken: options.prefersElementToken,
    });

    switch (sub.action) {
      case "move": {
        if (!Array.isArray(sub.coordinate) || sub.coordinate.length !== 2) return null;
        steps.push({
          tool: "move_cursor",
          args: { x: sub.coordinate[0], y: sub.coordinate[1] },
        });
        break;
      }
      case "click":
      case "double_click":
      case "right_click":
      case "middle_click": {
        const stepArgs: Record<string, unknown> = { ...elementArgs };
        if (Array.isArray(sub.coordinate) && sub.coordinate.length === 2) {
          stepArgs.x = sub.coordinate[0];
          stepArgs.y = sub.coordinate[1];
        }
        if (sub.action === "middle_click") {
          stepArgs.button = "middle";
          steps.push({ tool: "click", args: stepArgs });
        } else {
          steps.push({ tool: sub.action, args: stepArgs });
        }
        break;
      }
      case "scroll": {
        const stepArgs: Record<string, unknown> = { ...elementArgs };
        if (sub.direction !== undefined) stepArgs.direction = sub.direction;
        if (sub.amount !== undefined) stepArgs.amount = sub.amount;
        steps.push({ tool: "scroll", args: stepArgs });
        break;
      }
      case "drag": {
        if (!Array.isArray(sub.fromCoordinate) || !Array.isArray(sub.toCoordinate)) return null;
        steps.push({
          tool: "drag",
          args: {
            from_x: sub.fromCoordinate[0],
            from_y: sub.fromCoordinate[1],
            to_x: sub.toCoordinate[0],
            to_y: sub.toCoordinate[1],
          },
        });
        break;
      }
      case "type": {
        if (typeof sub.text !== "string") return null;
        steps.push({
          tool: "type_text",
          args: { ...elementArgs, text: sub.text },
        });
        break;
      }
      case "key": {
        const keys = sub.keys || "";
        const parts = splitHotkey(keys);
        if (parts.length > 1) {
          steps.push({ tool: "hotkey", args: { ...elementArgs, keys: parts } });
        } else {
          steps.push({ tool: "press_key", args: { ...elementArgs, key: parts[0] || keys } });
        }
        break;
      }
      case "set_value": {
        if (typeof sub.value !== "string") return null;
        steps.push({
          tool: "set_value",
          args: { ...elementArgs, value: sub.value },
        });
        break;
      }
      default:
        return null;
    }
  }

  return steps;
}
