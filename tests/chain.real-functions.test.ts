/**
 * Grep guard + ABI alignment tests (#1010 / chain/p11-04-real-functions).
 *
 * Verifies that CHAIN_FUNCTIONS, CHAIN_FUNCTION_AUTH, and all arg schemas
 * exactly match the vendored ABI with no fictional extras.
 *
 * The "fictional" before-state had only ['anchor', 'init_escrow', 'release_escrow']
 * in CHAIN_FUNCTIONS and an auth map that didn't match the contract. These tests
 * lock the real function surface and guard against future drift.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from '@jest/globals';

import {
  CHAIN_FUNCTIONS,
  CHAIN_FUNCTION_AUTH,
  ChainFunctionArgsSchemas,
} from '../src/shared/types/chain.js';

const abiPath = join(process.cwd(), 'contracts/abi/navin-escrow.abi.json');
const abi = JSON.parse(readFileSync(abiPath, 'utf8')) as {
  functions: Record<
    string,
    {
      auth: string;
      inputs: { name: string; type: string }[];
      returns?: string;
    }
  >;
};

const abiFunctionNames = Object.keys(abi.functions).sort();

// ─── 1. Function set alignment ───────────────────────────────────────────────
describe('CHAIN_FUNCTIONS matches the vendored ABI exactly', () => {
  it('every ABI function appears in CHAIN_FUNCTIONS', () => {
    for (const fnName of abiFunctionNames) {
      expect(CHAIN_FUNCTIONS).toContain(fnName);
    }
  });

  it('every CHAIN_FUNCTIONS entry appears in the ABI (no extra fictional functions)', () => {
    for (const fnName of CHAIN_FUNCTIONS) {
      expect(abiFunctionNames).toContain(fnName);
    }
  });

  it('CHAIN_FUNCTIONS and ABI functions are the same set', () => {
    expect([...CHAIN_FUNCTIONS].sort()).toEqual(abiFunctionNames);
  });
});

// ─── 2. Auth rules alignment ─────────────────────────────────────────────────
describe('CHAIN_FUNCTION_AUTH matches ABI auth rules exactly', () => {
  it.each(abiFunctionNames.map(fn => [fn, abi.functions[fn]!.auth] as const))(
    '%s auth = "%s"',
    (fnName, abiAuth) => {
      expect(CHAIN_FUNCTION_AUTH[fnName as keyof typeof CHAIN_FUNCTION_AUTH]).toBe(abiAuth);
    }
  );
});

// ─── 3. Arg schema alignment ─────────────────────────────────────────────────
describe('every ABI function has a Zod arg schema', () => {
  it.each(abiFunctionNames.map(fn => [fn] as const))('%s has ChainFunctionArgsSchemas entry', fn => {
    expect(ChainFunctionArgsSchemas[fn as keyof typeof ChainFunctionArgsSchemas]).toBeDefined();
  });

  it('schema count matches ABI function count', () => {
    expect(Object.keys(ChainFunctionArgsSchemas).length).toBe(abiFunctionNames.length);
  });
});

// ─── 4. ABI input fields are present in arg schemas ──────────────────────────
describe('arg schemas cover all ABI inputs', () => {
  const fixtures = JSON.parse(
    readFileSync(join(process.cwd(), 'tests/fixtures/chain/functions.json'), 'utf8')
  ) as { args: Record<string, Record<string, unknown>> };

  it.each(abiFunctionNames.map(fn => [fn] as const))(
    '%s fixture has a field for every ABI input',
    fn => {
      const abiInputs = abi.functions[fn]!.inputs.map(i => i.name);
      const fixture = fixtures.args[fn];
      expect(fixture).toBeDefined();
      for (const inputName of abiInputs) {
        expect(Object.prototype.hasOwnProperty.call(fixture, inputName)).toBe(true);
      }
    }
  );
});

// ─── 5. Grep guards — no fictional-only function names ───────────────────────
// The old fictional surface had CHAIN_FUNCTIONS = ['anchor','init_escrow','release_escrow'].
// All three are real, but the test below guards that non-ABI names never appear.
describe('grep guard: no non-ABI chain function names in src/', () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { join: pathJoin } = await import('node:path');

  /** Collect all .ts file paths under a directory recursively. */
  function collectTs(dir: string): string[] {
    const results: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = pathJoin(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        results.push(...collectTs(full));
      } else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) {
        results.push(full);
      }
    }
    return results;
  }

  const srcRoot = join(process.cwd(), 'src');
  const srcFiles = collectTs(srcRoot);

  /**
   * Function names that must NOT appear as standalone identifiers in src/ code.
   * These were invented fictional names never defined in the contract ABI.
   */
  const BANNED_FUNCTION_NAMES = [
    'esc_init',  // was an invented function name; esc_init is an event name only
    'esc_rel',   // was an invented function name; esc_rel is an event name only
    'deposit_escrow', // never existed in the real ABI
    'anchor_hash',    // old alias that predates the real anchor() function
    'init_payment',   // old alias for init_escrow in pre-ABI surface
  ];

  it.each(BANNED_FUNCTION_NAMES)('no src/ file calls "%s" as a function identifier', bannedName => {
    // Allow occurrences in string literals that are event-name references
    // (e.g. ESCROW_INIT: 'esc_init') — those are legit. We're guarding against
    // it appearing as a *function call* or CHAIN_FUNCTIONS entry.
    const fnCallPattern = new RegExp(
      `(?:contract\\.call|CHAIN_FUNCTIONS.*|'${bannedName}'.*CHAIN_FUNCTIONS)`,
      'g'
    );

    const violations: string[] = [];
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      // Check if it's used as a contract.call argument or in CHAIN_FUNCTIONS
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (line.includes(`'${bannedName}'`) && fnCallPattern.test(line)) {
          violations.push(`${file}:${i + 1}: ${line.trim()}`);
        }
        fnCallPattern.lastIndex = 0;
      }
    }
    expect(violations).toEqual([]);
  });

  it('CHAIN_FUNCTIONS contains no non-ABI entries', () => {
    const abiNames = new Set(abiFunctionNames);
    for (const fn of CHAIN_FUNCTIONS) {
      expect(abiNames.has(fn)).toBe(true);
    }
  });
});
