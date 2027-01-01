import {
  type ChatAppearanceSettings,
  getChatCodeFontSizePixels,
  getChatFontSizePixels,
  getChatLineHeight,
} from "cybara-shared/chat-appearance";
import { presentProviderProtocolText } from "cybara-shared/provider-protocol";
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  FileText,
  Folder,
  Globe2,
  ListChecks,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  SquareTerminal,
  User,
  X,
} from "lucide-react-native";
import { memo, useEffect, useState } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  type StyleProp,
  Text,
  type TextStyle,
  TextInput,
  View,
} from "react-native";
import { MobileLiveStatusText, MobileThinkingOrb } from "../components/MobileThinkingOrb";
import { useTheme } from "../theme/ThemeContext";
import type { SessionDetailSummary, SessionMessageSummary, SessionPlanSnapshot } from "../lib/api";
import {
  buildMobileWorkTimeline,
  extractMobileMarkdownImages,
  formatClarifyAnswer,
  groupMobileActivities,
  hasUnicodeTextFallback,
  mobileCodeLineCount,
  mobileClarifyQuestion,
  mobileGoalIterationNumber,
  type MarkdownInline,
  type MobileActivityGroupKind,
  type MobileClarifyQuestion,
  type MobileWorkActivity,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  splitMessageContent,
} from "../lib/chat-format";
import { Clipboard } from "../lib/expoNativeModules";
import { haptics } from "../lib/haptics";
import { openAllowedExternalUrl } from "../lib/externalUrl";
import { colors } from "../theme/liquidGlass";
import { relativeTimestamp } from "./dashboardHelpers";
import { mobileLiveStatusIndicatorState } from "./dashboardLiveChat";
import { mobileMessageAuthorLabel } from "./dashboardMessageAuthors";
import { styles } from "./dashboardStyles";

const MOBILE_GROUP_ICONS: Record<MobileActivityGroupKind, typeof FileText> = {
  read: FileText,
  search: Search,
  list: Folder,
  edit: Pencil,
  fetch: Globe2,
  command: SquareTerminal,
};

interface MobileFileChangeItem {
  path: string;
  fileName: string;
  parentPath: string | null;
  added: number;
  removed: number;
}

