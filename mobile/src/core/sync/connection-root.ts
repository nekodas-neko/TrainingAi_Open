const roots = new WeakMap<object, object>();

/**
 * A wrapper around an account connection (the upload pacer's per-queue one) is still that connection
 * to anything that keeps state per connection, such as the shared reads. Register the wrapper here
 * and key on `connectionRoot`, never on the object a caller happens to hold: two holders of one
 * connection must find the same state.
 */
export function wrapsConnection(wrapper: object, connection: object) {
  roots.set(wrapper, connectionRoot(connection));
}

export function connectionRoot(connection: object): object {
  return roots.get(connection) ?? connection;
}
