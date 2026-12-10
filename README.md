# SupaBass: Pond Brawl

[Play SupaBass](https://alarivan.github.io/rift-relay/) · [Toronto Builder Day](https://supabase.com/builderday/city/toronto)

**The group chat didn’t die. It just got quiet.** SupaBass gives friends a five-minute reason to get back in touch. Pick a deliberately ridiculous character, fight the same three monsters, and send the group a replay when you pull off something worth bragging about. Yesterday’s friend-room winner can leave a photo, voice note, or short clip. The score gets the conversation started; the personal hello is what makes it worth coming back.

## Brawl

- **Rivet, Scrap Gremlin:** collect Scrap, build a shield from it, or cash it in with Warranty Void.
- **Miso the Unburied:** stack Hex, double it, and finish with Ninth Life or let Hex tick through the monster’s defenses.
- **Agent Overdue:** finance a bigger turn, stack IOUs, and repossess them for damage and Block.

Read the monster’s next move. Spend energy on cards or a once-per-fight class power. End the turn to let the monster act and draw a fresh hand. Win to draft loot before the next fight. Desktop: **1–9** play cards, **P** uses the class power, and **Enter** ends the turn when not focused on another control. All actions also work by touch.

Share one friend-room link for every daily reset at midnight UTC. Friend rooms are unlisted, not confidential. A separate seeded Scout mode lets you watch and try agent battles without posting a ranked result.

Take first on a friend board to post a **Victory Dunk**: a short message, an MP4/MOV/WebM clip up to 8 MB, or both. You get one per room per day, and the board shows only the current leader’s dunk. Yesterday’s winner can still leave a separate postcard.

## The Pond Council

Original fictional loot cards with playful name puns, not portraits or endorsements.

| Draft card | Name inspiration |
| --- | --- |
| Pool Copplestone | [Paul Copplestone, CEO and co-founder](https://supabase.com/blog/authors/paul_copplestone) |
| Ant Gillson | [Ant Wilson, CTO and co-founder](https://supabase.com/blog/authors/ant_wilson) |
| Roary Wildfin | [Rory Wilding, COO/CCO](https://www.theofficialboard.com/biography/rory-wilding-31e42) |
| Scott Buoyxton | [Scott Buxton, CFO](https://cosign.co/scbuxton) |
| Tracy Lake | [Tracy Lane, General Counsel](https://aventure.vc/people/tracy-lane) |

Supabase’s [SEC filing](https://www.sec.gov/Archives/edgar/data/1829334/000182933426000003/xslFormDX01/primary_doc.xml) also lists Copplestone, Wilson, Buxton, and Lane as executive officers. Hero, monster, and Council illustrations were generated with OMP Image Generation in a minimal two-ink style.

## Backend and development

The browser and Supabase Edge Function share the same deterministic engine. Auth gives each player an anonymous session; the Edge Function validates complete action logs and scores them; Postgres keeps each player’s highest score; Realtime broadcasts changes; Storage serves replays and winner postcards. SupaBass ranks are separate from the earlier Rift Relay prototype.

Serve `site/` over HTTP (`python -m http.server 8080 --directory site`). Run `node --test tests/engine.test.mjs tests/battle.test.mjs` for game rules and `node scripts/scout.mjs [16-digit-hex-seed] [scrap|necro|audit]` for a shareable unranked run.

To deploy to another Supabase project, set the public URL and publishable key in `site/config.mjs`, set `auth.site_url` in `supabase/config.toml`, link the project, run `supabase config push --remote`, `supabase db push --remote`, and `supabase functions deploy relay --remote --use-api`. GitHub Pages publishes `site/`.

[Videos of the original route-puzzle prototype](https://github.com/alarivan/rift-relay/releases/tag/builder-day-demo) are archived separately.
