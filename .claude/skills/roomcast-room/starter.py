"""A small finished RoomCast room, as a working example and a base for new ones.
Run: blender -b --factory-startup --python starter.py -- room.glb
Copy it, then replace the furniture. Keep the numbers in the RoomCast block.
"""
import bpy, math, sys
from mathutils import Matrix, Vector

# --- RoomCast block. Metres, Z up. The avatar sits at the origin and looks along +Y.
DESK_TOP = .769            # hands and mouse are animated for this height
DESK_FRONT = .30           # the desk starts here, the avatar's legs go under it
KEYBOARD = (0, .49)        # centre. Key tops end about .80 above the floor
MOUSE = (.28, .49)         # RoomCast draws its own moving mouse here. Keep it clear
MOUSE_PAD_TOP = .777
CHAIR_SEAT = .47

def marker(name, at=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    o.location = at
    bpy.context.collection.objects.link(o)
    return o

def screen(number, center, width, height, yaw=0, tilt=0, mat=None):
    """The glass of one monitor. Positive yaw suits a monitor on the left. Tilt leans it back."""
    x, z = width / 2, height / 2
    name = f'RoomCast_Screen_{number}'
    me = bpy.data.meshes.new(name + '_mesh')
    me.from_pydata([(-x, 0, -z), (x, 0, -z), (x, 0, z), (-x, 0, z)], [], [(0, 1, 2, 3)])   # faces -Y, the seat
    me.uv_layers.new().data.foreach_set('uv', [0, 0, 1, 0, 1, 1, 0, 1])
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    o.matrix_world = Matrix.Translation(center) @ Matrix.Rotation(math.radians(yaw), 4, 'Z') @ Matrix.Rotation(math.radians(-tilt), 4, 'X')
    bpy.context.collection.objects.link(o)
    return o

def camera(view, at, target, lens=28):
    """Optional. Without one, the view uses the bedroom's camera position."""
    data = bpy.data.cameras.new('View ' + view)
    data.lens = lens
    o = bpy.data.objects.new('RoomCast_Camera_' + view, data)
    o.location = at
    o.rotation_euler = (Vector(target) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(o)

def export(path):
    r = bpy.context.scene.render
    r.resolution_x, r.resolution_y = 1920, 1080
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True,
                              export_cameras=True, export_lights=False, export_animations=False,
                              export_draco_mesh_compression_enable=False)
# --- End of the RoomCast block.

def paint(name, rgb, rough=.75, metal=0, glow=0, inside=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*rgb, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if glow:
        b.inputs['Emission Color'].default_value = (*rgb, 1)
        b.inputs['Emission Strength'].default_value = glow
    m.use_backface_culling = inside     # walls are seen from inside only, so outside cameras look in
    return m

def box(name, center, size, mat, yaw=0, bevel=.008):
    x, y, z = (n / 2 for n in size)
    me = bpy.data.meshes.new(name)
    me.from_pydata([(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)], [],
                   [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    o.location, o.rotation_euler = center, (0, 0, math.radians(yaw))
    bpy.context.collection.objects.link(o)
    b = o.modifiers.new('Bevel', 'BEVEL')
    b.width, b.segments = min(bevel, min(size) * .4), 2
    return o

def tube(name, center, radius, height, mat, top=None):
    bpy.ops.mesh.primitive_cone_add(vertices=28, radius1=radius, radius2=radius if top is None else top, depth=height, location=center)
    o = bpy.context.object
    o.name = name
    o.data.materials.append(mat)
    bpy.ops.object.shade_smooth_by_angle(angle=.7)
    return o

def shell(x0, x1, y0, y1, h, floor, wall, ceiling):
    v = [(x0, y0, 0), (x1, y0, 0), (x1, y1, 0), (x0, y1, 0), (x0, y0, h), (x1, y0, h), (x1, y1, h), (x0, y1, h)]
    for name, face, mat in [('Floor', (0, 1, 2, 3), floor), ('Ceiling', (7, 6, 5, 4), ceiling), ('Wall back', (3, 2, 6, 7), wall),
                            ('Wall right', (2, 1, 5, 6), wall), ('Wall behind', (1, 0, 4, 5), wall), ('Wall left', (0, 3, 7, 4), wall)]:
        me = bpy.data.meshes.new(name)
        me.from_pydata([v[i] for i in face], [], [(0, 1, 2, 3)])
        me.materials.append(mat)
        bpy.context.collection.objects.link(bpy.data.objects.new(name, me))

def build():
    wood, dark = paint('Walnut', (.30, .15, .07)), paint('Graphite', (.025, .027, .032), .5)
    teal, cream = paint('Teal fabric', (.03, .20, .20), .95), paint('Cream', (.75, .66, .52))
    leaf, clay = paint('Leaf', (.06, .22, .07)), paint('Clay', (.55, .20, .10))
    books = [paint(f'Book {i}', c) for i, c in enumerate([(.55, .12, .10), (.80, .52, .12), (.08, .20, .42), (.70, .68, .60)])]
    shell(-2.2, 2.2, -2.4, 1.35, 2.6, paint('Oak floor', (.42, .25, .13), inside=True),
          paint('Sage wall', (.30, .38, .31), .95, inside=True), paint('Ceiling', (.8, .78, .72), .95, inside=True))
    box('Rug', (0, -.35, .008), (2.3, 1.7, .016), cream)

    depth = .75
    box('Desk top', (0, DESK_FRONT + depth / 2, DESK_TOP - .018), (1.8, depth, .036), wood)
    for x in (-.85, .85):
        for y in (DESK_FRONT + .06, DESK_FRONT + depth - .06):
            box('Desk leg', (x, y, (DESK_TOP - .036) / 2), (.05, .05, DESK_TOP - .036), dark)
    box('Mouse pad', (MOUSE[0] + .05, MOUSE[1], (DESK_TOP + MOUSE_PAD_TOP) / 2), (.27, .28, MOUSE_PAD_TOP - DESK_TOP), teal, bevel=.002)
    box('Keyboard', (*KEYBOARD, DESK_TOP + .011), (.33, .135, .022), dark)
    for row in range(5):
        for col in range(14):
            box('Key', (KEYBOARD[0] - .149 + col * .0229, KEYBOARD[1] - .046 + row * .0229, DESK_TOP + .026), (.019, .019, .009), cream, bevel=.002)

    box('Chair seat', (0, -.02, CHAIR_SEAT - .045), (.50, .50, .09), teal, bevel=.03)
    box('Chair back', (0, -.29, .86), (.46, .07, .62), teal, bevel=.03)
    tube('Chair post', (0, -.02, .22), .03, .32, dark)
    tube('Chair base', (0, -.02, .04), .28, .05, dark, .05)

    glass = [paint('Screen 1 wallpaper', (.10, .22, .42), .3, glow=.7), paint('Screen 2 wallpaper', (.42, .16, .30), .3, glow=.7)]
    for number, center, w, h, yaw, tilt in [(1, (-.60, .72, 1.03), .50, .29, 28, 4), (2, (.05, .84, 1.09), .62, .35, 0, 3)]:
        face = screen(number, center, w, h, yaw, tilt, glass[number - 1]).matrix_basis
        # The casing sits 2 mm behind the glass so the two never flicker.
        box(f'Monitor {number}', (0, 0, 0), (w + .024, .024, h + .024), dark).matrix_world = face @ Matrix.Translation((0, .014, 0))
        back = face @ Vector((0, .045, 0))
        low = center[2] - .02
        box('Monitor arm', (back.x, back.y, (DESK_TOP + low) / 2), (.045, .022, low - DESK_TOP), dark, yaw)
        box('Monitor foot', (back.x, back.y - .02, DESK_TOP + .006), (.22, .15, .012), dark, yaw)

    tube('Lamp foot', (.72, .82, DESK_TOP + .01), .07, .02, dark)
    tube('Lamp stem', (.72, .82, DESK_TOP + .16), .008, .30, dark)
    tube('Lamp shade', (.72, .82, DESK_TOP + .36), .10, .14, paint('Lamp glow', (1, .72, .40), glow=.9), .06)
    box('Shelf', (.1, 1.24, 1.72), (1.5, .20, .03), wood)
    x = -.55
    for i in range(16):
        w, h = .028 + .006 * (i % 3), .19 + .02 * (i * 7 % 4)
        box('Book', (x + w / 2, 1.24, 1.735 + h / 2), (w - .003, .14, h), books[i * 5 % 4], bevel=.003)
        x += w
    tube('Pot', (1.75, .9, .17), .13, .34, clay, .18)
    for i in range(11):
        a, r = i * 2.4, .09 + .02 * (i % 4)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=1, rotation=(.5 * math.sin(a), .5, a),
                                             location=(1.75 + r * math.cos(a), .9 + r * math.sin(a), .40 + .045 * i))
        o = bpy.context.object
        o.name, o.scale = 'Leaf', (.15, .06, .025)
        o.data.materials.append(leaf)
        bpy.ops.object.shade_smooth()
    box('Bed', (-1.55, -1.25, .24), (1.0, 1.9, .30), cream, bevel=.05)
    box('Blanket', (-1.55, -1.55, .36), (1.04, 1.25, .12), teal, bevel=.05)

    marker('RoomCast_Seat')
    camera('wide', (1.75, -2.0, 1.75), (-.1, .45, .95), 24)
    camera('orbit', (1.7, -1.9, 1.8), (0, .3, .9))

if __name__ == '__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build()
    export(sys.argv[sys.argv.index('--') + 1])
