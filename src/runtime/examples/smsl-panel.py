from scenegraph import Scene

scene = Scene()
hole_x = 45
scene.create_cad_panel("smsl", "SMSL front panel", [0, 0, 0], {
    "width": 200, "height": 20, "thickness": 4,
    "slot": {"left": -90, "right": -8, "bottom": -2, "top": 2},
    "hole": {"x": hole_x, "y": 0, "radius": 2.5},
    "chamfer": 0.5,
})
