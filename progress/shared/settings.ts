import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { DEFAULT_QUESTION_MODE, QUESTION_MODES } from "./question-modes.ts";

export const questionSettings = defineSettings({
  id: "questions",
  scope: "host",
  version: 1,
  schema: z.object({ mode: z.enum(QUESTION_MODES).default(DEFAULT_QUESTION_MODE) }),
});

// What an answer sent to an agent in the middle of a turn does: wait for the
// turn to end, or go out right away. Right away matches Paseo's own default send.
export const WHEN_WORKING = ["queue", "now"] as const;
export type WhenWorking = (typeof WHEN_WORKING)[number];

export const answerSettings = defineSettings({
  id: "answers",
  scope: "host",
  version: 1,
  schema: z.object({ whenWorking: z.enum(WHEN_WORKING).default("now") }),
});

export const LANGUAGE_PREFERENCES = ["system", "en", "es", "ko", "zh-CN", "zh-TW"] as const;
export type LanguagePreference = (typeof LANGUAGE_PREFERENCES)[number];

export const displaySettings = defineSettings({
  id: "display",
  scope: "host",
  version: 1,
  schema: z.object({ language: z.enum(LANGUAGE_PREFERENCES).default("system") }),
});
