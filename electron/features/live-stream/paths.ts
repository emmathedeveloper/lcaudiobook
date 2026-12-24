import { existsSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { SttSource } from "@shared/live-stream";

export type EnginePaths = {
  root: string;
  streamDir: string;
  streamExe: string;
  ffmpegExe: string;
  ffprobeExe: string;
  sttExe: string;
  ttsExe: string;
  missing: string[];
};

export function resolveEngineRoot(): string {
  return path.join(app.getPath("desktop"), "LCAudioBundles", "bundle");
}

export function resolveEnginePaths(sttSource: SttSource = "local"): EnginePaths {
  const root = resolveEngineRoot();
  const streamDir = path.join(root, "LCABStream");
  const paths: Omit<EnginePaths, "missing"> = {
    root,
    streamDir,
    streamExe: path.join(streamDir, "LCABStream.exe"),
    ffmpegExe: path.join(streamDir, "ffmpeg.exe"),
    ffprobeExe: path.join(streamDir, "ffprobe.exe"),
    sttExe: path.join(root, "LCABS", "LCABS.exe"),
    ttsExe: path.join(root, "LCABT", "LCABT.exe"),
  };

  const requiredEntries: Array<[string, string]> = [
    ["LCABStream/LCABStream.exe", paths.streamExe],
    ["LCABStream/ffmpeg.exe", paths.ffmpegExe],
    ["LCABStream/ffprobe.exe", paths.ffprobeExe],
    ["LCABT/LCABT.exe", paths.ttsExe],
  ];
  if (sttSource === "local") {
    requiredEntries.push(["LCABS/LCABS.exe", paths.sttExe]);
  }

  const missing = requiredEntries
    .filter(([, filePath]) => !existsSync(filePath))
    .map(([label]) => label);

  return { ...paths, missing };
}
