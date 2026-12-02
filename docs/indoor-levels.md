# Indoor levels (World 5): how they are made

World 5's ten levels (Entry, Wall Runs, Vent Crawl, Rocket Lab, Spike Works, Security, The Hunt,
Ductwork, Demolition, Lockdown) are **tile maps**: a grid of 1.5 m squares, each one letter.
They are written in `src/maps.ts`, and the level editor (main menu → Level editor) uses the same letters.

## What makes them different from the outdoor worlds

- **Rooms, not platforms.** Real floors, walls and ceilings, on several floors. You climb between floors
  with jumps, wall runs, jump pads and rocket jumps (rocket jumps work anywhere indoors).
- **Spikes and enemies are the danger**, not falling. Spike beds, spike traps, and spiked walls scattered at
  random (but never right beside the main route), so you can't just wall-run the whole level.
- **More than one way through.** Most levels have a second route ("ANOTHER WAY" signs): a sniper alley, a
  shaft to rocket-jump up, a corridor of mines, a floor you blast through.
- **Doom-style gloom**: lamps in the ceiling light pools on the floor; the corners between them are dark.

## The tiles

| Letter | Tile | Letter | Tile |
|---|---|---|---|
| `#` | wall | `.` | floor |
| `^` | spikes | `_` | low ceiling (slide under) |
| `x` / `X` | spike trap (up in the first / second half of each cycle) | `k` | spiked wall |
| `S` / `C` / `F` | start / checkpoint / finish | `p` | jump pad |
| `b` | cracked wall (blast it open) | `r` | rocket-jump hint on the floor |
| `T` | switch on a wall (shoot it: opens the nearest gates) | `g` | gate |
| `t` / `h` / `n` | turret / heavy turret / sniper (on a wall tile) | `m` | mine |
| `d` / `D` | drone flying across / down | `o` / `O` | saw running across / down |
| `c` | chaser | | |

Each tile also has a height (0 to 30.5 m in 0.5 m steps). Ceilings sit 6.5 m above the highest floor nearby.

## How we know every level can be finished

- **`route.ts`** searches the map for a way from S to F using the moves a player has (walk, hop, climb,
  jump, double jump, wall run, slide through a duct, jump pad, rocket jump, blast a cracked wall, open a gate).
  The editor shows its answer, and the self-test fails any level without a way through.
- **`maprobot.ts`** then plays that route with the real game physics, section by section, on Easy and Hard,
  shooting the enemies and switches it needs to (`npm run selftest`).
