import { parseScopes, parseVariable, parseVariables } from '../sandbox/validate';
import type { Run } from './run';
import type { Breakpoint, DebugController, DebugVariable } from './types';

/** Drives the debugger inside the sandbox. Its answers are checked like everything from there. */
export class ProgramDebugger implements DebugController {
  readonly #run: Run;

  constructor(run: Run) {
    this.#run = run;
  }

  resume(): void {
    this.#run.notify('resume');
  }

  stepOver(): void {
    this.#run.notify('stepOver');
  }

  stepInto(): void {
    this.#run.notify('stepInto');
  }

  stepOut(): void {
    this.#run.notify('stepOut');
  }

  setBreakpoints(breakpoints: Breakpoint[]): void {
    this.#run.notify('breakpoints', breakpoints);
  }

  async scopes(frameId: number): Promise<{ name: string; variables: DebugVariable[] }[]> {
    return parseScopes(await this.#run.ask('scopes', frameId));
  }

  async children(ref: number): Promise<DebugVariable[]> {
    return parseVariables(await this.#run.ask('children', ref));
  }

  async evaluate(expression: string, frameId: number): Promise<DebugVariable> {
    const variable = parseVariable(await this.#run.ask('evaluate', { expression, frameId }));
    if (!variable) throw new Error('The debugger gave no answer.');
    return variable;
  }
}
