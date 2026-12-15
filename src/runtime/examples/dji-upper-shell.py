from scenegraph import Scene


# For a rebuild, set object_id to the ID returned by the first run.
sensor_pitch = 36
object_id = None


def build_upper_shell(sensor_pitch=36, object_id=None):
    """Build a simplified DJI-style upper shell. Local dimensions are millimetres."""
    cad = Scene().cad()
    blank = cad.rounded_rect(104, 58, 12).extrude(40)
    cavity = cad.rounded_rect(98, 52, 9).extrude(38).translate(z=-1)
    gimbal = cad.box(min=(-16, -32, -1), max=(16, -14, 17))
    shell = blank.cut(cavity).cut(gimbal)

    for x in (-sensor_pitch / 2, sensor_pitch / 2):
        drill = cad.cylinder(radius=3, length=9, origin=(x, -31, 28), axis="Y")
        shell = shell.cut(drill)

    shell = shell.fillet(2, edges=shell.edges(plane=("XY", 40), expect=8))
    front_rims = shell.edges(plane=("XZ", -29), curve="circle", expect=2)
    shell = shell.chamfer(0.5, edges=front_rims)

    if object_id is not None:
        return cad.publish(shell, object_id=object_id, part_key="upper-shell")
    return cad.publish(shell, object_key="dji", part_key="upper-shell", name="DJI upper shell",
                       color="#b0b4bf")


build_upper_shell(sensor_pitch, object_id)
