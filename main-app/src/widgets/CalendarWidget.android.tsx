/** @jsxImportSource react */
import {
  Box,
  Column,
  LazyColumn,
  Row,
  Spacer,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  background,
  fillMaxSize,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  width,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import {
  EMPTY_CALENDAR_SNAPSHOT,
  type CalendarWidgetProps,
} from "../lib/weeklySchedule";

function calendarWidget(
  props: CalendarWidgetProps,
  context: WidgetEnvironment,
) {
  "widget";

  const isDark = context?.colorScheme === "dark";
  const surface = isDark ? "#0f172a" : "#ffffff";
  const primary = isDark ? "#f8fafc" : "#0f172a";
  const secondary = isDark ? "#94a3b8" : "#64748b";
  const emerald = isDark ? "#34d399" : "#059669";
  const separator = isDark ? "#1e293b" : "#e2e8f0";

  const headerTitle = props?.headerTitle ?? "Ray Brook";
  const subtitleLabel = props?.subtitleLabel ?? "4-Day & Active";
  const sections = Array.isArray(props?.sections) ? props.sections : [];
  const emptyMessage = props?.emptyMessage ?? "No active series";

  return (
    <Column
      modifiers={[fillMaxSize(), background(surface), paddingAll(12)]}
    >
      <Column modifiers={[fillMaxWidth()]}>
        <Text
          color={primary}
          maxLines={1}
          overflow="ellipsis"
          style={{ fontSize: 15, fontWeight: "bold" }}
        >
          {headerTitle}
        </Text>
        <Spacer modifiers={[height(2)]} />
        <Text
          color={secondary}
          maxLines={1}
          overflow="ellipsis"
          style={{ fontSize: 11, fontWeight: "normal" }}
        >
          {subtitleLabel}
        </Text>
      </Column>

      <Spacer modifiers={[height(8)]} />
      <Box modifiers={[fillMaxWidth(), height(1), background(separator)]} />
      <Spacer modifiers={[height(8)]} />

      {sections.length === 0 ? (
        <Box contentAlignment="center" modifiers={[fillMaxSize()]}>
          <Text
            color={secondary}
            maxLines={2}
            overflow="ellipsis"
            style={{ fontSize: 12, fontWeight: "normal", textAlign: "center" }}
          >
            {emptyMessage}
          </Text>
        </Box>
      ) : (
        <LazyColumn modifiers={[fillMaxSize()]}>
          {sections.map((section, sectionIdx) => (
            <Column
              key={section.key}
              modifiers={[
                fillMaxWidth(),
                padding(0, 0, 0, sectionIdx < sections.length - 1 ? 10 : 0),
              ]}
            >
              {sectionIdx > 0 ? (
                <Column modifiers={[fillMaxWidth()]}>
                  <Box
                    modifiers={[
                      fillMaxWidth(),
                      height(1),
                      background(separator),
                    ]}
                  />
                  <Spacer modifiers={[height(10)]} />
                </Column>
              ) : null}

              <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
                {section.isToday ? (
                  <Text
                    color={primary}
                    maxLines={1}
                    overflow="ellipsis"
                    style={{ fontSize: 12, fontWeight: "bold" }}
                  >
                    {section.title}
                  </Text>
                ) : (
                  <Text
                    color={secondary}
                    maxLines={1}
                    overflow="ellipsis"
                    style={{ fontSize: 10, fontWeight: "bold" }}
                  >
                    {section.title.toUpperCase()}
                  </Text>
                )}
                <Spacer modifiers={[width(6)]} />
                <Text
                  color={secondary}
                  maxLines={1}
                  overflow="ellipsis"
                  style={{
                    fontSize: section.isToday ? 11 : 10,
                    fontWeight: "normal",
                  }}
                >
                  {section.countLabel}
                </Text>
              </Row>

              <Spacer modifiers={[height(6)]} />

              {(section.rows ?? []).map((row, rowIdx) => (
                <Column key={row.id} modifiers={[fillMaxWidth()]}>
                  {rowIdx > 0 ? <Spacer modifiers={[height(8)]} /> : null}
                  <Text
                    color={primary}
                    maxLines={1}
                    overflow="ellipsis"
                    style={{ fontSize: 13, fontWeight: "bold" }}
                  >
                    {row.title}
                  </Text>
                  <Text
                    color={row.tone === "aired" ? emerald : secondary}
                    maxLines={1}
                    overflow="ellipsis"
                    style={{
                      fontSize: 11,
                      fontWeight: row.tone === "aired" ? "bold" : "normal",
                    }}
                  >
                    {row.subtitle}
                  </Text>
                </Column>
              ))}

              {section.moreCount > 0 ? (
                <Column modifiers={[fillMaxWidth()]}>
                  <Spacer modifiers={[height(6)]} />
                  <Text
                    color={secondary}
                    maxLines={1}
                    overflow="ellipsis"
                    style={{ fontSize: 11, fontWeight: "normal" }}
                  >
                    {`+${section.moreCount} more in app`}
                  </Text>
                </Column>
              ) : null}
            </Column>
          ))}
        </LazyColumn>
      )}
    </Column>
  );
}

const CalendarWidget = createWidget(
  "RayBrookCalendar",
  calendarWidget,
  EMPTY_CALENDAR_SNAPSHOT,
);

export default CalendarWidget;
