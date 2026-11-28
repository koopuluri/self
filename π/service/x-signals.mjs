// X Activity API inputs are data, not instructions. Discard everything except
// what a private attention row needs, especially XChat token and ciphertext.
export function xSubscriptions(userId) {
  return ['post.reply.create', 'follow.follow', 'dm.received', 'chat.received'].map(event_type => ({ event_type,
    filter: { user_id: userId, ...(event_type === 'follow.follow' ? { qualifiers: { direction: 'inbound' } } : {}) } }));
}
const id = value => typeof value === 'string' && /^\d+$/.test(value);
export async function xSignals(envelope, myId, getUser) {
  const d = envelope?.data, p = d?.payload;
  if (!id(myId) || d?.filter?.user_id !== myId || !p || !d.event_uuid) return [];
  const items = [];
  async function add(kind, senderId, eventId, embedded, fields = {}) {
    if (!id(senderId) || senderId === myId || !eventId) return;
    let u = embedded?.data ?? embedded;
    if (u?.id !== senderId || typeof u.verified !== 'boolean' || (u.verified && (!u.name || !u.profile_image_url))) u = await getUser(senderId);
    if (u?.id !== senderId || u.verified !== true || !/^\w{1,15}$/.test(u.username??'')) return;
    const avatar = /^https:\/\/pbs\.twimg\.com\/profile_images\//.test(u.profile_image_url ?? '') ? u.profile_image_url : null;
    items.push({ key: `x:${myId}:${kind}:${eventId}`, kind, person: { id: senderId, name: u.name || u.username, handle: u.username, avatar }, ...fields });
  }
  switch (d.event_type) {
    case 'post.reply.create': {
      const users = d.includes?.users ?? [];
      await add('reply', p.author_id, p.id, users.find?.(u => (u.data ?? u).id === p.author_id),
        { text: p.text, parentId: p.in_reply_to_tweet_id ?? p.referenced_tweets?.find(t => t.type === 'replied_to')?.id }); break;
    }
    case 'follow.follow':
      if (p.target?.data?.id === myId) await add('follow', p.source?.data?.id, d.event_uuid, p.source); break;
    case 'dm.received':
      for (const e of p.direct_message_events ?? []) {
        const m = e.message_create;
        if (e.type === 'message_create' && m?.target?.recipient_id === myId) await add('dm', m.sender_id, e.id, p.users?.[m.sender_id], { text: m.message_data?.text });
      } break;
    case 'chat.received': await add('encrypted-dm', p.sender_id, p.id); break;
  }
  return items;
}
