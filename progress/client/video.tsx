import React from "react";
import { View, type ViewStyle } from "react-native";
import { type FileBlob, useObjectUrl } from "./pieces";
import { videoElement } from "./web";

export { videoRatio } from "./web";

// The browser's own player, with its controls, in a box styled like an image's.
export function VideoPlayer({ blob, label, style }: { blob: FileBlob | null; label: string; style: ViewStyle }) {
  const url = useObjectUrl(blob);
  return <View style={[style, { overflow: "hidden" }]}>{videoElement(url, label)}</View>;
}
