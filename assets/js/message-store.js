// Keeps message paths in one place while allowing a database to be supplied.
export function createMessageStore({ database, collection }) {
    if (!database || typeof collection !== 'function') throw new Error('A message database and collection function are required.');

    return Object.freeze({
        database,
        forConversation(context) {
            if (!context?.id) throw new Error('A conversation ID is required.');
            if (context.type === 'server' && context.channelId) {
                return collection(database, 'servers', context.id, 'channels', context.channelId, 'messages');
            }
            if (context.type === 'dm') return collection(database, 'dms', context.id, 'messages');
            throw new Error('A valid server channel or direct message is required.');
        }
    });
}
