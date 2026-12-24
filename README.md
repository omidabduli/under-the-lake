# Under the lake

There is something huge under Loch Ness. It is a wave.

![Wind blows over Loch Ness, stops, and the cold water below keeps swinging](demo.gif)

Loch Ness is a lake in Scotland, about 36 km long and up to 230 m deep. For part of the year its water lies in layers: a warm one on top (the epilimnion), a cold one below (the hypolimnion), and a thin one between them where the temperature drops quickly (the metalimnion). Wind pushes the warm layer to one end. When the wind drops, the two layers swing back and forth for days, by tens of metres, while the surface barely moves. This was discovered in Loch Ness in 1904.

Drag to blow some wind, then let go. The current carries the little boat, and you can pick it up and put it somewhere else. The sun rises and sets, and the temperature of the water follows it.

> This is an educational project, made to show and explain, and for presentation purposes only. It is not a forecast and not a tool for engineering, safety or navigation decisions.

## Is it right?

| | Simulation | Compared with |
|---|---|---|
| One full swing of the loch | 61.5 h | 62.0 h from linear wave theory, for the same bed and temperatures |
| | | about 54 h measured in August 1984, in a week with warmer water |
| Internal wave in an evenly layered box | 3824 s | 3822 s, the exact solution |
| Surface height above a 2 m wave between two layers | 0.637 mm | 0.635 mm, two-layer theory |
| Heat stored in the water | equal to 1 part in 10⁹ | the heat that came in through the surface |
| Warm water arriving at the end of the loch after a gale | 12.5 h in, 55 h out | 18 h in, 36 h out, measured in August 1984 |

The last row shows a real difference: the simulated wave is more lopsided than the measured one. The storm is not the same storm, so only the pattern can be compared, fast in and slow out.

`npm test` recomputes every simulated number in this table. It needs Node 20 or later and nothing else.

## How it works

The page solves the equations of motion for a slice along the length of the loch: 2D non-hydrostatic Boussinesq flow in vorticity and stream function form, with heat, wind stress, bed drag, and mixing that weakens where the layers are stable (Pacanowski and Philander). Sunlight and the exchange with the air heat and cool the top of the water (after Edinger): the sun follows the real height of the sun at 57.3° north at the end of September, and the wind takes heat away. The steep front after a gale is not drawn or scripted. It comes out of the equations.

- `src/engine.js`: the flow solver and the wave theory it is tested against
- `src/loch.js`: length, bed and temperatures of the loch
- `src/worker.js`: runs the solver away from the page
- `src/scene.js`: the picture, drawn by ray marching through the simulated temperatures
- `src/main.js`: controls, sun and moon, drifting motes

## What it leaves out

The bed is simplified: the length and the greatest depth are real, the shape between them is not a survey. The wind is the same along the whole loch. The weather is an invented, half-cloudy day, the same every day. Rivers, the sides of the loch and the turning of the Earth are left out. The picture is stretched in height, the slice is drawn as if it were the same across the whole width, and the daily warming is coloured more strongly than it is so that it can be seen. The boat follows the simulated surface current at about a sixth of its speed. How it leans and bobs, the hills, and where the sun stands in the picture are decoration.

## Run it

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080. There is no build step.

## Sources

- J. E. Edinger, D. W. Duttweiler and J. C. Geyer, [The response of water temperatures to meteorological conditions](https://doi.org/10.1029/WR004i005p01137), Water Resources Research, 1968. The form of the heat exchange with the air.
- A. J. Shine and D. S. Martin, [Loch Ness habitats observed by sonar and underwater television](http://lochnessproject.org/ARCHIVE%20ROOM/papershtml/LOCH_NESS_scottish_naturalist.HTM), The Scottish Naturalist, 1988. Temperatures, the 54 hour swing and its uneven rise and fall.
- [Loch Ness Project](https://www.lochnessproject.org/explore_loch_ness/underwater/loch_ness_thermocline_wave.htm). The discovery in 1904 and waves over 40 m high.
