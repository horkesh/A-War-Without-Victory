// BC10 guard (orchestrator ruling §204.3): optional AI command ownership is PARKED for a
// post-1.0 add-on. The shipped desktop app runs the formula-only cadet commander only.
//
// A save or an IPC call may still carry a non-cadet `ai_commander_config` or an API key
// (an old save, or a crafted one). Left alone, such a config would start paid network
// calls in nondeterministic order and keep the key in plain text in every later save.
// This guard resets it to cadet and drops any key. A state with no config is left
// untouched, so ordinary saves keep their exact bytes (hash-neutral).
//
// Nothing here is deleted: the panels, the AI modules and the SDK stay for the add-on.

'use strict';

const CADET_MODE = 'cadet';

function sanitizedCostEstimate(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/**
 * Reset a non-cadet or keyed AI commander config on `state.meta` to cadet with no key.
 * Mutates `state` in place. Returns true when it changed anything.
 */
function guardAiCommanderConfig(state) {
  const meta = state && state.meta;
  if (!meta || meta.ai_commander_config === undefined || meta.ai_commander_config === null) {
    return false;
  }
  const config = meta.ai_commander_config;
  const isPlainObject = typeof config === 'object' && !Array.isArray(config);
  const hasKey = isPlainObject && Object.prototype.hasOwnProperty.call(config, 'anthropic_api_key');
  if (isPlainObject && config.mode === CADET_MODE && !hasKey) {
    return false;
  }
  meta.ai_commander_config = {
    mode: CADET_MODE,
    session_cost_estimate: sanitizedCostEstimate(isPlainObject ? config.session_cost_estimate : undefined),
  };
  return true;
}

/** The config the IPC set handler stores, whatever the payload asked for. */
function cadetConfigFor(previousConfig) {
  return {
    mode: CADET_MODE,
    session_cost_estimate: sanitizedCostEstimate(previousConfig && previousConfig.session_cost_estimate),
  };
}

/** The config returned to the renderer: never a key. */
function publicAiCommanderConfig(config) {
  return cadetConfigFor(config && typeof config === 'object' ? config : null);
}

module.exports = { guardAiCommanderConfig, cadetConfigFor, publicAiCommanderConfig };
