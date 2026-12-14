// The recorder: how a command's own work records its step inside a recipe run. An asset command builds one step record
// (the whole option object, its inputs and outputs, the provider it called, the cost, what it measured) and hands it to
// recordStep. Run alone, that writes the command's one-step receipt (commandReceipt). Run by the stepper, the command is
// passed a recorder: the record goes to it instead, and the command writes no one-step run, no provenance record and no
// sidecar of its own (the recipe run holds all of it: its executor returns the record and the stepper's finishStep keeps
// the takes). One code path records a step, alone or in a run.
//
// A recorder may also be told, by a command that sends a paid call, that the call is about to leave (`sending`): an
// executor uses it to tell an error before anything was sent from one after.
import { commandReceipt } from './receipts.mts';
import type { CommandReceipt, ReceiptOpts, StepReceiptSpec } from './receipts.mts';

/** What a stepper passes to a command's work: the step record goes here instead of into a one-step receipt. */
export type StepRecorder = {
  /** Take the command's step record (called once, when its outputs exist). */
  record(spec: StepReceiptSpec): void;
  /** The command is about to send a call that can spend (a request, or a program that calls a provider). */
  sending?(what: string): void;
};

/** A recorder that keeps what it is handed: the step record and whether a call was sent. */
export type KeptRecord = StepRecorder & { taken(): StepReceiptSpec | null; sent(): string[] };

/**
 * The options a person gave on the command line, for a one-step receipt's `asked`: each option whose flag (`flags`
 * maps a flag to its option) was given, a switch only when it is on. A command adds what was given another way itself
 * (an inline palette, the format an `--out` extension names).
 */
export function askedFrom(given: Readonly<Record<string, unknown>>, flags: Readonly<Record<string, string>>): string[] {
  return Object.entries(flags).flatMap(([flag, option]) => (given[flag] !== undefined && given[flag] !== false && given[flag] !== null ? [option] : []));
}

/** A recorder that keeps the one record a command hands it. */
export function keepingRecorder(): KeptRecord {
  let kept: StepReceiptSpec | null = null;
  const sent: string[] = [];
  return {
    record(spec) {
      kept = spec;
    },
    sending(what) {
      sent.push(what);
    },
    taken: () => kept,
    sent: () => [...sent],
  };
}

/**
 * Record a command's step: into the recorder when one is passed (then no receipt is written and none is linked), else
 * as the command's one-step receipt (commandReceipt, with its rules: only in a PixelRiver project, never a reason to fail).
 */
export function recordStep(projectRoot: string | null | undefined, spec: StepReceiptSpec, opts: ReceiptOpts = {}, recorder?: StepRecorder): CommandReceipt {
  if (!recorder) return commandReceipt(projectRoot, spec, opts);
  recorder.record(spec);
  return { run: null, note: null, linkFor: () => null };
}
