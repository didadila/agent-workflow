/** Reserved channel boundary: no DingTalk API, account or credentials are bundled. */
export function createConversationChannel({ decode, dispatch, send }) {
  if (![decode, dispatch, send].every(value => typeof value === 'function')) throw new TypeError('decode, dispatch and send are required');
  return {
    async receive(event) {
      const command = await decode(event); // host handles signatures, message dedup and conversation scope
      const result = await dispatch(command);
      await send({ conversationId: command.conversationId, result });
      return result;
    }
  };
}
