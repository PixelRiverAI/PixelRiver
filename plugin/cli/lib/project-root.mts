// Where a PixelRiver project is (the folder that holds pixelriver/project.json) and what its project.json holds. Apart
// from project.mts (which re-exports it) so the hooks, which find and read the project on every tool call, do not load
// the budget and wiki code project.mts updates it with.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const PROJECT_FILE = path.join('pixelriver', 'project.json');

const DESKTOP_ENGINES = new Set(['godot', 'unity', 'unreal', 'love2d', 'pygame', 'bevy', 'gamemaker', 'renpy', 'defold']);
/** Is this engine one whose games PixelRiver records as `platform: desktop`? */
export const isDesktopEngine = (engine: unknown) => typeof engine === 'string' && DESKTOP_ENGINES.has(engine.toLowerCase());
/** Is this no web game (project.json `platform`), which no playtest kit or critic packet can play? */
export const isDesktopGame = (project: Record<string, unknown> | null | undefined) => /^desktop$/i.test(String(project?.platform ?? ''));

/** The error for a folder with no project.json. */
export const notAProject = (dir: string) => `Not a PixelRiver project (no ${PROJECT_FILE} in ${dir}). Run "pixelriver detect" then "pixelriver init".`;

/**
 * project.json's object, or an error that says what is wrong with it.
 * @param dir project root
 */
export function readProject(dir: string): Record<string, any> {
  const file = path.join(dir, PROJECT_FILE);
  if (!existsSync(file)) throw new Error(notAProject(dir));
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
  } catch (err) {
    throw new Error(`${PROJECT_FILE} is not valid JSON (${err instanceof Error ? err.message : String(err)}). Fix it by hand or restore it from git.`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${PROJECT_FILE} must hold a JSON object, not ${value === null ? 'null' : Array.isArray(value) ? 'an array' : typeof value}. Fix it by hand or restore it from git.`);
  }
  return Object.fromEntries(Object.entries(value));
}

/**
 * Nearest folder at or above `start` that holds pixelriver/project.json, or null. A drive or file-system root never
 * counts: anyone may create folders there, and a project.json planted at the root would otherwise make every folder
 * on that drive part of its project.
 */
export function nearestProjectRoot(start: string, exists: (file: string) => boolean = existsSync): string | null {
  let dir = path.resolve(start);
  for (;;) {
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    if (exists(path.join(dir, PROJECT_FILE))) return dir;
    dir = parent;
  }
}

/** The project `start` is in (nearestProjectRoot), else `start` itself. */
export function findProjectRoot(start: string) {
  return nearestProjectRoot(start) ?? path.resolve(start);
}
