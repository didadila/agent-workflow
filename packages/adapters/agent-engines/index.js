/** An application-owned Agent SDK may consume methods and expose calls through this bridge. */
export function createInjectedEngine({ id, version, execute }) {
  if (!id || !version || typeof execute !== 'function') throw new TypeError('Engine requires id, version and execute');
  return Object.freeze({ id, version, execute });
}