function mobileFilePathDisplay(path: string): {
  fileName: string;
  parentPath: string | null;
} {
  const normalized = path.trim().replace(/\\/g, "/").replace(/\/+/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  const fileName = segments.pop() || normalized || "file";
  if (segments.length === 0) return { fileName, parentPath: null };
  const parentTail = segments.slice(-2).join("/");
  return {
    fileName,
    parentPath: segments.length > 2 ? `.../${parentTail}` : parentTail,
  };
}

function mobileFilePathKey(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
}

function mobileActivityFileChange(text: string, phase: string): MobileFileChangeItem | null {
  if ((phase || "result").toLowerCase() !== "result") return null;
  const match = text.trim().match(/^Edited\s+(.+?)\s+\+(\d+)\s+-(\d+)$/i);
  if (!match) return null;
  const path = match[1]?.trim() || "";
  if (!path || path.toLowerCase() === "file") return null;
  const added = Number.parseInt(match[2] || "0", 10);
  const removed = Number.parseInt(match[3] || "0", 10);
  if (!Number.isFinite(added) || !Number.isFinite(removed)) return null;
  const display = mobileFilePathDisplay(path);
  return {
    path,
    fileName: display.fileName,
    parentPath: display.parentPath,
    added: Math.max(0, added),
    removed: Math.max(0, removed),
  };
}

function collectMobileFileChanges(message: SessionDetailSummary["messages"][number]): {
  files: MobileFileChangeItem[];
  totalAdded: number;
  totalRemoved: number;
} | null {
  const byPath = new Map<string, MobileFileChangeItem>();
  for (const activity of message.processActivities || []) {
    const parsed = mobileActivityFileChange(activity.text || "", activity.phase || "result");
    if (!parsed) continue;
    const key = mobileFilePathKey(parsed.path);
    const existing = byPath.get(key);
    if (existing) {
      existing.added += parsed.added;
      existing.removed += parsed.removed;
    } else {
      byPath.set(key, parsed);
    }
  }
  for (const toolCall of message.toolCalls || []) {
    if (!toolCall.filePath) continue;
    const toolPathKey = mobileFilePathKey(toolCall.filePath);
    const matchingKey = Array.from(byPath.keys()).find(
      (key) =>
        key === toolPathKey || toolPathKey.endsWith(`/${key}`) || key.endsWith(`/${toolPathKey}`)
    );
    const display = mobileFilePathDisplay(toolCall.filePath);
    if (matchingKey) {
      const existing = byPath.get(matchingKey);
      if (existing && toolCall.filePath.length >= existing.path.length) {
        byPath.delete(matchingKey);
        byPath.set(toolPathKey, {
          ...existing,
          path: toolCall.filePath,
          fileName: display.fileName,
          parentPath: display.parentPath,
        });
      }
    } else {
      byPath.set(toolPathKey, {
        path: toolCall.filePath,
        fileName: display.fileName,
        parentPath: display.parentPath,
        added: 0,
        removed: 0,
      });
    }
  }
  const files = Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
  if (files.length === 0) return null;
  return {
    files,
    totalAdded: files.reduce((sum, file) => sum + file.added, 0),
    totalRemoved: files.reduce((sum, file) => sum + file.removed, 0),
  };
}

function InlineMarkdown({
  appearance,
  selectable = false,
  tokens,
}: {
  appearance: ChatAppearanceSettings;
  selectable?: boolean;
  tokens: MarkdownInline[];
}) {
  return (
    <>
      {tokens.map((token, index) => {
        switch (token.type) {
          case "bold":
            return (
              <Text key={index} selectable={selectable} style={styles.mdBold}>
                {token.text}
              </Text>
            );
          case "italic":
            return (
              <Text key={index} selectable={selectable} style={styles.mdItalic}>
                {token.text}
              </Text>
            );
          case "strike":
            return (
              <Text key={index} selectable={selectable} style={styles.mdStrike}>
                {token.text}
              </Text>
            );
          case "code":
            return (
              <Text
                key={index}
                selectable={selectable}
                style={[
                  styles.mdInlineCode,
                  {
                    fontSize: getChatCodeFontSizePixels(appearance.codeFontSize),
                  },
                ]}
              >
                {token.text}
              </Text>
            );
          case "link":
            return (
              <Text
                key={index}
                selectable={selectable}
                style={[
                  styles.mdLink,
                  {
                    textDecorationLine: appearance.underlineLinks ? "underline" : "none",
                  },
                ]}
                onPress={() => {
                  void openAllowedExternalUrl(token.href).catch(() => {});
                }}
              >
                {token.text}
              </Text>
            );
          default:
            return (
              <Text key={index} selectable={selectable}>
                {token.text}
              </Text>
            );
        }
      })}
    </>
  );
}

const MarkdownText = memo(function MarkdownText({
  appearance,
  content,
}: {
  appearance: ChatAppearanceSettings;
  content: string;
}) {
  const blocks = parseMarkdownBlocks(content);
  const fontSize = getChatFontSizePixels(appearance.fontSize);
  const lineHeight = Math.round(fontSize * getChatLineHeight(appearance.lineSpacing));
  const bodyStyle: TextStyle = { fontSize, lineHeight };
  return (
    <View style={styles.mdBlocks}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case "heading":
            return (
              <Text
                key={index}
                selectable
                style={[
                  block.level === 1 ? styles.mdH1 : block.level === 2 ? styles.mdH2 : styles.mdH3,
                  {
                    fontSize: fontSize + (block.level === 1 ? 8 : block.level === 2 ? 5 : 2),
                  },
                ]}
              >
                <InlineMarkdown appearance={appearance} tokens={block.inline} />
              </Text>
            );
          case "listItem":
            return (
              <View key={index} style={styles.mdListRow}>
                {block.checked === undefined ? (
                  <Text selectable style={[styles.mdListMarker, bodyStyle]}>
                    {block.marker}
                  </Text>
                ) : (
                  <View
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: block.checked }}
                    style={[styles.mdTaskCheckbox, block.checked && styles.mdTaskCheckboxChecked]}
                  >
                    {block.checked ? (
                      <Check color={colors.background} size={11} strokeWidth={3} />
                    ) : null}
                  </View>
                )}
                <Text selectable style={[styles.mdListText, bodyStyle]}>
                  <InlineMarkdown appearance={appearance} tokens={block.inline} />
                </Text>
              </View>
            );
          case "quote":
            return (
              <View key={index} style={styles.mdQuote}>
                <Text selectable style={[styles.mdQuoteText, bodyStyle]}>
                  <InlineMarkdown appearance={appearance} tokens={block.inline} />
                </Text>
              </View>
            );
          case "rule":
            return <View key={index} style={styles.mdRule} />;
          case "table":
            return (
              <ScrollView key={index} horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.mdTable}>
                  <View style={styles.mdTableHeaderRow}>
                    {block.header.map((cell, cellIndex) => (
                      <View key={cellIndex} style={styles.mdTableCell}>
                        <Text selectable style={styles.mdTableHeaderText}>
                          <InlineMarkdown appearance={appearance} tokens={cell} />
                        </Text>
                      </View>
                    ))}
                  </View>
                  {block.rows.map((row, rowIndex) => (
                    <View key={rowIndex} style={styles.mdTableRow}>
                      {row.map((cell, cellIndex) => (
                        <View key={cellIndex} style={styles.mdTableCell}>
                          <Text selectable style={styles.mdTableCellText}>
                            <InlineMarkdown appearance={appearance} tokens={cell} />
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            );
          default:
            return (
              <Text key={index} selectable style={[styles.mdParagraph, bodyStyle]}>
                <InlineMarkdown appearance={appearance} tokens={block.inline} />
              </Text>
            );
        }
      })}
    </View>
  );
});

