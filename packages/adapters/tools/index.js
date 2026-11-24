/** No network or command is selected by the framework. The caller supplies the transport. */
export function createTransportProvider({ id, version, effect, transport, validateInput, validateOutput, ...contract }) {
  if (typeof transport !== 'function') throw new TypeError('transport must be supplied');
  return { id, version, effect, execute: transport, validateInput, validateOutput, ...contract };
}
