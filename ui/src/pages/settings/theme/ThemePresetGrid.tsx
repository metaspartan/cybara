import { Check, Monitor } from "lucide-react";
import { cn } from "@/lib/settingsFormat";
import type { ThemeMode, ThemeModeOption } from "@/stores/uiStore";

interface ThemePresetGridProps {
  mode: ThemeMode;
  options: ThemeModeOption[];
  disabled: boolean;
  onSelect: (mode: ThemeMode) => void;
}

interface PreviewPalette {
  background: string;
  panel: string;
  raised: string;
  text: string;
}

const presetPreviewPalettes: Partial<Record<ThemeMode, PreviewPalette>> = {
  dark: {
    background: "#090b10",
    panel: "#13171d",
    raised: "#202731",
    text: "#edf2f7",
  },
  midnight: {
    background: "#0c0818",
    panel: "#15102a",
    raised: "#1e1740",
    text: "#ece8f4",
  },
  "icy-dark": {
    background: "#04101f",
    panel: "#081a2e",
    raised: "#0e2742",
    text: "#e2eaf2",
  },
  "ash-grey": {
    background: "#121316",
    panel: "#191b1e",
    raised: "#24272c",
    text: "#e5e5e7",
  },
  forest: {
    background: "#060f0a",
    panel: "#0e1a12",
    raised: "#14271b",
    text: "#e2ece5",
  },
  catppuccin: {
    background: "#11111b",
    panel: "#1e1e2e",
    raised: "#313244",
    text: "#cdd6f4",
  },
  matrix: {
    background: "#020804",
    panel: "#06120a",
    raised: "#0b1f10",
    text: "#d7ffe0",
  },
  slate: {
    background: "#0a0e1a",
    panel: "#0f1729",
    raised: "#1a2540",
    text: "#e6ebf2",
  },
  "sand-dune": {
    background: "#131009",
    panel: "#1b1610",
    raised: "#241d13",
    text: "#eee5d7",
  },
  graphite: {
    background: "#171717",
    panel: "#1e1e1e",
    raised: "#2b2b2b",
    text: "#f2f2f2",
  },
  oled: {
    background: "#000000",
    panel: "#080808",
    raised: "#121212",
    text: "#f7f7f7",
  },
  "deep-ocean": {
    background: "#061012",
    panel: "#0b1a1d",
    raised: "#10272b",
    text: "#e7f5f4",
  },
  burgundy: {
    background: "#160b0e",
    panel: "#211116",
    raised: "#311820",
    text: "#f8e9ed",
  },
  nord: {
    background: "#1b2029",
    panel: "#242a35",
    raised: "#2e3645",
    text: "#eceff4",
  },
  synthwave: {
    background: "#0e0919",
    panel: "#171029",
    raised: "#23183d",
    text: "#f5e9ff",
  },
  espresso: {
    background: "#120e0c",
    panel: "#1b1512",
    raised: "#271e19",
    text: "#f5ece4",
  },
  icy: {
    background: "#eaf4fb",
    panel: "#f8fcff",
    raised: "#d6eaf8",
    text: "#18344a",
  },
  paper: {
    background: "#f7f3ec",
    panel: "#fffefa",
    raised: "#efe8db",
    text: "#302b24",
  },
  mint: {
    background: "#edf7f2",
    panel: "#f8fdfb",
    raised: "#dceee4",
    text: "#22372c",
  },
  lavender: {
    background: "#f3f0fa",
    panel: "#fcfaff",
    raised: "#e6def2",
    text: "#302a39",
  },
  cake: {
    background: "#faf3ef",
    panel: "#fffdfb",
    raised: "#f4e6e1",
    text: "#332a2f",
  },
  sunrise: {
    background: "#fbf6f0",
    panel: "#fffdf9",
    raised: "#f3e8db",
    text: "#2c241d",
  },
};

function previewPalette(option: ThemeModeOption): PreviewPalette {
  const presetPalette = presetPreviewPalettes[option.value];
  if (presetPalette) return presetPalette;
  if (option.base === "light") {
    return {
      background: "#eef1f5",
      panel: "#ffffff",
      raised: "#e2e7ed",
      text: "#27313d",
    };
  }
  if (option.base === "system") {
    return {
      background: "#9ca3af",
      panel: "#f8fafc",
      raised: "#343944",
      text: "#1f2937",
    };
  }
  return {
    background: "#090b10",
    panel: "#13171d",
    raised: "#202731",
    text: "#edf2f7",
  };
}

function ThemePreview({ option, selected }: { option: ThemeModeOption; selected: boolean }) {
  const palette = previewPalette(option);
  const system = option.base === "system";
  return (
    <div
      className="relative h-20 overflow-hidden rounded-md border border-[var(--surface-border)]"
      style={{ background: palette.background }}
    >
      {system && (
        <div className="absolute inset-y-0 right-0 w-1/2" style={{ background: "#252933" }} />
      )}
      <div
        className="absolute inset-x-2 bottom-2 top-3 rounded-[5px]"
        style={{ background: palette.panel }}
      >
        <div
          className="absolute left-2 top-2 h-1.5 w-9 rounded-full"
          style={{ background: option.swatch }}
        />
        <div
          className="absolute left-2 top-5 h-1 w-12 rounded-full opacity-40"
          style={{ background: palette.text }}
        />
        <div
          className="absolute bottom-2 left-2 right-2 h-6 rounded-[4px]"
          style={{ background: palette.raised }}
        >
          <div
            className="absolute left-2 top-2 h-1 w-7 rounded-full opacity-45"
            style={{ background: palette.text }}
          />
          <div
            className="absolute right-2 top-1.5 h-3 w-3 rounded-full opacity-80"
            style={{ background: option.swatch }}
          />
        </div>
      </div>
      {selected ? (
        <span
          className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[rgb(var(--accent-primary))] text-white shadow-sm"
          aria-hidden
        >
          <Check className="h-2.5 w-2.5 stroke-[3]" />
        </span>
      ) : null}
    </div>
  );
}

export function ThemePresetGrid({ mode, options, disabled, onSelect }: ThemePresetGridProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Theme presets"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
    >
      {options.map((option) => {
        const selected = mode === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onSelect(option.value)}
            className={cn(
              "min-w-0 rounded-lg border p-2 text-left transition-[border-color,background-color,box-shadow]",
              selected
                ? "border-[rgb(var(--accent-primary))] bg-[rgba(var(--accent-primary),0.09)] shadow-[0_0_0_1px_rgba(var(--accent-primary),0.2)]"
                : "border-[var(--surface-border)] bg-[var(--surface-panel)] hover:border-[rgba(var(--accent-primary),0.35)] hover:bg-[var(--surface-hover)]",
              disabled && "cursor-not-allowed opacity-60"
            )}
          >
            <ThemePreview option={option} selected={selected} />
            <span className="mt-2 flex min-w-0 items-center justify-between gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
              <span className="flex min-w-0 items-center gap-1.5">
                {option.value === "system" && <Monitor className="h-3.5 w-3.5 shrink-0" />}
                <span className="truncate">{option.label}</span>
              </span>
              <span
                className="h-2 w-2 shrink-0 rounded-full opacity-85"
                style={{ backgroundColor: option.swatch }}
                aria-hidden
              />
            </span>
          </button>
        );
      })}
    </div>
  );
}
