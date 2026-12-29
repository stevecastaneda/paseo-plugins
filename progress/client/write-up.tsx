import { type PluginWorkspacePanelProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { previewKind } from "../shared/attachments";
import { previewDeliverable } from "../shared/rpc";
import { flattenHeadings, dropTitle, markdownExcerpt, textExcerpt } from "../shared/markdown";
import { type Attachment, absolutePath, attachmentIcon, followPageLink, PageLink, pageLinkRef } from "./attachments";
import { OutsideNotice } from "./preview";
import { PressableRow } from "./row";
import { errorText } from "./errors";
import { useProgressLanguage } from "./language";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];

const WRITE_UP_HEADING = 5;
const EXCERPT_CHARS = 280;

// What the ticket is: the start of its write-up in a quiet inset, with the
// rest a press away. A link or a file that isn't text shows only its name.
export function WriteUp({
  colors,
  source,
  workspaceId,
  workspaceDirectory,
  onOpen,
}: {
  colors: Colors;
  source: Attachment;
  workspaceId: string;
  workspaceDirectory: string;
  onOpen(attachment: Attachment, group: Attachment[]): void;
}) {
  const { messages: m } = useProgressLanguage();
  const fetchPreview = useRpc(previewDeliverable);
  const readable = Boolean(source.path && previewKind(source.path) === "text");
  // Opening a ticket doesn't select its agent-supplied file. A new path needs a new press.
  const [selected, setSelected] = useState<string>();
  const file = JSON.stringify([workspaceId, source.ref, source.path]);
  const requested = readable && selected === file;
  // The same query as the preview dialog, so opening the file after reading here is instant.
  const preview = useQuery({
    queryKey: ["progress", "preview", workspaceId, source.ref, source.path],
    queryFn: () => fetchPreview({ workspaceId, workspaceDirectory, ref: source.ref }),
    staleTime: 30_000,
    enabled: requested,
  });
  const [all, setAll] = useState(false);
  const data = requested ? preview.data : undefined;
  const parts = useMemo(() => {
    if (data?.kind === "markdown") {
      const excerpt = markdownExcerpt(data.markdown, EXCERPT_CHARS);
      return {
        markdown: true,
        excerpt: flattenHeadings(excerpt.text, WRITE_UP_HEADING),
        whole: flattenHeadings(dropTitle(data.markdown), WRITE_UP_HEADING),
        more: excerpt.more,
        truncated: data.truncated,
      };
    }
    if (data?.kind === "text") {
      const excerpt = textExcerpt(data.text, EXCERPT_CHARS);
      return { markdown: false, excerpt: excerpt.text, whole: data.text, more: excerpt.more, truncated: data.truncated };
    }
    return null;
  }, [data]);
  const shown = parts ? (all ? parts.whole : parts.excerpt) : "";
  const link = pageLinkRef(source);
  const muted = { color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 } as const;
  if (readable && !requested) {
    return (
      <View style={{ gap: 12, padding: 14, borderRadius: 8, backgroundColor: colors.surface0 }}>
        <Text selectable style={muted}>
          {source.path}
        </Text>
        <TextButton
          colors={colors}
          icon="FileText"
          label={m.preview}
          accessibilityLabel={m.openItem(source.path!)}
          onPress={() => {
            setAll(false);
            setSelected(file);
          }}
        />
      </View>
    );
  }
  return (
    <View style={{ gap: 12, padding: 14, borderRadius: 8, backgroundColor: colors.surface0 }}>
      {shown.trim() ? (
        parts?.markdown ? (
          <Markdown>{shown}</Markdown>
        ) : (
          <Text selectable style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}>
            {shown}
          </Text>
        )
      ) : null}
      {all && parts?.truncated ? <Text style={muted}>{m.truncatedText}</Text> : null}
      {data?.kind === "outside" ? <OutsideNotice colors={colors} /> : null}
      {requested && preview.isPending ? <Text style={muted}>{m.loadingPreview}</Text> : null}
      {requested && preview.error ? <Text style={muted}>{m.readError(errorText(preview.error, m.unknownError))}</Text> : null}
      {/* The file on the left, opening it whole; expanding in place on the right. */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <TextButton
          colors={colors}
          icon={attachmentIcon(source)}
          label={source.title}
          accessibilityLabel={m.openItem(source.title)}
          onPress={() => {
            if (link && !followPageLink(link)) return;
            onOpen(source, [source]);
          }}
          grow
        >
          {link ? <PageLink link={link} path={absolutePath(source.path!, workspaceDirectory)} /> : null}
        </TextButton>
        <View style={{ flex: 1 }} />
        {parts?.more ? <TextButton colors={colors} label={all ? m.showLess : m.readMore} onPress={() => setAll(!all)} expanded={all} /> : null}
      </View>
    </View>
  );
}

// A quiet text button for the inset's footer: muted, tinted on hover.
function TextButton({
  colors,
  icon,
  label,
  accessibilityLabel,
  onPress,
  grow = false,
  expanded,
  children,
}: {
  colors: Colors;
  icon?: string;
  label: string;
  accessibilityLabel?: string;
  onPress(): void;
  grow?: boolean;
  expanded?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <PressableRow
      colors={colors}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      aria-expanded={expanded}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingVertical: 3,
        paddingHorizontal: 6,
        marginHorizontal: -6,
        borderRadius: 4,
        flexShrink: grow ? 1 : 0,
        minWidth: 0,
      }}
    >
      {icon ? <Icon name={icon} size={12} color={colors.foregroundMuted} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 12, lineHeight: 17, fontWeight: "500" }}>
        {label}
      </Text>
      {children}
    </PressableRow>
  );
}
