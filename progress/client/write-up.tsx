import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import React from "react";
import { View } from "react-native";
import { type Attachment, AttachmentList } from "./attachments";

// Mounting a ticket shows its recorded source, not the contents of that file.
export function WriteUp({ colors, source, onOpen }: {
  colors: PluginWorkspacePanelProps["theme"]["colors"];
  source: Attachment;
  onOpen(attachment: Attachment, group: Attachment[]): void;
}) {
  return (
    <View style={{ padding: 14, borderRadius: 8, backgroundColor: colors.surface0 }}>
      <AttachmentList colors={colors} attachments={[source]} onOpen={onOpen} onSurface1={false} />
    </View>
  );
}
