import type { LiveOverlayMode } from "@/lib/api/live-overlay";

export const OVERLAY_MODE_META: ReadonlyArray<{
  id: LiveOverlayMode;
  label: string;
  short: string;
  hint: string;
}> = [
  { id: "dry-run", label: "Dry-run", short: "Dry", hint: "Plan & preview without clicking" },
  { id: "guide", label: "Guide", short: "Guide", hint: "Point & explain without acting" },
  { id: "drive", label: "Drive", short: "Drive", hint: "Execute approved actions on desktop" },
];
