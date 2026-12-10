# Rift Relay

[Play Rift Relay](https://alarivan.github.io/rift-relay/) · [Toronto Builder Day](https://supabase.com/builderday/city/toronto)

## The story

**The group chat didn’t die. It just got quiet.**

People move, start new jobs, or get pulled into different schedules. The longer it’s been, the more a simple “hey” can feel like you owe someone a whole life update. So Rift Relay gives friends a much smaller reason to reach out: “I found a 74-point route. Bet you can’t beat it.”

Everyone gets the same shattered star ring each day. You have eight moves to collect runes and bank a score. It takes a few minutes on your phone; nobody has to be online together. Share the room once, then keep coming back to the same link. Watch the route that beat yours. When the day rolls over, yesterday’s winner can leave a photo, a voice note, or a short video for the room. A silly score is the invitation. Hearing a friend laugh is the point.

### One-line pitch

A five-minute daily game for friends who drift out of touch: chase a high score, replay each other’s runs, and come back tomorrow for the winner’s postcard.

## How to play

1. Tap **Invite friends** and send the link. The link stays the same for every daily map.
2. Tap adjacent tiles to plot a route. Shards and relics build a chain; dust and void break it. Finish all eight moves for a 12-point bonus.
3. **Bank route** after at least four moves. Your best run counts. Compare the live scores, replay a route, or share a score image.
4. A fresh map opens at midnight UTC. Yesterday’s friend-room winner can record a short voice note or upload a photo, audio, or video postcard.

The web game works with touch, mouse, and keyboard. Friend rooms are unlisted, not confidential. Anyone with the link can view a postcard; only the previous day’s winner can send it.

## Supabase use

- **Auth:** anonymous pilot sessions so friends can join without creating an account.
- **Database:** PostgreSQL RPCs return the public and unlisted friend leaderboards. Only the server can write scores. The leaderboard keeps each pilot’s best run, with the earlier score winning ties.
- **Realtime:** private broadcasts refresh the rankings when a best score changes.
- **Storage:** verified replay JSON and winner postcards are stored in separate buckets; clients cannot upload directly.
- **Edge Functions:** `relay` verifies the pilot session, checks the daily route, derives the score, and enforces postcard eligibility and accepted file types.

## Develop and deploy

Serve `site/` over HTTP (for example, `python -m http.server 8080 --directory site`). `node --test tests/engine.test.mjs` checks daily seeding, route legality, and score calculation. The app and Edge Function share one game engine.

For an agent-playable smoke test or an unranked game on behalf of a friend, use `node scripts/scout.mjs` (pass a 16-digit lowercase hex seed to reproduce a run). It prints a randomized exhibition map, agent route, score, and public replay link without reading or writing the ranked board. Anyone can replay that scout or try the same map by opening its link. The hosted daily puzzle remains identical for everyone.

For another Supabase project, set the public URL and publishable key in `site/config.mjs`, then link that project and apply `supabase config push --remote`, `supabase db push --remote`, and `supabase functions deploy relay --remote --use-api`. Set `auth.site_url` in `supabase/config.toml` to the new frontend origin. The frontend is published from `site/` by GitHub Pages.

## Artwork

The orbital ring and sun relic illustrations were generated during Builder Day with OMP Image Generation (GPT Image 2). Map glyphs and route traces are vector artwork drawn by the app.
