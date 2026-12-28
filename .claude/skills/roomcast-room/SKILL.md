---
name: roomcast-room
description: Make a RoomCast room from an image, a description or an existing 3D model, map both monitors, and hand over one .glb that anyone can import. Use for "make a room from this picture", "turn this into a RoomCast room", "custom room", or fixing a room that RoomCast refuses.
---

# RoomCast rooms

A room is one `.glb`. RoomCast reads object names to find the seat and the two monitors, so whoever imports it never sets anything up. The app remembers the chosen room.

## The standard

Names are exact. Units are metres. In Blender the avatar sits at `RoomCast_Seat` and looks along +Y, with Z up.

| Object | Needed | What it is |
| --- | --- | --- |
| `RoomCast_Seat` | Yes | Empty on the floor under the avatar's hips. Its +Y points at the desk |
| `RoomCast_Screen_1` | Yes | The glass of the second monitor or laptop. In Equibop this shows the Mac's built-in display |
| `RoomCast_Screen_2` | Yes | The glass of the main monitor. In Equibop this shows the external display |
| `RoomCast_Camera_<view>` | No | Camera for `front`, `face`, `across`, `keys`, `wide` or `room`. `orbit` sets only the starting position. Views without one use the bedroom's camera |

Each screen is one flat plane that covers just the visible glass, faces the seat and sits 2 mm in front of the monitor. Its own material is the wallpaper shown while nothing is shared. Never use the monitor body, a box or a curved mesh.

The avatar's hands, mouse and head are animated for fixed places, measured from the seat:

| Part | Where |
| --- | --- |
| Desk top | 0.769 high, front edge 0.30 ahead |
| Keyboard | Centre 0.49 ahead, about 0.33 wide, key tops near 0.80 high |
| Mouse pad | Top 0.777 high, centre 0.28 right and 0.49 ahead. RoomCast draws the mouse, so leave it out |
| Chair seat | 0.47 high |
| Eyes | 1.22 high. Keep both screens between about 0.9 and 1.4 high and 0.6 to 1.0 ahead |

RoomCast ignores lamps in the file and lights every room itself. For baked lighting, bake it into the colour texture and use an unlit material. **Dark room** dims both kinds.

## Make one

1. Study the image. List the walls, floor, desk, monitors, chair and every prop, with colours and rough sizes. If it shows only one monitor, add a laptop or second monitor that suits the room. Both screens are required.
2. Copy [starter.py](starter.py) to a work folder outside the repository. Keep its RoomCast block and `export()`. Replace `build()` with the room from the image. It runs with `blender -b --factory-startup --python room.py -- room.glb`.
3. For an existing or AI-generated model, import it in the script instead. Scale and move it until the desk matches the table above, remove its mouse, then add the seat with `marker()` and both screens with `screen()`, measured from the monitors in the model.
4. Keep walls and ceiling single-sided and facing inward (`paint(..., inside=True)`), so the outside cameras can see in.
5. Stay under 500,000 triangles, 200 objects and 2K textures. Do not use Draco, Meshopt or KTX2 compression. The file limit is 256 MB.
6. Check it from `RoomCast/Source`, after building the app as described in the [README](../../../README.md):

   ```sh
   node check-room.mjs /path/to/room.glb /path/to/previews
   ```

   It imports the file into a separate test copy of the settings, puts a magenta **1** and a green **2** on the monitors and saves all eight views. `FAIL` says what to fix.
7. Open every picture. The numbers must be upright, unmirrored and fill the right glass. Hands must rest on the keyboard and mouse pad, legs must clear the desk, and no wall or prop may block a view. Compare Wide and Desk with the source image. Fix and repeat until all eight are right. If the app cannot be built here, import the file by hand and say the views were not checked.

## Hand over

Give the user the `.glb` and the pictures. They choose **Settings → Import a room → Import…** once. To share the room, they send that same `.glb` and the other person imports it the same way. Importing a file with the same name replaces the earlier version.

Keep rooms, textures and previews out of commits. Only share models and images the user has the right to share.
