// The same purchase can add an item to another player's collection.
export async function purchaseCosmeticGift(api, senderUid, recipientUid, item, ownerMode = false) {
    if (!senderUid || !recipientUid || senderUid === recipientUid) throw new Error('invalid-recipient');
    const { db, doc, runTransaction, serverTimestamp, levelFromXP } = api;
    const recipient = doc(db, 'users', recipientUid);
    const owned = doc(db, 'users', recipientUid, 'cosmetics', item.id);
    const wallet = doc(db, 'users', senderUid, 'cosmetics', 'wallet');
    return runTransaction(db, async tx => {
        const [person, itemSnap, balance] = await Promise.all([
            tx.get(recipient), tx.get(owned), ownerMode ? Promise.resolve(null) : tx.get(wallet)
        ]);
        if (!person.exists()) throw new Error('recipient-missing');
        if (itemSnap.exists() || (item.type === 'cardback' && levelFromXP(person.data().stats?.xp || 0) >= item.level)) {
            throw new Error('already-owned');
        }
        if (!ownerMode) {
            if (!balance.exists()) throw new Error('wallet-missing');
            const tokens = Number(balance.data().tokens) || 0;
            if (tokens < item.price) throw new Error('not-enough-tokens');
            // lastGiftTo + lastGiftAt tie this payment to ONE recipient and ONE item, so the
            // Firestore rules can check that the gift was paid for in this same transaction.
            tx.update(wallet, {
                tokens: tokens - item.price,
                lastPurchase: item.id,
                lastGiftTo: recipientUid,
                lastGiftAt: serverTimestamp()
            });
        }
        tx.set(owned, { ownedAt: serverTimestamp(), type: item.type });
    });
}

export function giftDirectMessage(item, note = '') {
    const personal = String(note).trim().slice(0, 240);
    return `🎁 **Gift received**\nI gifted you **${item.name}**! You can equip it in the Cosmetics Shop.`
        + (personal ? `\n\n${personal}` : '');
}
