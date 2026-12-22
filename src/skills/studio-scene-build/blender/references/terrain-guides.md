# Generate terrain by reference line

From the original image, a picture of the camera, the visible ridge, the right-hand bank of the river and the protected area is registered. Hard-loaded derivatives can complement continuity. Maintain a portion of the visible boundary for independent comparison. The fraction of a tree canopy or of a river blocked by a building is presumed as long as the shape of the cover is turned and the river width changes. The projection is selected using the camera module when the location is uncertain.

Run before initial assembly [terrain_guides.py](../scripts/terrain_guides.py). It is designed on the top of the already existing Blender terrain to align the ridge height, to cut down the riverbeds below each cross-border position, and to synthesize the intersecting water table tributaries into a water surface. The base topography is to cover the entire visible range, the grid is to distinguish the narrowest segment of the river from the slope and the flat scale is to be used in the current engineering unit. The blocked slopes continue the basic landscape. A separate entity is set up for the cliffs, stiflings and caves, which determine the water level of the outer sea and the upper part of the river, as originally illustrated. Intersectional water levels are connected by physical drops or slopes.

Enter the name of the current scene object for JSON. The command is `blender -b base.blend --python-exit-code 1 --python terrain_guides.py -- guides.json terrain.blend`. The output uses the new path. Existing scene generation scripts can also be imported by `apply(scene, spec)`, which is called once before the example is set.

| Fields | Sources and roles |
|---|---|
| `image_size, camera, terrain, top_group` | The original image is high in width, the matching camera, the base grid of the unmodified, and only the vertex group with variable vertebrae. The top can come from an existing high map or dot-to-3D landscape. |
| `ridges[].uv_depth` | An orderly `[u,v,axial_depth]`, UV to the top left of the image. Depth is the positive distance along the front axis of the camera, estimated by the known scale, dot or rough model, and the basis for it is retained. |
| `ridges[].shoulder_width` | The ridges have an impact width, given in base sizes in world units. |
| `rivers[].banks_uv` | Lined crosses, each of which is `[[left_u, left_v],[right_u, right_v]]`. Separate samples are taken at bends, fork and bank width variations. |
| `rivers[].water_z, depth, bank_blend` | World water level, river bed depth, land slope transition width. The water level can be divided to specify the existing `water_material` in the project. The individual figure is estimated to be indicated. |

Pixels2Peaks may be selected when the photo of the naked terrain has a credible camera and a high range. The author achieves visible height estimates from cameras and dots, with high-range diffusion models to cover the area; Costs of reliance and reasoning need to be measured separately. The model's default elevation, inclination and completion areas are a priori. The illustration overhead view, interior and large area foreground cover should be chosen on the basis of identifiable evidence.[ Author paper and code entry](https://aryamaanjain.github.io/)

The light-weight script draws on ridge editing and the use of rivernets to limit the terrain, which are bound by the point of view. It receives registered reference features and output edits the grid. Retains the original space and global view to check the contours and water connections, respectively.[Terrain Sketching](https://pubs.cs.uct.ac.za/id/eprint/516/) · [Hydrology-based terrain](https://perso.liris.cnrs.fr/apeytavi/website/publication/hal-01339224/)
