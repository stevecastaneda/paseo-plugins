import { openExternalUrl, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import React from "react";
import { Platform, Text, View } from "react-native";
import { type Attachment, attachmentIcon, canPreview, shortName } from "../shared/attachments";
import { PressableRow } from "./row";
import { useProgressLanguage } from "./language";

export { type Attachment, attachmentIcon, deliverableAttachment, questionAttachments, shortName, ticketSourceAttachment } from "../shared/attachments";

type Colors = PluginWorkspacePanelProps["theme"]["colors"];
type Navigation = PluginWorkspacePanelProps["navigation"];

export function isPreviewable(attachment: Attachment): boolean {
  return canPreview(attachment, { browser: Platform.OS === "web" });
}

// For the explicit Copy path action only; a path is not authority to open a file.
export function absolutePath(path: string, root: string): string {
  if (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path)) return path;
  const base = root.replace(/[\\/]+$/, "");
  return path === "./" ? `${base}/` : `${base}/${path}`;
}

export function useAttachmentOpener({ workspaceId, workspaceDirectory, navigation, onPreview }: {
  workspaceId: string;
  workspaceDirectory: string;
  navigation?: Navigation;
  onPreview?(attachment: Attachment): void;
}) {
  const { messages: m } = useProgressLanguage();
  const toast = useToast();
  async function copyPath(attachment: Attachment) {
    try {
      await copyText(absolutePath(attachment.path!, workspaceDirectory));
      toast.show(m.copyPathDone, { variant: "success" });
    } catch {
      toast.error(m.copyPathFailure);
    }
  }
  async function open(attachment: Attachment) {
    if (attachment.url) {
      try {
        if (!/^https?:\/\//i.test(attachment.url)) throw new Error();
        if (navigation?.openBrowser) navigation.openBrowser({ url: attachment.url, workspaceId });
        else await openExternalUrl(attachment.url);
      } catch {
        toast.error(m.linkFailure);
      }
    } else if (onPreview && isPreviewable(attachment)) {
      onPreview(attachment);
    } else {
      toast.error(m.openRefused);
    }
  }
  return { open, copyPath };
}

export const ATTACHMENT_ROW = { gap: 2, paddingVertical: 3, lineHeight: 17 };

// The list contains metadata only. Local selections use the same reference-based
// preview on tickets, questions, in the popover and inside folder previews.
export function AttachmentList({ colors, attachments, onOpen, onSurface1 = true }: {
  colors: Colors;
  attachments: Attachment[];
  onOpen(attachment: Attachment, group: Attachment[]): void;
  onSurface1?: boolean;
}) {
  const { messages: m } = useProgressLanguage();
  if (!attachments.length) return null;
  return (
    <View style={{ gap: ATTACHMENT_ROW.gap }}>
      {attachments.map((attachment) => (
        <PressableRow
          key={attachment.ref}
          colors={colors}
          onSurface1={onSurface1}
          accessibilityRole={attachment.url ? "link" : "button"}
          accessibilityLabel={m.openItem(attachment.title)}
          onPress={() => onOpen(attachment, attachments)}
          style={{ flexDirection: "row", gap: 6, alignItems: "center", paddingVertical: ATTACHMENT_ROW.paddingVertical, paddingHorizontal: 4, marginHorizontal: -4, borderRadius: 4 }}
        >
          <View style={{ width: 14, alignItems: "center" }}>
            <Icon name={attachmentIcon(attachment)} size={12} color={colors.foregroundMuted} />
          </View>
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foreground, fontSize: 12, lineHeight: ATTACHMENT_ROW.lineHeight }}>{attachment.title}</Text>
          {shortName(attachment) !== attachment.title ? (
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foregroundMuted, fontSize: 11, lineHeight: 16 }}>{shortName(attachment)}</Text>
          ) : <View style={{ flex: 1 }} />}
        </PressableRow>
      ))}
    </View>
  );
}