function MessageActionsRow({
  alignEnd,
  content,
  onAddToChat,
  timestampLabel,
  onRevert,
}: {
  alignEnd?: boolean;
  content: string;
  onAddToChat?: (content: string) => void;
  timestampLabel?: string | null;
  onRevert?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <View style={[styles.messageActionsRow, alignEnd && styles.messageActionsRowEnd]}>
      {timestampLabel ? <Text style={styles.messageTime}>{timestampLabel}</Text> : null}
      <Pressable
        accessibilityLabel="Copy message"
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => {
          void Clipboard.setStringAsync(content)
            .then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => {});
        }}
        style={styles.messageActionButton}
      >
        {copied ? (
          <Check color={colors.green} size={13} strokeWidth={2.2} />
        ) : (
          <Copy color={colors.textDim} size={13} strokeWidth={2.2} />
        )}
      </Pressable>
      {onAddToChat && content.trim() ? (
        <Pressable
          accessibilityLabel="Add message to chat"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onAddToChat(content)}
          style={styles.messageActionButton}
        >
          <ListChecks color={colors.textDim} size={13} strokeWidth={2.2} />
        </Pressable>
      ) : null}
      {onRevert ? (
        <Pressable
          accessibilityLabel="Revert to before this message"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onRevert}
          style={styles.messageActionButton}
        >
          <RotateCcw color={colors.textDim} size={13} strokeWidth={2.2} />
        </Pressable>
      ) : null}
    </View>
  );
}

function resolveUserImageUri(
  image: NonNullable<SessionMessageSummary["images"]>[number]
): string | null {
  if (image.url && image.url.trim()) return image.url.trim();
  if (image.data && image.data.trim()) {
    return `data:${image.mimeType || "image/png"};base64,${image.data.trim()}`;
  }
  return null;
}

