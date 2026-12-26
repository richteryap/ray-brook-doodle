/** @jsxImportSource react */
import { Box, Column, Row, Spacer, Text } from "@expo/ui/jetpack-compose";
import {
  background,
  fillMaxSize,
  fillMaxWidth,
  height,
  openURL,
  padding,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import {
  EMPTY_COMPACT_SNAPSHOT,
  type CompactWidgetProps,
} from "../lib/weeklySchedule";

function compactWidget(
  props: CompactWidgetProps,
  context: WidgetEnvironment,
) {
  "widget";

  const isDark = context?.colorScheme === "dark";
  const surface = isDark ? "#020617" : "#ffffff";
  const primary = isDark ? "#f8fafc" : "#0f172a";
  const secondary = isDark ? "#94a3b8" : "#64748b";
  const emerald = isDark ? "#34d399" : "#059669";
  const separator = isDark ? "#1e293b" : "#e2e8f0";

  const headerTitle = props?.headerTitle ?? "Watching";
  const badgeLabel = props?.badgeLabel ?? "0 Active";
  const rows = Array.isArray(props?.rows) ? props.rows.slice(0, 3) : [];
  const moreCount = props?.moreCount ?? 0;
  const emptyMessage = props?.emptyMessage ?? "No active series";

  return (
    <Column
      modifiers={[
        fillMaxSize(),
        background(surface),
        openURL("raybrook:///"),
        padding(12, 18, 12, 12),
      ]}
    >
      <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
        <Text
          color={primary}
          maxLines={1}
          overflow="ellipsis"
          style={{ fontSize: 16, fontWeight: "bold" }}
        >
          {headerTitle}
        </Text>
        <Spacer modifiers={[width(6)]} />
        <Text
          color={secondary}
          maxLines={1}
          overflow="ellipsis"
          style={{ fontSize: 12, fontWeight: "normal" }}
        >
          {badgeLabel}
        </Text>
      </Row>

      <Spacer modifiers={[height(6)]} />
      <Box modifiers={[fillMaxWidth(), height(1), background(separator)]} />
      <Spacer modifiers={[height(8)]} />

      {rows.length === 0 ? (
        <Box contentAlignment="center" modifiers={[fillMaxSize()]}>
          <Text
            color={secondary}
            maxLines={2}
            overflow="ellipsis"
            style={{ fontSize: 13, fontWeight: "normal", textAlign: "center" }}
          >
            {emptyMessage}
          </Text>
        </Box>
      ) : (
        <Column modifiers={[fillMaxWidth()]}>
          {rows.map((row, idx) => (
            <Column key={row.id} modifiers={[fillMaxWidth()]}>
              {idx > 0 ? <Spacer modifiers={[height(7)]} /> : null}
              <Text
                color={primary}
                maxLines={1}
                overflow="ellipsis"
                style={{ fontSize: 15, fontWeight: "bold" }}
              >
                {row.title}
              </Text>
              <Text
                color={row.tone === "aired" ? emerald : secondary}
                maxLines={1}
                overflow="ellipsis"
                style={{
                  fontSize: 12,
                  fontWeight: row.tone === "aired" ? "bold" : "normal",
                }}
              >
                {row.subtitle}
              </Text>
            </Column>
          ))}

          {moreCount > 0 ? (
            <Column modifiers={[fillMaxWidth()]}>
              <Spacer modifiers={[height(6)]} />
              <Text
                color={secondary}
                maxLines={1}
                overflow="ellipsis"
                style={{ fontSize: 11, fontWeight: "normal" }}
              >
                {`+${moreCount} more`}
              </Text>
            </Column>
          ) : null}
        </Column>
      )}
    </Column>
  );
}

const CompactWidget = createWidget(
  "RayBrookCompact",
  compactWidget,
  EMPTY_COMPACT_SNAPSHOT,
);

export default CompactWidget;
