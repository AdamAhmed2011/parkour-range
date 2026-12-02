# Gadgets + Demolition Works + graphics overhaul — design

## Intent
The player asked for the mechanics postponed in the Clockwork round and
"more overall levels" (they picked Gadgets and Targets & crates, about 20
levels), and later "overhaul the graphics". Goal: new *kinds* of challenge,
not just tighter gaps, and a game that looks clearly better.

## What gets built (approved in chat: "go ahead and build it")
- **World 3: Gadgets** (levels 26–35, 3-1..3-10): Launch Pad, Speed Strip,
  Grind, Crosswind, Updraft, Pad Chain, Rail Network, Storm, Gadget Rush,
  Gadget Gauntlet.
  - Jump pad: a platform that launches you ~5 m up when you touch it.
  - Speed strip: a platform that sets your speed to 16 m/s along it.
  - Grind rail: land on a thin rail, slide along it at ≥12 m/s, jump off.
  - Wind: a zone that pushes you sideways in the air (can gust on a timer);
    updraft: a column that lifts you.
- **World 4: Demolition Works** (levels 36–45, 4-1..4-10): Bullseye,
  Drawbridge, Crate Stack, Blast Push, Against the Clock, Trick Shot, Crate
  Bridge, Demolition Derby, Works Tower, Big Finish.
  - Targets: shooting one opens a gate (slides into the floor) or slides a
    bridge platform out. Some bridges retract after a few seconds (longer in Easy).
  - Crates: slide on a fixed track (my call: no free physics, so a level can
    never become impossible). Walk into one to push it; a rocket blast shoves
    it. Crates fall off edges into pits (stepping stones) and come back to
    their start if they fall out of the level.
- First example of each mechanic gets a how-to sign; Hard checkpoints in long levels.
- **Graphics overhaul** (my calls): bloom post-processing on glowing things,
  panel-textured platforms with darker undersides, sky-matched reflections,
  landing/jump dust and speed lines, a vignette/grade pass; a Graphics
  quality setting (Low on phones by default, bloom off on Low).

## Constraints
- Deterministic, fixed-step, custom player collision (as Clockwork).
- Works with keyboard, controller and touch (no new buttons).
- Robot-tested: precise robot clears every section in Easy and Hard; clumsy
  beginner 4/5 in Easy (3/5 expert); "can't skip": with gadgets switched off /
  without shooting, the section fails.

## Non-goals
Grappling hook, mixed finale (not chosen), changing World 1/2 levels.