function ChatImage({ uri }: { uri: string }) {
  const [aspectRatio, setAspectRatio] = useState(4 / 3);
  const [previewVisible, setPreviewVisible] = useState(false);
  useEffect(() => {
    let active = true;
    Image.getSize(
      uri,
      (width, height) => {
        if (active && width > 0 && height > 0) setAspectRatio(width / height);
      },
      () => {}
    );
    return () => {
      active = false;
    };
  }, [uri]);
  return (
    <>
      <Pressable
        accessibilityLabel="Preview image"
        accessibilityRole="imagebutton"
        onPress={() => setPreviewVisible(true)}
        style={styles.chatImageWrapper}
      >
        <Image resizeMode="cover" source={{ uri }} style={[styles.chatImage, { aspectRatio }]} />
      </Pressable>
      <Modal
        animationType="fade"
        onRequestClose={() => setPreviewVisible(false)}
        statusBarTranslucent
        transparent
        visible={previewVisible}
      >
        <View style={styles.chatImagePreviewBackdrop}>
          <Image resizeMode="contain" source={{ uri }} style={styles.chatImagePreview} />
          <Pressable
            accessibilityLabel="Close image preview"
            accessibilityRole="button"
            onPress={() => setPreviewVisible(false)}
            style={styles.chatImagePreviewClose}
          >
            <X color={colors.text} size={22} strokeWidth={2.4} />
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

function ChatImageAttachments({ uris }: { uris: string[] }) {
  if (uris.length === 0) return null;
  return (
    <View style={styles.chatImageList}>
      {uris.map((uri, index) => (
        <ChatImage key={`${uri}-${index}`} uri={uri} />
      ))}
    </View>
  );
}

function mobilePlanProgressLabel(plan: SessionPlanSnapshot): string {
  if (plan.summary.total === 0) return "No tasks";
  return `${plan.summary.completed}/${plan.summary.total} complete`;
}

function mobileCurrentPlanItem(plan: SessionPlanSnapshot): string {
  const active = plan.items.filter((item) => item.status !== "cancelled");
  return (
    active.find((item) => item.status === "in_progress")?.content ||
    active.find((item) => item.status === "pending")?.content ||
    active[active.length - 1]?.content ||
    "No active task"
  );
}

function MobilePlanStatusIcon({
  status,
}: {
  status: SessionPlanSnapshot["items"][number]["status"];
}) {
  if (status === "completed") {
    return <CheckCircle2 color={colors.textMuted} size={13} strokeWidth={2.2} />;
  }
  if (status === "in_progress") {
    return <Loader2 color={colors.textMuted} size={13} strokeWidth={2.2} />;
  }
  if (status === "cancelled") {
    return <Ban color={colors.textMuted} size={13} strokeWidth={2.2} />;
  }
  return <View style={styles.mobilePlanPendingDot} />;
}

function MobileFileChangesCard({
  summary,
}: {
  summary: {
    files: MobileFileChangeItem[];
    totalAdded: number;
    totalRemoved: number;
  };
}) {
  return (
    <View style={styles.mobileFileChangesCard}>
      <View style={styles.mobileFileChangesHeader}>
        <FileText color={colors.textMuted} size={13} strokeWidth={2.2} />
        <Text selectable style={styles.mobileFileChangesTitle}>
          {summary.files.length} files changed
        </Text>
        <Text selectable style={styles.mobileFileChangesAdded}>
          +{summary.totalAdded}
        </Text>
        <Text selectable style={styles.mobileFileChangesRemoved}>
          -{summary.totalRemoved}
        </Text>
      </View>
      {summary.files.slice(0, 4).map((file) => (
        <View key={file.path} style={styles.mobileFileChangeRow}>
          <View style={styles.mobileFileChangeNameColumn}>
            <Text selectable numberOfLines={1} style={styles.mobileFileChangeName}>
              {file.fileName}
            </Text>
            {file.parentPath ? (
              <Text selectable numberOfLines={1} style={styles.mobileFileChangePath}>
                {file.parentPath}
              </Text>
            ) : null}
          </View>
          <View style={styles.mobileFileChangeCounts}>
            <Text selectable style={styles.mobileFileChangesAdded}>
              +{file.added}
            </Text>
            <Text selectable style={styles.mobileFileChangesRemoved}>
              -{file.removed}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}

export function MobilePlanSummaryCard({ plan }: { plan: SessionPlanSnapshot }) {
  const [expanded, setExpanded] = useState(false);
  const progressPercent =
    plan.summary.total > 0 ? Math.round((plan.summary.completed / plan.summary.total) * 100) : 0;
  return (
    <View style={styles.mobilePlanCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? "Collapse session plan" : "Expand session plan"}
        onPress={() => setExpanded((value) => !value)}
        style={styles.mobilePlanHeader}
      >
        <View style={styles.mobilePlanIcon}>
          <ListChecks color={colors.textMuted} size={15} strokeWidth={2.2} />
        </View>
        <View style={styles.mobilePlanHeaderText}>
          <View style={styles.mobilePlanTitleRow}>
            <Text selectable style={styles.mobilePlanTitle}>
              Latest plan update
            </Text>
            <Text selectable style={styles.mobilePlanProgressText}>
              {mobilePlanProgressLabel(plan)}
            </Text>
          </View>
          <Text numberOfLines={1} selectable style={styles.mobilePlanCurrentTask}>
            {mobileCurrentPlanItem(plan)}
          </Text>
        </View>
        {expanded ? (
          <ChevronUp color={colors.textMuted} size={15} strokeWidth={2.2} />
        ) : (
          <ChevronDown color={colors.textMuted} size={15} strokeWidth={2.2} />
        )}
      </Pressable>
      <View style={styles.mobilePlanProgressTrack}>
        <View style={[styles.mobilePlanProgressFill, { width: `${progressPercent}%` }]} />
      </View>
      {expanded ? (
        <View style={styles.mobilePlanItems}>
          {plan.items.map((item, index) => (
            <View key={`${item.status}-${index}-${item.content}`} style={styles.mobilePlanItem}>
              <View style={styles.mobilePlanItemIcon}>
                <MobilePlanStatusIcon status={item.status} />
              </View>
              <Text
                selectable
                style={[
                  styles.mobilePlanItemText,
                  (item.status === "completed" || item.status === "cancelled") &&
                    styles.mobilePlanItemTextDone,
                ]}
              >
                {item.content}
              </Text>
              <Text selectable style={styles.mobilePlanPriority}>
                {item.priority}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function ClarifyQuestionCard({
  accentColor = colors.cyan,
  onAnswered,
  onSend,
  question,
}: {
  accentColor?: string;
  question: MobileClarifyQuestion;
  onSend?: (text: string) => Promise<void>;
  onAnswered?: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [custom, setCustom] = useState("");
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const answer = formatClarifyAnswer(question, selected, custom);
  const canSend = Boolean(answer) && !sending && Boolean(onSend);

  const toggleOption = (label: string) => {
    if (sending) return;
    haptics.select();
    setSubmitError(null);
    setSelected((current) => {
      const next = new Set(question.multiSelect ? current : []);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const submit = () => {
    if (!canSend || !onSend) return;
    setSending(true);
    setSubmitError(null);
    onSend(answer)
      .then(() => {
        setCustom("");
        setSelected(new Set());
        onAnswered?.();
      })
      .catch((error) => {
        haptics.warning();
        setSubmitError(
          error instanceof Error ? error.message : "Could not send answer. Please try again."
        );
      })
      .finally(() => setSending(false));
  };

  return (
    <View
      accessibilityLabel="Agent question"
      style={[
        styles.clarifyCard,
        {
          borderColor: `${accentColor}55`,
          backgroundColor: `${accentColor}12`,
        },
      ]}
    >
      <View style={styles.clarifyHeaderRow}>
        {question.header ? (
          <Text style={[styles.clarifyHeaderText, { color: accentColor }]}>{question.header}</Text>
        ) : (
          <Text style={[styles.clarifyHeaderText, { color: accentColor }]}>Clarification</Text>
        )}
        {question.options.length > 0 ? (
          <Text style={styles.clarifyModeHint}>
            {question.multiSelect ? "Select all that apply" : "Select one"}
          </Text>
        ) : null}
      </View>
      <Text style={styles.clarifyQuestionText}>{question.question}</Text>
      {question.options.length > 0 ? (
        <View style={styles.clarifyOptionsList}>
          {question.options.map((option) => {
            const active = selected.has(option.label);
            return (
              <Pressable
                key={option.label}
                accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                accessibilityState={{ checked: active, selected: active, disabled: sending }}
                android_ripple={{ color: `${accentColor}24`, borderless: false }}
                disabled={sending}
                onPress={() => toggleOption(option.label)}
                style={[
                  styles.clarifyOption,
                  {
                    borderColor: active ? `${accentColor}99` : colors.border,
                    backgroundColor: active ? `${accentColor}20` : colors.wash,
                  },
                ]}
              >
                <View
                  style={[
                    styles.clarifyIndicator,
                    question.multiSelect
                      ? styles.clarifyIndicatorCheckbox
                      : styles.clarifyIndicatorRadio,
                    {
                      borderColor: active ? accentColor : colors.textDim,
                      backgroundColor: active ? accentColor : "transparent",
                    },
                  ]}
                >
                  {active ? <Check color={colors.background} size={11} strokeWidth={3} /> : null}
                </View>
                <View style={styles.clarifyOptionText}>
                  <Text style={styles.clarifyOptionLabel}>{option.label}</Text>
                  {option.description ? (
                    <Text style={styles.clarifyOptionDescription}>{option.description}</Text>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <View style={styles.clarifyInputRow}>
        <TextInput
          value={custom}
          onChangeText={(value) => {
            setCustom(value);
            if (submitError) setSubmitError(null);
          }}
          onSubmitEditing={canSend ? submit : undefined}
          editable={!sending}
          returnKeyType="send"
          placeholder="Or type your own answer…"
          placeholderTextColor={colors.textDim}
          style={styles.clarifyTextInput}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send answer"
          android_ripple={{ color: `${colors.background}33`, borderless: false }}
          disabled={!canSend}
          onPress={submit}
          style={[
            styles.clarifySendButton,
            {
              backgroundColor: accentColor,
              opacity: canSend ? 1 : 0.4,
            },
          ]}
        >
          {sending ? (
            <Loader2 size={14} color={colors.background} />
          ) : (
            <Text style={styles.clarifySendText}>Answer</Text>
          )}
        </Pressable>
      </View>
      {submitError ? <Text style={styles.clarifyErrorText}>{submitError}</Text> : null}
    </View>
  );
}

const ChatMessageRowComponent = function ChatMessageRow({
  accentColor,
  appearance,
  message,
  nowMs,
  onAddToChat,
  onClarifyAnswered,
  onRevert,
  onSendClarifyAnswer,
  mediaUrl,
  showAuthor = false,
  showClarify = false,
}: {
  accentColor: string;
  appearance: ChatAppearanceSettings;
  message: SessionDetailSummary["messages"][number];
  nowMs?: number;
  showAuthor?: boolean;
  showClarify?: boolean;
  onAddToChat?: (content: string) => void;
  onClarifyAnswered?: () => void;
  onRevert?: (message: SessionDetailSummary["messages"][number]) => void;
  onSendClarifyAnswer?: (text: string) => Promise<void>;
  mediaUrl?: (filePath: string) => string;
}) {
  const goalIteration = mobileGoalIterationNumber(message);
  if (goalIteration !== null) {
    return (
      <View
        accessibilityLabel={`Goal iteration ${goalIteration}`}
        accessible
        style={styles.goalIterationRow}
      >
        <View style={styles.goalIterationLine} />
        <Text style={styles.goalIterationText}>Goal iteration {goalIteration}</Text>
        <View style={styles.goalIterationLine} />
      </View>
    );
  }
  const presentedContent =
    message.role === "user"
      ? message.content || ""
      : presentProviderProtocolText(message.content || "").content;
  const markdown = extractMobileMarkdownImages(presentedContent);
  const markdownImageUris = markdown.images.flatMap((image) => {
    const uri = image.filePath && mediaUrl ? mediaUrl(image.filePath) : image.source;
    return uri ? [uri] : [];
  });
  const toolImageUris = mediaUrl
    ? (message.toolCalls || [])
        .filter((toolCall) => Boolean(toolCall.filePath))
        .map((toolCall) => mediaUrl(toolCall.filePath as string))
    : [];
  const userImageUris = (message.images || [])
    .map(resolveUserImageUri)
    .filter((uri): uri is string => uri !== null);
  const assistantImageUris = Array.from(new Set([...markdownImageUris, ...toolImageUris]));
  const combinedUserImageUris = Array.from(new Set([...userImageUris, ...markdownImageUris]));
  const isUser = message.role === "user";
  if (!isUser) {
    const hasWorkTimeline = Boolean(
      message.thinking ||
        message.processActivities?.length ||
        message.toolCalls?.length ||
        message.agentTransfers?.length
    );
    const isLiveMessage =
      typeof message.id === "string" && message.id.startsWith("live-assistant-");
    const fileChanges = collectMobileFileChanges(message);
    if (isLiveMessage) {
      return (
        <View style={styles.agentMessageRow}>
          <WorkTimeline appearance={appearance} message={message} nowMs={nowMs} live />
          {fileChanges ? <MobileFileChangesCard summary={fileChanges} /> : null}
          <ChatImageAttachments uris={assistantImageUris} />
        </View>
      );
    }
    const content = markdown.content;
    const hasContent = content.trim().length > 0;
    const clarifyQuestion = showClarify ? mobileClarifyQuestion(message) : null;
    return (
      <View style={styles.agentMessageRow}>
        {showAuthor ? <MessageAuthorLabel message={message} /> : null}
        {hasWorkTimeline ? (
          <WorkTimeline appearance={appearance} message={message} nowMs={nowMs} />
        ) : null}
        <MobileAgentTransferTimeline transfers={message.agentTransfers} />
        <ChatImageAttachments uris={assistantImageUris} />
        {hasContent || !hasWorkTimeline ? (
          <MessageContent
            appearance={appearance}
            content={hasContent ? content : "(empty message)"}
          />
        ) : null}
        {clarifyQuestion ? (
          <ClarifyQuestionCard
            accentColor={accentColor}
            question={clarifyQuestion}
            onSend={onSendClarifyAnswer}
            onAnswered={onClarifyAnswered}
          />
        ) : null}
        {fileChanges ? <MobileFileChangesCard summary={fileChanges} /> : null}
        <MessageActionsRow
          content={presentedContent}
          onAddToChat={onAddToChat}
          timestampLabel={message.timestamp ? relativeTimestamp(message.timestamp) : null}
        />
      </View>
    );
  }
  return (
    <View style={[styles.chatMessageRow, styles.chatMessageRowUser]}>
      <View style={[styles.chatAvatar, { backgroundColor: `${accentColor}22` }]}>
        <User color={accentColor} size={16} strokeWidth={2.2} />
      </View>
      <View style={styles.userMessageColumn}>
        <View
          style={[
            styles.messageBubble,
            styles.userMessageBubble,
            { borderColor: `${accentColor}55` },
          ]}
        >
          <MessageContent appearance={appearance} content={markdown.content || "(empty message)"} />
          <ChatImageAttachments uris={combinedUserImageUris} />
        </View>
        <MessageActionsRow
          alignEnd
          content={presentedContent}
          onAddToChat={onAddToChat}
          timestampLabel={message.timestamp ? relativeTimestamp(message.timestamp) : null}
          onRevert={onRevert ? () => onRevert(message) : undefined}
        />
      </View>
    </View>
  );
};

export const ChatMessageRow = memo(ChatMessageRowComponent);

function MessageAuthorLabel({ message }: { message: SessionMessageSummary }) {
  const label = mobileMessageAuthorLabel(message);
  if (!label) return null;
  return (
    <View style={styles.messageAuthorRow}>
      <Text style={styles.messageAuthorText}>{label}</Text>
    </View>
  );
}

function MobileAgentTransferTimeline({
  transfers,
}: {
  transfers: SessionMessageSummary["agentTransfers"];
}) {
  if (!transfers?.length) return null;
  return (
    <View style={styles.messageActivityList}>
      {transfers.map((transfer) => (
        <View
          key={`${transfer.fromAgentId}-${transfer.toAgentId}-${transfer.requestedAt || "transfer"}`}
          style={styles.messageActivityRow}
        >
          <View style={styles.messageActivityIcon}>
            <ArrowRightLeft color={colors.textMuted} size={13} strokeWidth={2.2} />
          </View>
          <Text selectable style={styles.messageActivityText}>
            Transferred from {transfer.fromAgentName} to {transfer.toAgentName}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function WorkActivityIcon({
  phase,
  reduceMotion,
  statusState,
  toolName,
}: {
  phase: string;
  reduceMotion?: boolean;
  statusState?: "composing" | "solving" | null;
  toolName?: string;
}) {
  if (statusState) {
    return <MobileThinkingOrb reduceMotion={reduceMotion} state={statusState} />;
  }
  if (toolName === "sessions_transfer" || toolName === "__steering") {
    return <ArrowRightLeft color={colors.textMuted} size={13} strokeWidth={2.2} />;
  }
  if (phase === "start") {
    return <MobileThinkingOrb reduceMotion={reduceMotion} state="solving" />;
  }
  if (phase === "error") {
    return <AlertTriangle color={colors.textMuted} size={13} strokeWidth={2.2} />;
  }
  if (phase === "blocked") {
    return <AlertTriangle color={colors.textMuted} size={13} strokeWidth={2.2} />;
  }
  return <CheckCircle2 color={colors.textMuted} size={13} strokeWidth={2.2} />;
}

function MobileThoughtText({
  activity,
  appearance,
}: {
  activity: MobileWorkActivity;
  appearance: ChatAppearanceSettings;
}) {
  const fontSize = getChatFontSizePixels(appearance.fontSize);
  return (
    <Text
      numberOfLines={0}
      selectable
      style={[
        styles.messageThoughtText,
        {
          color: appearance.highContrast ? colors.text : colors.textMuted,
          fontSize,
          lineHeight: Math.round(fontSize * getChatLineHeight(appearance.lineSpacing)),
        },
      ]}
    >
      <InlineMarkdown appearance={appearance} tokens={parseInlineMarkdown(activity.text)} />
    </Text>
  );
}

function MobileActivityRow({
  activity,
  appearance,
}: {
  activity: MobileWorkActivity;
  appearance: ChatAppearanceSettings;
}) {
  if (activity.toolName === "__thought") {
    return <MobileThoughtText activity={activity} appearance={appearance} />;
  }
  const fontSize = Math.max(11, getChatFontSizePixels(appearance.fontSize) * 0.84);
  const statusState = mobileLiveStatusIndicatorState(activity.text);
  const textStyle = [
    styles.messageActivityText,
    {
      color: appearance.highContrast ? colors.text : colors.textMuted,
      fontSize,
      lineHeight: Math.round(fontSize * getChatLineHeight(appearance.lineSpacing)),
    },
  ];
  return (
    <View style={styles.messageActivityRow}>
      <View style={styles.messageActivityIcon}>
        <WorkActivityIcon
          phase={activity.phase}
          reduceMotion={appearance.reduceMotion}
          statusState={statusState}
          toolName={activity.toolName}
        />
      </View>
      {statusState || activity.phase === "start" ? (
        <MobileLiveStatusText reduceMotion={appearance.reduceMotion} style={textStyle}>
          {activity.text}
        </MobileLiveStatusText>
      ) : (
        <Text numberOfLines={2} selectable style={textStyle}>
          <InlineMarkdown appearance={appearance} tokens={parseInlineMarkdown(activity.text)} />
        </Text>
      )}
    </View>
  );
}

const WorkTimelineComponent = function WorkTimeline({
  appearance,
  live = false,
  message,
  nowMs,
}: {
  appearance: ChatAppearanceSettings;
  live?: boolean;
  message: SessionDetailSummary["messages"][number];
  nowMs?: number;
}) {
  const timeline = buildMobileWorkTimeline(message, nowMs);
  const [expanded, setExpanded] = useState(live);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setExpanded(live);
  }, [live]);
  if (timeline.activities.length === 0) return null;

  const steeringActivities = timeline.activities.filter(
    (activity) => activity.toolName === "__steering"
  );
  const workActivities = timeline.activities.filter(
    (activity) => activity.toolName !== "__steering"
  );
  const entries = groupMobileActivities(workActivities);
  const fontSize = Math.max(11, getChatFontSizePixels(appearance.fontSize) * 0.84);
  const activityStyle: TextStyle = {
    color: appearance.highContrast ? colors.text : colors.textMuted,
    fontSize,
    lineHeight: Math.round(fontSize * getChatLineHeight(appearance.lineSpacing)),
  };

  return (
    <View style={styles.workTimeline}>
      {workActivities.length > 0 && live ? (
        <View style={styles.workTimelineHeader}>
          <Text selectable style={[styles.workedForText, activityStyle]}>
            Working for {timeline.workedDuration}
          </Text>
        </View>
      ) : workActivities.length > 0 ? (
        <Pressable
          accessibilityLabel={expanded ? "Hide work details" : "Show work details"}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((value) => !value)}
          style={styles.workTimelineHeader}
        >
          {expanded ? (
            <ChevronDown color={colors.textMuted} size={13} strokeWidth={2.2} />
          ) : (
            <ChevronRight color={colors.textMuted} size={13} strokeWidth={2.2} />
          )}
          <Text style={[styles.workedForText, activityStyle]}>
            Worked for {timeline.workedDuration}
          </Text>
        </Pressable>
      ) : null}
      {workActivities.length > 0 && (live || expanded) ? (
        <View style={styles.messageActivityList}>
          {entries.map((entry) => {
            if (entry.type === "single") {
              return (
                <MobileActivityRow
                  key={entry.activity.id}
                  activity={entry.activity}
                  appearance={appearance}
                />
              );
            }
            const groupExpanded = expandedGroups[entry.id] === true;
            const GroupIcon = MOBILE_GROUP_ICONS[entry.kind];
            return (
              <View key={entry.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: groupExpanded }}
                  onPress={() =>
                    setExpandedGroups((previous) => ({
                      ...previous,
                      [entry.id]: !groupExpanded,
                    }))
                  }
                  style={styles.messageActivityRow}
                >
                  <View style={styles.messageActivityIcon}>
                    <GroupIcon color={colors.textMuted} size={13} strokeWidth={2.2} />
                  </View>
                  <Text selectable style={[styles.messageActivityGroupLabel, activityStyle]}>
                    {entry.label} {groupExpanded ? "▾" : "▸"}
                  </Text>
                </Pressable>
                {groupExpanded ? (
                  <View style={styles.messageActivityGroupItems}>
                    {entry.items.map((activity) => (
                      <MobileActivityRow
                        key={activity.id}
                        activity={activity}
                        appearance={appearance}
                      />
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {steeringActivities.map((activity) => (
        <MobileActivityRow key={activity.id} activity={activity} appearance={appearance} />
      ))}
    </View>
  );
};

export const WorkTimeline = memo(WorkTimelineComponent);

const MessageContentComponent = function MessageContent({
  appearance,
  content,
}: {
  appearance: ChatAppearanceSettings;
  content: string;
}) {
  return (
    <View style={styles.messageContent}>
      {splitMessageContent(content).map((part) =>
        part.type === "code" ? (
          <MobileCodeBlock
            key={part.key}
            appearance={appearance}
            content={part.content}
            language={part.language}
          />
        ) : part.content.trim().length > 0 ? (
          <MarkdownText key={part.key} appearance={appearance} content={part.content} />
        ) : null
      )}
    </View>
  );
};

export const MessageContent = memo(MessageContentComponent);

const MobileCodeBlock = memo(function MobileCodeBlock({
  appearance,
  content,
  language,
}: {
  appearance: ChatAppearanceSettings;
  content: string;
  language: string;
}) {
  const [copied, setCopied] = useState(false);
  const lineCount = mobileCodeLineCount(content);
  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text selectable style={styles.codeLanguage}>
          {language}
        </Text>
        <Text style={styles.codeLineCount}>
          {lineCount} {lineCount === 1 ? "line" : "lines"}
        </Text>
        <Pressable
          accessibilityLabel={copied ? "Code copied" : "Copy code"}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => {
            void Clipboard.setStringAsync(content)
              .then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              })
              .catch(() => {});
          }}
          style={styles.codeCopyButton}
        >
          {copied ? (
            <Check color={colors.green} size={13} strokeWidth={2.2} />
          ) : (
            <Copy color={colors.textMuted} size={13} strokeWidth={2.2} />
          )}
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator style={styles.codeScroll}>
        <UnicodeText
          content={content}
          style={[
            styles.codeText,
            !hasUnicodeTextFallback(content) && styles.codeTextMonospace,
            {
              fontSize: getChatCodeFontSizePixels(appearance.codeFontSize),
              lineHeight: Math.round(
                getChatCodeFontSizePixels(appearance.codeFontSize) *
                  getChatLineHeight(appearance.lineSpacing)
              ),
            },
          ]}
        />
      </ScrollView>
    </View>
  );
});

export function UnicodeText({
  content,
  numberOfLines,
  selectable = true,
  style,
}: {
  content: string;
  numberOfLines?: number;
  selectable?: boolean;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text numberOfLines={numberOfLines} selectable={selectable} style={style}>
      {content}
    </Text>
  );
}
