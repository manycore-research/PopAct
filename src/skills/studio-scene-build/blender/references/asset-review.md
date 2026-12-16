# Select assets for image-to-3D generation

Choose the category by the feature that must survive in the delivery shot. Use this table for assets already routed to image-to-3D. Regular geometry, load-bearing supports, and moving interfaces can be modeled in Blender. Submit each asset to one configured target and record its category, key features, input SHA-256, configuration and model, task ID, and output checks. Submit independent images as they become ready and continue building while they run. Query accepted jobs by ID and reconcile uncertain submissions before retrying.

| Group | Category | What to check |
|---|---|---|
| Packaging and consumer goods | Packaging and branding | Overall shape and color, closure, and front branding. Keep source artwork for decal repairs. |
| Packaging and consumer goods | Consumer electronics and rigid housings | Body thickness, surface divisions, and complete sides and back. |
| Furniture and interiors | Upholstered objects and simple furniture | Cushion proportions and the joint between seat and frame. |
| Furniture and interiors | Modular and decorative furniture | Component relationships, weaving, and decorative patterns. |
| Clothing and protective gear | Clothing and dresses | Volume of sleeves, trouser legs, sides, and back. |
| Clothing and protective gear | Footwear, gloves, and protective gear | Gaps between fingers and the division between sole and upper. |
| Machinery and hard surfaces | Regular parts and hard-shell equipment | Blades, openings, and housing divisions. |
| Machinery and hard surfaces | Pipes, joints, and controls | Continuity of frames and thin pipes, and the control panel layout. |
| Props and natural objects | Natural objects and weathered props | Silhouette, damage, and surface wear. |
| Props and natural objects | Carved and patterned props | Openwork, carved silhouettes, and primary patterns. |
| Transparent and translucent objects | Transparent drinkware, bottles, and furniture | Rim, wall, base, and support. Adjust transmission and refraction in Blender. |
| Transparent and translucent objects | Colored glass and liquids | Placement of colored elements and separation of liquid, vessel, and liquid surface. |
| People and characters | People and characters | Pose, facial features, clothing, accessories, and complete sides and back. |
| Plants and flowers | Thick branches and broad leaves | Trunk, canopy volume, and broadleaf distribution. |
| Plants and flowers | Fine twigs, leaves, and petals | Leaf and petal connections, silhouette gaps, and merged or missing geometry. |

If more than one category applies, use the feature that governs acceptance. For a clear bottle, use Packaging and branding when the front label matters. Use Colored glass and liquids when the internal arrangement matters. Submit fixed groups together and split parts at their real interfaces when they need independent movement or assembly. Share geometry across color variants.

## Submit and retry

- Use the original or a clean crop, preferably near front-on with enough side visible to show thickness. Send a clear source directly. Repair the reference when key structure is missing. Use a client-configured generation API.
- Submit each asset to one target. After a confirmed failure or missing essential geometry, first see whether local Blender repair can recover the feature. If another generation is needed, use another enabled configuration within the current authorization or return to local modeling. Record the original result, reason, and additional cost. Follow the confirmed criteria for formal delivery evaluations. Authentication failures, network timeouts, and queue delays do not establish output quality.

Submit and retrieve jobs through the configured workflow. [Image-to-3D API](../../references/configured-generation.md)
