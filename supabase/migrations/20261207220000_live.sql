-- Who's working on what, live: each member's app says which of its org's chats are replying on its Mac, on the org's own
-- private channel ("live:<the org's id>"), which only the org's members can hear or speak on.

create policy "Members hear their org's live channel" on realtime.messages
  for select to authenticated
  using (realtime.topic() like 'live:%' and public.is_member(substring(realtime.topic() from 6)::uuid));

create policy "Members speak on their org's live channel" on realtime.messages
  for insert to authenticated
  with check (realtime.topic() like 'live:%' and public.is_member(substring(realtime.topic() from 6)::uuid));
