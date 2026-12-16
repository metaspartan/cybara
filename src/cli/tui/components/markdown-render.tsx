import React from "react";
import { Box, Text } from "ink";
import {
  isTerminalHorizontalRule,
  isTerminalTableRow,
  isTerminalTableSeparator,
  parseTerminalListItem,
  splitTerminalInline,
} from "../markdown";
import { transcriptWindow } from "../terminal";
import { resolveTuiColorScheme, tuiChatPalette, type TuiColorScheme } from "../theme";

const HEADING_PATTERN = /^#{1,6}\s/;
const BLOCKQUOTE_PATTERN = /^\s*>\s?/;

export interface TerminalInlineProps {
  baseColor?: string;
  colorScheme?: TuiColorScheme;
  line: string;
}

export interface TerminalMessageBodyProps {
  baseColor?: string;
  content: string;
  colorScheme?: TuiColorScheme;
  hiddenText?: string;
  maxColumns?: number;
  maxLines?: number;
}

export const TerminalInlineSegments: React.NamedExoticComponent<TerminalInlineProps> = React.memo(
  function TerminalInlineSegments({
    baseColor,
    colorScheme = resolveTuiColorScheme(process.env),
    line,
  }: TerminalInlineProps): React.ReactElement {
    const palette = tuiChatPalette(colorScheme);
    return (
      <>
        {splitTerminalInline(line).map((part, index) => (
          <Text
            key={index}
            bold={part.bold}
            dimColor={part.dim}
            italic={part.italic}
            strikethrough={part.strikethrough}
            color={part.code ? palette.code : (baseColor ?? palette.text)}
          >
            {part.text}
          </Text>
        ))}
      </>
    );
  }
);

export const TerminalInlineText: React.NamedExoticComponent<TerminalInlineProps> = React.memo(
  function TerminalInlineText({
    baseColor,
    colorScheme = resolveTuiColorScheme(process.env),
    line,
  }: TerminalInlineProps): React.ReactElement {
    return (
      <Text wrap="wrap">
        <TerminalInlineSegments line={line} baseColor={baseColor} colorScheme={colorScheme} />
      </Text>
    );
  }
);

export const TerminalMessageBody: React.NamedExoticComponent<TerminalMessageBodyProps> = React.memo(
  function TerminalMessageBody({
    baseColor,
    content,
    hiddenText,
    maxColumns,
    maxLines,
    colorScheme = resolveTuiColorScheme(process.env),
  }: TerminalMessageBodyProps): React.ReactElement {
    const palette = tuiChatPalette(colorScheme);
    const lines = transcriptWindow(
      content,
      maxLines ?? Number.MAX_SAFE_INTEGER,
      maxColumns,
      hiddenText
    );
    const ruleWidth = Math.max(12, Math.min(48, (maxColumns ?? 40) - 4));
    return (
      <Box flexDirection="column" width="100%">
        {lines.map((line, index) => {
          if (line.hidden) {
            return (
              <Text key={index} color={palette.muted} wrap="wrap">
                {line.text}
              </Text>
            );
          }
          if (line.fence) {
            return (
              <Text key={index} color={palette.subtle} wrap="wrap">
                {line.fence === "open"
                  ? `┌─ ${line.language ? line.language : "code"}`
                  : "└─"}
              </Text>
            );
          }
          if (line.code) {
            return (
              <Text key={index} color={palette.code} wrap="wrap">
                <Text color={palette.subtle}>│ </Text>
                {line.text || " "}
              </Text>
            );
          }
          if (isTerminalHorizontalRule(line.text)) {
            return (
              <Text key={index} color={palette.subtle}>
                {"─".repeat(ruleWidth)}
              </Text>
            );
          }
          if (isTerminalTableSeparator(line.text)) {
            return (
              <Text key={index} color={palette.subtle} wrap="wrap">
                {line.text}
              </Text>
            );
          }
          if (isTerminalTableRow(line.text)) {
            const nextLine = lines[index + 1];
            const isHeader = Boolean(nextLine && !nextLine.code && isTerminalTableSeparator(nextLine.text));
            if (isHeader) {
              return (
                <Text key={index} bold color={palette.heading} wrap="wrap">
                  {line.text}
                </Text>
              );
            }
          }
          const listItem = parseTerminalListItem(line.text);
          if (listItem?.kind === "task") {
            return (
              <Text key={index} wrap="wrap">
                {listItem.indent}
                <Text color={listItem.checked ? palette.success : palette.muted}>
                  {listItem.checked ? "☑ " : "☐ "}
                </Text>
                <TerminalInlineSegments
                  line={listItem.content}
                  baseColor={baseColor}
                  colorScheme={colorScheme}
                />
              </Text>
            );
          }
          if (listItem?.kind === "bullet") {
            return (
              <Text key={index} wrap="wrap">
                {listItem.indent}
                <Text color={palette.accent}>• </Text>
                <TerminalInlineSegments
                  line={listItem.content}
                  baseColor={baseColor}
                  colorScheme={colorScheme}
                />
              </Text>
            );
          }
          if (listItem?.kind === "ordered") {
            return (
              <Text key={index} wrap="wrap">
                {listItem.indent}
                <Text color={palette.accent}>{listItem.number}. </Text>
                <TerminalInlineSegments
                  line={listItem.content}
                  baseColor={baseColor}
                  colorScheme={colorScheme}
                />
              </Text>
            );
          }
          if (HEADING_PATTERN.test(line.text)) {
            return (
              <Text key={index} bold color={palette.heading} wrap="wrap">
                {line.text.replace(HEADING_PATTERN, "")}
              </Text>
            );
          }
          if (BLOCKQUOTE_PATTERN.test(line.text)) {
            return (
              <Text key={index} color={palette.muted} wrap="wrap">
                ▏ {line.text.replace(BLOCKQUOTE_PATTERN, "")}
              </Text>
            );
          }
          return (
            <TerminalInlineText
              key={index}
              line={line.text}
              baseColor={baseColor}
              colorScheme={colorScheme}
            />
          );
        })}
      </Box>
    );
  }
);
