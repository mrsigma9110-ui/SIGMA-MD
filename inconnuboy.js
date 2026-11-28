// Compatibility command registrar used by modular command files.
// The main SIGMA-MD runtime dispatches commands from index.js.
const registry = {};
function cmd(config, handler) {
  if (config?.pattern) registry[String(config.pattern).toLowerCase()] = { config, handler };
}
module.exports = { cmd, registry };
